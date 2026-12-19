// The full Supabase SDK (auth + postgrest + realtime + storage) is lazy-loaded
// only when a data call actually happens, keeping it out of the initial bundle.
// Auth lives in ./supabaseAuth (auth-js only). The data client must be handed
// the SAME session as the auth client so PostgREST requests carry the user's
// access token; otherwise every read runs as an anonymous visitor and RLS
// policies that target the `authenticated` role return nothing.
import { authClient } from "./supabaseAuth";
import { RELATIONAL_MAP, getTableBridge, rowToDoc, docPayloadForRel, toMs } from "./lib/relationalRegistry";
let _sbPromise: Promise<any> | null = null;

export const getSupabase = (): Promise<any> => {
  if (!_sbPromise) {
    _sbPromise = (async () => {
      const { createClient } = await import("@supabase/supabase-js");
      // IMPORTANT: only `authClient` owns the session and its refresh token.
      // Creating a second persistent auth client here makes both clients rotate
      // the same refresh token, which can invalidate the session and freeze the
      // UI in a refresh/retry loop. The data client borrows the token instead.
      return createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
        accessToken: async () => {
          try {
            const {
              data: { session },
            } = await authClient.getSession();
            return session?.access_token || supabaseAnonKey;
          } catch {
            return supabaseAnonKey;
          }
        },
      });
    })();
  }
  return _sbPromise;
};

// 1. Environment variables
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || "https://your-project-id.supabase.co";
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || "your-anon-key";

export const isRealSupabase = 
  import.meta.env.VITE_SUPABASE_URL && 
  !import.meta.env.VITE_SUPABASE_URL.includes("your-project-id") && 
  import.meta.env.VITE_SUPABASE_URL !== "https://your-project-id.supabase.co" &&
  import.meta.env.VITE_SUPABASE_ANON_KEY && 
  import.meta.env.VITE_SUPABASE_ANON_KEY !== "your-anon-key";

// True when the error means "RPC function not deployed yet" -> safe fallback
export const isRpcUnavailable = (err: any): boolean => {
  const code = String(err?.code || "");
  const msg = String(err?.message || "");
  return code === "PGRST202" || msg.includes("PGRST202") || msg.includes("Could not find the function");
};

// Server-side RPC helper. Returns { success, data, error }.
export const callRpc = async (fn: string, args: any) => {
  if (!isRealSupabase) {
    return { success: false, data: null, error: { code: "PGRST202", message: "RPC disabled (no real supabase)" } };
  }
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase.rpc(fn, args);
    return { success: !error, data, error };
  } catch (err) {
    return { success: false, data: null, error: err };
  }
};

// Server-verified admin check (admins table), with graceful fallback to the
// legacy hardcoded list while the security migration hasn't been applied yet.
const ADMIN_EMAILS = [
  "lumafashionhq@gmail.com",
  "abdalrahmanjarrah94@gmail.com",
  "abdalrahmanjarrah1@gmail.com",
];
const adminEmailCache: Record<string, boolean> = {};
export const isAdminUser = async (email?: string | null): Promise<boolean> => {
  if (!email) return false;
  if (email in adminEmailCache) return adminEmailCache[email];

  // Start from the hardcoded owner list so a missing seed row or an unmet
  // migration can never demote the real owner to a regular user.
  let isAdmin = ADMIN_EMAILS.includes(email);

  if (isRealSupabase) {
    try {
      const supabase = await getSupabase();
      const { data, error } = await supabase
        .from("admins")
        .select("email")
        .eq("email", email)
        .maybeSingle();
      if (!error && data) {
        isAdmin = true;
      }
    } catch (e) {
      // table missing -> keep the fallback above
    }
  }

  adminEmailCache[email] = isAdmin;
  return isAdmin;
};

// Local storage fallback for seamless testing and offline-first persistence
export interface FallbackDoc {
  path: string;
  collection: string;
  id: string;
  data: any;
  updated_at: string;
}

const getLocalDocs = (): FallbackDoc[] => {
  try {
    const raw = localStorage.getItem("orbitx_fallback_db");
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
};

const saveLocalDocs = (docs: FallbackDoc[]) => {
  try {
    localStorage.setItem("orbitx_fallback_db", JSON.stringify(docs));
    notifyListeners();
  } catch (e) {
    console.error("Failed to save to localStorage:", e);
  }
};

// In-memory optimistic cache: reads are instant, writes update UI immediately
// and persist to the network in the background.
const memoryDb = new Map<string, FallbackDoc>();
const collectionIndex = new Map<string, FallbackDoc[]>();
// Per-collection lazy hydration. Instead of downloading the entire documents
// table on first access, only the collections the app actually reads are
// fetched, each exactly once. This keeps logins light and bandwidth bounded
// as the table grows (sessions, messages, typing docs, ...).
const loadedScopes = new Set<string>();
const scopeLoadPromises = new Map<string, Promise<boolean>>();
const missingPaths = new Set<string>();

// Failed writes are queued and retried on `online` / the next successful
// write. Previously they were silently applied to localStorage only, so a
// preference or message appeared saved and was lost on reload.
type PendingWrite = { path: string; collection: string; id: string; data: any };
const failedWrites = new Map<string, PendingWrite>();
let failedWriteFlushRunning = false;

const queueFailedWrite = (docRef: MockDocRef, data: any) => {
  failedWrites.set(docRef.path, {
    path: docRef.path,
    collection: docRef.collectionName,
    id: docRef.id,
    data,
  });
  if (typeof window !== "undefined" && !failedWriteFlushRunning) {
    failedWriteFlushRunning = true;
    setTimeout(() => {
      failedWriteFlushRunning = false;
      void flushFailedWrites();
    }, 4000);
  }
};

/** Re-send writes that failed while offline/RLS rejected them. */
export async function flushFailedWrites(): Promise<number> {
  if (failedWrites.size === 0 || !isRealSupabase) return 0;
  let sent = 0;
  const supabase = await getSupabase();
  for (const item of Array.from(failedWrites.values())) {
    const bridge = getTableBridge(scopeKeyOfPath(item.path));
    const row = bridge
      ? bridge.docToRow({ ...item.data, id: item.id }, item.path)
      : {
          path: item.path,
          collection: item.collection,
          id: item.id,
          data: item.data,
          updated_at: new Date().toISOString(),
        };
    const table = bridge?.table || "documents";
    const onConflict = bridge
      ? bridge.table === "friends"
        ? ["user_id", "friend_id"]
        : bridge.keyField
      : "path";
    const { error } = await supabase.from(table).upsert(row, { onConflict });
    if (error) continue;
    failedWrites.delete(item.path);
    sent++;
  }
  return sent;
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flushFailedWrites());
}

// --- Relational (users/profiles) bridge helpers ------------------------------
// These collections are served from real tables; everything else still lives in
// the `documents` fallback. Row timestamps arrive as ISO strings from PostgREST.
const isoOf = (v: any): string =>
  !v ? "" : typeof v === "string" ? v : new Date(v).toISOString();

// Delta sweeps can land after a local optimistic write; never let an older
// server row overwrite fresher cached data. Millisecond-stamped bridges may
// cache an ISO string from the optimistic path, so both sides are normalised.
export const isRemoteRowNewer = (
  prevUpdatedAt: unknown,
  rowStamp: unknown,
): boolean => {
  const rowMs = toMs(rowStamp);
  if (rowMs === null) return true;
  const prevMs = toMs(prevUpdatedAt);
  return prevMs === null || rowMs > prevMs;
};

const rowToCached = (scope: string, row: any): FallbackDoc => {
  const map = RELATIONAL_MAP[scope];
  return {
    path: scope + "/" + row[map.keyField],
    collection: scope,
    id: String(row[map.keyField]),
    data: rowToDoc(scope, row),
    updated_at: isoOf(row.updated_at),
  };
};

// Only the mapped columns plus the delta stamp are needed; select("*") pulled
// large JSONB fields on every refresh and burned the free Egress quota.
const relSelect = (map: { columns: Record<string, string> }): string =>
  Object.keys(map.columns).concat("updated_at").join(",");

// One relational doc read; null on a genuine miss, throws on a server error.
const readRelDoc = async (collectionName: string, id: string): Promise<any | null> => {
  const map = RELATIONAL_MAP[collectionName];
  if (!map) return null;
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from(map.table)
    .select("*")
    .eq(map.keyField, id)
    .maybeSingle();
  if (error) throw error;
  return data || null;
};

// Persist a users/profiles doc through the sanctioned RPC (server owns
// progression). Returns "ok" (persisted) | "missing" (RPC not deployed yet ->
// fall back to documents) | "error" (something failed -> keep locally).
const persistRelWrite = async (docRef: MockDocRef, docData: any): Promise<"ok" | "missing" | "error"> => {
  try {
    const supabase = await getSupabase();
    const { error } = await supabase.rpc("rel_register_user", {
      p_collection: docRef.collectionName,
      p_uid: docRef.id,
      p_doc: docPayloadForRel(docRef.collectionName, docData),
    });
    if (!error) return "ok";
    if (isRpcUnavailable(error)) return "missing";
    console.warn(`[Supabase Compatibility] relational persist failed on ${docRef.path}:`, error);
    return "error";
  } catch (e) {
    console.warn(`[Supabase Compatibility] relational persist threw on ${docRef.path}:`, e);
    return "error";
  }
};

const scopeKeyOfPath = (path: string): string => {
  const i = path.lastIndexOf("/");
  return i === -1 ? path : path.slice(0, i);
};

const isPathInLoadedScopes = (path: string): boolean => {
  for (const scope of loadedScopes) {
    if (path.startsWith(scope + "/")) return true;
  }
  return false;
};

/**
 * Path a bridged table row truly belongs to, derived from the row's own
 * parent id (e.g. notifications.recipientid) rather than the locally loaded
 * scope. The delta sweep fetches changed rows table-wide; pasting them under
 * the local scope re-homed other users' rows (an admin saw support replies
 * addressed to ticket owners as if addressed to the admin).
 */
export const bridgedRowPath = (
  scope: string,
  parentColumn: string | null,
  row: any,
  id: string
): string => {
  const segs = scope.split("/");
  if (parentColumn && segs.length >= 3) {
    const parentId = row?.[parentColumn];
    if (parentId != null && parentId !== "") segs[1] = String(parentId);
  }
  return segs.join("/") + "/" + id;
};

const loadedCollectionNames = (): string[] =>
  Array.from(new Set(Array.from(loadedScopes).map((s) => s.slice(s.lastIndexOf("/") + 1))));

const rebuildIndex = () => {
  collectionIndex.clear();
  memoryDb.forEach(doc => {
    const list = collectionIndex.get(doc.collection);
    if (list) {
      list.push(doc);
    } else {
      collectionIndex.set(doc.collection, [doc]);
    }
  });
};

const setCached = (doc: FallbackDoc) => {
  memoryDb.set(doc.path, doc);
  missingPaths.delete(doc.path);
  const list = collectionIndex.get(doc.collection);
  if (list) {
    const i = list.findIndex(d => d.path === doc.path);
    if (i !== -1) {
      list[i] = doc;
    } else {
      list.push(doc);
    }
  } else {
    collectionIndex.set(doc.collection, [doc]);
  }
};

const removeCached = (doc: FallbackDoc) => {
  memoryDb.delete(doc.path);
  const list = collectionIndex.get(doc.collection);
  if (!list) return;
  const i = list.findIndex(d => d.path === doc.path);
  if (i !== -1) list.splice(i, 1);
};

// PostgREST caps a page at 1000 rows by default; page with .range() until a
// short page proves the result set is complete. makeQuery builds a fresh
// builder per page (a builder's range state must not accumulate across pages).
const PAGE_SIZE = 1000;
const fetchAllPages = async (makeQuery: () => any): Promise<any[]> => {
  const rows: any[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await makeQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
};

// Fetch exactly one collection (not the whole table) and cache it in memory.
// Top-level collections are filtered by the collection column; nested ones are
// also filtered by their path prefix so we never pull sibling subcollections.
const ensureScopeLoaded = (colRef: MockColRef): Promise<boolean> => {
  const scope = colRef.path;
  if (loadedScopes.has(scope)) return Promise.resolve(true);
  const running = scopeLoadPromises.get(scope);
  if (running) return running;

  const p = (async (): Promise<boolean> => {
    try {
      const supabase = await getSupabase();

      // Relational collections (users / profiles): load the whole table once.
      if (RELATIONAL_MAP[scope] && !scope.includes("/")) {
        const map = RELATIONAL_MAP[scope];
        const data = await fetchAllPages(() => supabase.from(map.table).select(relSelect(map)));
        (data || []).forEach((row: any) => {
          if (row?.[map.keyField] == null) return;
          setCached(rowToCached(scope, row));
        });
        loadedScopes.add(scope);
        Array.from(missingPaths).forEach((pth) => {
          if (pth.startsWith(scope + "/")) missingPaths.delete(pth);
        });
        return true;
      }

      // Table-backed collections (rooms, admin_alerts, chats, notifications,
      // friends, ...): load from their dedicated table. Top-level scopes load
      // the whole table; subcollection scopes filter by the parent column.
      const bridge = getTableBridge(scope);
      if (bridge && (scope.includes("/") ? !!bridge.parentIdColumn : true)) {
        const data = await fetchAllPages(() => {
          let builder: any = supabase.from(bridge.table).select("*");
          if (bridge.parentIdColumn) {
            builder = builder.eq(bridge.parentIdColumn, scope.split("/")[1]);
          }
          return builder;
        });
        (data || []).forEach((row: any) => {
          if (row?.[bridge.keyField] == null) return;
          const id = String(row[bridge.keyField]);
          setCached({
            path: scope + "/" + id,
            collection: scope.split("/").pop(),
            id,
            data: bridge.rowToDoc(row),
            updated_at: row.updated_at || row.created_at || row.timestamp || "",
          });
        });
        loadedScopes.add(scope);
        Array.from(missingPaths).forEach((pth) => {
          if (pth.startsWith(scope + "/")) missingPaths.delete(pth);
        });
        return true;
      }

      const data = await fetchAllPages(() => {
        let builder: any = supabase
          .from("documents")
          .select("id, collection, path, data, updated_at")
          .eq("collection", colRef.collectionName);
        if (scope.includes("/")) {
          builder = builder.like("path", scope + "/%");
        }
        return builder;
      });
      (data || []).forEach((row: any) => {
        if (!row.path) return;
        setCached({
          path: row.path,
          collection: row.collection,
          id: row.id,
          data: row.data,
          updated_at: row.updated_at || ""
        });
      });
      loadedScopes.add(scope);
      Array.from(missingPaths).forEach((pth) => {
        if (pth.startsWith(scope + "/")) missingPaths.delete(pth);
      });
      return true;
    } catch (e) {
      console.warn(`[Supabase Compatibility] failed to load collection ${scope}:`, e);
      return false;
    } finally {
      scopeLoadPromises.delete(scope);
    }
  })();

  scopeLoadPromises.set(scope, p);
  return p;
};

// Single-doc server read used to merge writes safely when the doc isn't
// already in memory, so a partial update never wipes fields on the server.
const getServerDocData = async (path: string): Promise<any> => {
  try {
    const parts = path.split("/");
    const collectionName = parts.length >= 2 ? parts[parts.length - 2] : parts[0];

    // Relational collections read from their real tables first.
    if (RELATIONAL_MAP[collectionName]) {
      const supabase = await getSupabase();
      const map = RELATIONAL_MAP[collectionName];
      const { data, error } = await supabase
        .from(map.table)
        .select("*")
        .eq(map.keyField, parts[parts.length - 1])
        .maybeSingle();
      if (error) throw error;
      return data ? rowToDoc(collectionName, data) : null;
    }

    // Table-backed collections read from their dedicated table.
    const scopePath = collectionName && parts.length >= 2 ? parts.slice(0, -1).join("/") : "";
    const bridge = scopePath ? getTableBridge(scopePath) : null;
    if (bridge) {
      const supabase = await getSupabase();
      let query = supabase
        .from(bridge.table)
        .select("*")
        .eq(bridge.keyField, parts[parts.length - 1]);
      if (bridge.parentIdColumn) {
        query = query.eq(bridge.parentIdColumn, parts[1]);
      }
      const { data, error } = await query.maybeSingle();
      if (error) throw error;
      return data ? bridge.rowToDoc(data) : null;
    }

    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("documents")
      .select("data")
      .eq("path", path)
      .maybeSingle();
    if (error) throw error;
    return data?.data ?? null;
  } catch (e) {
    console.warn(`[Supabase Compatibility] server read failed for ${path}:`, e);
    return null;
  }
};

// Background sync watermark — only docs updated after this are re-fetched.
// Persisted so a reload never restarts the sweep from 1970 and re-downloads
// every table (that was the free-plan Egress overage).
const SYNC_WATERMARK_KEY = "orbitx:sync-watermark";
const MAX_SYNC_LOOKBACK_MS = 5 * 60 * 1000;

export const readSyncWatermark = (): number => {
  try {
    const value = Number(localStorage.getItem(SYNC_WATERMARK_KEY));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
};

export const writeSyncWatermark = (ts: number): void => {
  try {
    localStorage.setItem(SYNC_WATERMARK_KEY, String(ts));
  } catch {
    // storage blocked — the in-memory watermark still covers this session
  }
};

// First run: trust the full initial scope load, look back only five minutes
// for changes made while the site was closed.
export const initialSyncWatermark = (nowTs: number): number =>
  readSyncWatermark() || nowTs - MAX_SYNC_LOOKBACK_MS;

let lastSyncTime = initialSyncWatermark(Date.now());
let lastDeleteSweep = 0;

const commitSyncWatermark = (ts: number) => {
  lastSyncTime = ts;
  writeSyncWatermark(ts);
};

const refreshFromServer = async () => {
  try {
    if (loadedScopes.size === 0) return;
    const supabase = await getSupabase();
    const nowTs = Date.now();
    const sinceIso = new Date(lastSyncTime || 0).toISOString();
    const scopeCollections = loadedCollectionNames();
    const bridgedNames = new Set<string>();
    Array.from(loadedScopes).forEach((s) => {
      if (RELATIONAL_MAP[s] || getTableBridge(s)) bridgedNames.add(s.split("/").pop() as string);
    });
    const legacyCollections = scopeCollections.filter((c) => !bridgedNames.has(c));

    // 0) Relational + table-backed delta sweep: rows changed since the last
    //    tick, then a slow deletion sweep kept for every scope.
    const relChanged: string[] = [];
    const relDeleted: string[] = [];
    const sinceTsMs = lastSyncTime || 0;
    // Watermark leapfrog guard: the 5000-row delta sweeps are oldest-first, so
    // a full page means more changed rows sit beyond it. Advance only to the
    // last stamp actually fetched (min across sweeps) instead of `nowTs`,
    // otherwise unfetched rows between that stamp and now would be skipped.
    let nextSyncTime = nowTs;
    const noteFetchedStamp = (rows: any[] | undefined, stampOf: (row: any) => any) => {
      if (!rows?.length) return;
      const stamp = toMs(stampOf(rows[rows.length - 1]));
      // -1ms: the next sweep uses `.gt`, so a row written in the same
      // millisecond as the watermark would otherwise never be fetched.
      if (stamp != null && stamp - 1 < nextSyncTime) nextSyncTime = stamp - 1;
    };
    const tableScopes = Array.from(loadedScopes).filter(
      (s) => RELATIONAL_MAP[s] || !!getTableBridge(s)
    );
    for (const scope of tableScopes) {
      const relMap = RELATIONAL_MAP[scope];
      const bridge = getTableBridge(scope);
      const table = relMap ? relMap.table : bridge!.table;
      const keyField = relMap ? relMap.keyField : bridge!.keyField;
      const syncCol = relMap ? "updated_at" : bridge!.syncCol || "updated_at";
      const sweepValue = relMap || !bridge!.syncIsMs ? sinceIso : sinceTsMs;
      // Subcollection scopes (users/<uid>/notifications, rooms/<id>/messages):
      // only fetch this parent's rows, and derive each row's path from its own
      // parent below — never re-home other parents' rows into this scope.
      const parentId =
        bridge?.parentIdColumn && scope.includes("/") ? scope.split("/")[1] : null;
      let sweepQuery = supabase
        .from(table)
        .select(relMap ? relSelect(relMap) : "*")
        .gt(syncCol, sweepValue)
        .order(syncCol, { ascending: true })
        .limit(5000);
      if (parentId) sweepQuery = sweepQuery.eq(bridge!.parentIdColumn!, parentId);
      const sweep = await sweepQuery;
      if (sweep.error) throw sweep.error;
      noteFetchedStamp(sweep.data, (row: any) => row[syncCol]);
      (sweep.data || []).forEach((row: any) => {
        if (row?.[keyField] == null) return;
        const path = bridgedRowPath(
          scope,
          bridge?.parentIdColumn || null,
          row,
          String(row[keyField])
        );
        if (bridge && !isPathInLoadedScopes(path)) return;
        const prev = memoryDb.get(path);
        const rowStamp = row[syncCol];
        const changedRemote =
          !prev ||
          (bridge?.syncIsMs
            ? isRemoteRowNewer(prev.updated_at, rowStamp)
            : isoOf(prev.updated_at) !== isoOf(rowStamp));
        if (changedRemote) {
          setCached(
            relMap
              ? rowToCached(scope, row)
              : {
                  path,
                  collection: scope.split("/").pop(),
                  id: String(row[keyField]),
                  data: bridge!.rowToDoc(row),
                  updated_at: bridge!.syncIsMs
                    ? String(rowStamp || 0)
                    : row.updated_at || row.created_at || "",
                }
          );
          missingPaths.delete(path);
          relChanged.push(path);
        }
      });
    }

    if (legacyCollections.length === 0) {
      // 1b) No documents-backed scopes are loaded: skip the legacy sweep.
      commitSyncWatermark(nextSyncTime);
      rebuildIndex();
      notifyListeners(relChanged.length > 30 ? undefined : relChanged);
      return;
    }

    // 1) Delta sweep: metadata of ONLY docs that changed remotely since the
    //    last tick. Cost grows with real churn, never with total table size.
    const changed: string[] = [];
    const sweep = await supabase
      .from("documents")
      .select("id, collection, path, updated_at")
      .in("collection", legacyCollections)
      .gt("updated_at", sinceIso)
      .order("updated_at", { ascending: true })
      .limit(5000);
    if (sweep.error) throw sweep.error;
    noteFetchedStamp(sweep.data, (row: any) => row.updated_at);

    const seen = new Set<string>();
    (sweep.data || []).forEach(row => {
      if (!row.path || !isPathInLoadedScopes(row.path)) return;
      seen.add(row.path);
      const prev = memoryDb.get(row.path);
      const changedRemote =
        !prev ||
        Date.parse(prev.updated_at || "") !== Date.parse(row.updated_at || "");
      if (changedRemote) {
        changed.push(row.path);
      }
    });

    // 2) Docs deleted remotely: full metadata sweep is expensive, so run it
    //    only every 10 minutes.
    if (nowTs - lastDeleteSweep > 10 * 60 * 1000) {
      lastDeleteSweep = nowTs;
      for (const scope of Array.from(loadedScopes)) {
        const relMap = RELATIONAL_MAP[scope];
        const bridge = getTableBridge(scope);
        if (!relMap && !bridge) continue;
        const table = relMap ? relMap.table : bridge!.table;
        const keyField = relMap ? relMap.keyField : bridge!.keyField;
        // Paginated alive-set; on any fetch error the set may be incomplete,
        // so skip eviction for this scope entirely rather than evict live docs.
        let aliveRows: any[] | null = null;
        try {
          aliveRows = await fetchAllPages(() => {
            let q: any = supabase.from(table).select(keyField);
            if (bridge?.parentIdColumn && scope.includes("/")) {
              q = q.eq(bridge.parentIdColumn, scope.split("/")[1]);
            }
            return q;
          });
        } catch {
          aliveRows = null;
        }
        if (!aliveRows) continue;
        const alive = new Set<string>();
        aliveRows.forEach((r: any) => {
          const id = r?.[keyField];
          if (id != null) alive.add(scope + "/" + id);
        });
        Array.from(memoryDb.keys()).forEach(path => {
          // Direct children of this scope only. Prefix match (not a segment
          // count) so subcollection scopes like users/<uid>/notifications work;
          // the remainder-single-id check keeps deeper subcollection docs out.
          if (!path.startsWith(scope + "/") || alive.has(path)) return;
          if (path.slice(scope.length + 1).includes("/")) return;
          memoryDb.delete(path);
          missingPaths.add(path);
          relDeleted.push(path);
        });
      }
      // Same rule as above: paginate, and skip eviction if the alive-set
      // fetch errored (it may be incomplete, so absence proves nothing).
      let alivePaths: any[] | null = null;
      try {
        alivePaths = await fetchAllPages(() =>
          supabase
            .from("documents")
            .select("path")
            .in("collection", legacyCollections)
        );
      } catch {
        alivePaths = null;
      }
      if (alivePaths) {
        const alive = new Set<string>();
        alivePaths.forEach((r: any) => {
          const p = r && r.path;
          if (p && isPathInLoadedScopes(p)) alive.add(p);
        });
        Array.from(memoryDb.keys()).forEach(path => {
          // Bridged/relational docs (e.g. rooms from the rooms TABLE) are not in
          // the legacy documents alive-set. Deleting them here made getDoc
          // return a phantom "missing" snapshot, which kicked users out of
          // live rooms. Their deletion sweep runs against their own table above.
          const pathScope = path.slice(0, path.lastIndexOf("/"));
          if (tableScopes.includes(pathScope)) return;
          if (isPathInLoadedScopes(path) && !alive.has(path)) {
            changed.push(path);
            memoryDb.delete(path);
            missingPaths.add(path);
          }
        });
      }
    }

    // 3) Only fetch full payloads for docs that actually changed remotely
    if (changed.length > 0) {
      let fetched: any[] = [];
      if (changed.length > 500) {
        fetched = await fetchAllPages(() =>
          supabase
            .from("documents")
            .select("id, collection, path, data, updated_at")
            .in("collection", legacyCollections)
        );
      } else {
        const full = await supabase
          .from("documents")
          .select("id, collection, path, data, updated_at")
          .in("path", changed);
        if (full.error) throw full.error;
        fetched = full.data || [];
      }
      fetched.forEach(row => {
        if (!row.path) return;
        memoryDb.set(row.path, {
          path: row.path,
          collection: row.collection,
          id: row.id,
          data: row.data,
          updated_at: row.updated_at || ""
        });
        missingPaths.delete(row.path);
      });
    }

    commitSyncWatermark(nextSyncTime);
    rebuildIndex();
    // Only re-render listeners whose data actually changed
    const allChanged = changed.concat(relChanged).concat(relDeleted);
    notifyListeners(allChanged.length > 30 ? undefined : allChanged);
  } catch (e) {
    console.warn("[Supabase Compatibility] background refresh failed:", e);
  }
};

const getCachedDocs = (colRef: MockColRef): FallbackDoc[] => {
  const base = collectionIndex.get(colRef.collectionName) || [];
  if (!colRef.path.includes("/")) {
    return base;
  }
  const prefix = colRef.path + "/";
  return base.filter(d => d.path.startsWith(prefix));
};

const listeners = new Set<{ cb: () => void; path: string }>();

let notifyTimer: any = null;
const notifyPending = new Set<{ cb: () => void; path: string }>();
const notifyListeners = (writtenPath?: string | string[]) => {
  const paths = Array.isArray(writtenPath) ? writtenPath : writtenPath ? [writtenPath] : null;
  listeners.forEach(l => {
    if (!paths) {
      notifyPending.add(l);
    } else if (paths.some(p =>
      l.path === p ||
      p.startsWith(l.path + "/") ||
      l.path.startsWith(p + "/")
    )) {
      notifyPending.add(l);
    }
  });

  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    const batch = Array.from(notifyPending);
    notifyPending.clear();
    batch.forEach(l => {
      try {
        l.cb();
      } catch (e) {
        console.error("Error in onSnapshot listener callback:", e);
      }
    });
  }, 80);
};

/**
 * Instantly reflect a server-confirmed XP change in the local cache so the
 * UI (header chip, profile) updates in the same moment as the grant instead
 * of waiting for the 45s delta sweep. Only patches already-cached user docs
 * (users/<uid> and profiles/<uid>); unknown users are ignored.
 */
export const patchCachedUserXp = (
  uid: string,
  xp: number,
  level?: number
): void => {
  if (!uid || !Number.isFinite(xp)) return;
  const merged = (data: any) => ({
    ...data,
    xp,
    ...(level != null && Number.isFinite(level) ? { level } : {}),
  });
  for (const scope of ["users", "profiles"] as const) {
    const path = `${scope}/${uid}`;
    const entry = memoryDb.get(path);
    if (entry) {
      setCached({ ...entry, data: merged(entry.data) });
      notifyListeners(path);
    }
  }
  // Offline-fallback mode reads from the localStorage store, not memoryDb.
  if (!isRealSupabase) {
    const docs = getLocalDocs();
    let changed = false;
    for (const scope of ["users", "profiles"] as const) {
      const docEntry = docs.find((d) => d.path === `${scope}/${uid}`);
      if (docEntry) {
        docEntry.data = merged(docEntry.data);
        changed = true;
      }
    }
    if (changed) saveLocalDocs(docs);
  }
};

// 2. Firestore Sentinel FieldValues Mock
export class MockFieldValue {
  constructor(public type: "arrayUnion" | "arrayRemove" | "increment" | "serverTimestamp" | "deleteField", public payload?: any) {}
}

export class FirestoreError extends Error {
  constructor(message?: string, public code?: string) {
    super(message);
    this.name = "FirestoreError";
  }
}

export const arrayUnion = (...values: any[]) => new MockFieldValue("arrayUnion", values);
export const arrayRemove = (...values: any[]) => new MockFieldValue("arrayRemove", values);
export const increment = (n: number) => new MockFieldValue("increment", n);
export const serverTimestamp = () => new MockFieldValue("serverTimestamp");
export const deleteField = () => new MockFieldValue("deleteField");

// Helper to apply FieldValue updates to local JSON data
function applyFieldValues(existing: any, updates: any): any {
  if (!existing) existing = {};
  const result = { ...existing };

  for (const key in updates) {
    const val = updates[key];
    if (val instanceof MockFieldValue) {
      if (val.type === "serverTimestamp") {
        result[key] = new Date().toISOString();
      } else if (val.type === "deleteField") {
        delete result[key];
      } else if (val.type === "increment") {
        const current = Number(result[key]) || 0;
        result[key] = current + (val.payload || 0);
      } else if (val.type === "arrayUnion") {
        const current = Array.isArray(result[key]) ? result[key] : [];
        const toAdd = val.payload || [];
        const merged = [...current];
        for (const item of toAdd) {
          // Prevent duplicates by serializing objects or matching primitives
          const exists = merged.some(existingItem => 
            JSON.stringify(existingItem) === JSON.stringify(item)
          );
          if (!exists) merged.push(item);
        }
        result[key] = merged;
      } else if (val.type === "arrayRemove") {
        const current = Array.isArray(result[key]) ? result[key] : [];
        const toRemove = val.payload || [];
        result[key] = current.filter(existingItem => 
          !toRemove.some((remItem: any) => JSON.stringify(remItem) === JSON.stringify(existingItem))
        );
      }
    } else if (val && typeof val === "object" && !Array.isArray(val)) {
      result[key] = applyFieldValues(result[key], val);
    } else {
      result[key] = val;
    }
  }
  return result;
}

// 3. Firestore References & Query Representation
export class MockDocRef {
  constructor(public db: any, public path: string, public id: string, public collectionName: string) {}
}

export class MockColRef {
  constructor(public db: any, public path: string, public collectionName: string) {}
}

export class MockQuery {
  constructor(public colRef: MockColRef, public constraints: any[] = []) {}
}

// Builders
export const doc = (parent: any, ...segments: string[]): MockDocRef => {
  let fullPath = "";
  if (parent instanceof MockColRef) {
    fullPath = parent.path + "/" + segments.join("/");
  } else {
    // parent is db, segments is [colName, docId] or nested
    fullPath = segments.join("/");
  }
  const parts = fullPath.split("/");
  const collectionName = parts.length > 1 ? parts[parts.length - 2] : parts[0];
  const id = parts[parts.length - 1];
  return new MockDocRef(null, fullPath, id, collectionName);
};

export const collection = (db: any, ...segments: string[]): MockColRef => {
  const fullPath = segments.join("/");
  const collectionName = segments[segments.length - 1];
  return new MockColRef(null, fullPath, collectionName);
};

export const query = (colRef: MockColRef, ...constraints: any[]): MockQuery => {
  return new MockQuery(colRef, constraints);
};

// Query Constraints
export const where = (field: any, op: string, value: any) => ({
  type: "where",
  field: typeof field === "function" ? field() : String(field),
  op,
  value
});
export const orderBy = (field: string, direction: "asc" | "desc" = "asc") => ({ type: "orderBy", field, direction });
export const limit = (n: number) => ({ type: "limit", n });
export const documentId = () => "__documentId__";

// 4. Snapshots Emulation
export class MockDocSnapshot {
  constructor(private _exists: boolean, private _id: string, private _data: any, public ref: MockDocRef | null = null) {}
  id = this._id;
  exists() { return this._exists; }
  data() { return this._data || null; }
  get(field: string) { return this._data ? this._data[field] : undefined; }
}

export class MockQuerySnapshot {
  constructor(public docs: MockDocSnapshot[]) {}
  get empty() { return this.docs.length === 0; }
  get size() { return this.docs.length; }
  forEach(callback: (doc: MockDocSnapshot) => void) {
    this.docs.forEach(callback);
  }
}

// 5. Database CRUD APIs (Using Single 'documents' JSONB Table) with Offline Fallback
// opts.fresh: skip the cache fast-path and read the server row (used
// right after a join, when the cached room snapshot lacks our own
// membership until the next sweep).
export const getDoc = async (
  docRef: MockDocRef,
  opts?: { fresh?: boolean }
): Promise<MockDocSnapshot> => {
  const fromLocal = (): MockDocSnapshot => {
    const local = getLocalDocs().find(d => d.path === docRef.path);
    if (!local) {
      return new MockDocSnapshot(false, docRef.id, null, docRef);
    }
    return new MockDocSnapshot(true, docRef.id, local.data, docRef);
  };

  if (!isRealSupabase) {
    return fromLocal();
  }

  // Fast path: single-doc read must NOT download the whole table. Fetch just
  // this one path directly; the collection it belongs to loads lazily when the
  // app actually queries it.
  const cached = memoryDb.get(docRef.path);
  if (!opts?.fresh && cached && cached.data != null) {
    return new MockDocSnapshot(true, docRef.id, cached.data, docRef);
  }
  // A loaded scope alone proves nothing (its page may have been truncated or
  // the doc created after the load): fall through to the single-doc server
  // read below. Only sweep/server-proven deletions in missingPaths are trusted.
  // A cached "missing" mark used to short-circuit reads forever: a station
  // that was briefly absent (or briefly failed to load) stayed "gone" even
  // after it came back, which silently ejected users on entry. Always ask
  // the server; the mark is only a hint for writes, never for reads.
  if (missingPaths.has(docRef.path)) {
    missingPaths.delete(docRef.path);
  }

  // Relational collections read straight from their table (users/profiles).
  if (RELATIONAL_MAP[docRef.collectionName]) {
    try {
      const row = await readRelDoc(docRef.collectionName, docRef.id);
      if (row) {
        setCached(rowToCached(docRef.collectionName, row));
        return new MockDocSnapshot(true, docRef.id, rowToDoc(docRef.collectionName, row), docRef);
      }
      missingPaths.add(docRef.path);
    } catch (e) {
      console.warn(`[Supabase Compatibility] relational getDoc failed for ${docRef.path}:`, e);
    }
    return fromLocal();
  }

  // Table-backed collections read straight from their dedicated table
  // (rooms, admin_alerts, chats, notifications, friends, ...).
  const scope = scopeKeyOfPath(docRef.path);
  const bridge = getTableBridge(scope);
  if (bridge) {
    try {
      const supabase = await getSupabase();
      let query = supabase.from(bridge.table).select("*").eq(bridge.keyField, docRef.id);
      if (bridge.parentIdColumn) {
        query = query.eq(bridge.parentIdColumn, docRef.path.split("/")[1]);
      }
      const { data, error } = await query.maybeSingle();
      if (!error && data) {
        const docData = bridge.rowToDoc(data);
        setCached({
          path: docRef.path,
          collection: docRef.collectionName,
          id: docRef.id,
          data: docData,
          updated_at: data.updated_at || data.created_at || ""
        });
        return new MockDocSnapshot(true, docRef.id, docData, docRef);
      }
      if (!error) missingPaths.add(docRef.path);
    } catch (e) {
      console.warn(`[Supabase Compatibility] table-backed getDoc failed for ${docRef.path}:`, e);
    }
    return fromLocal();
  }

  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("documents")
      .select("id, collection, path, data, updated_at")
      .eq("path", docRef.path)
      .maybeSingle();
    if (!error && data) {
      setCached({
        path: data.path,
        collection: data.collection,
        id: data.id,
        data: data.data,
        updated_at: data.updated_at || ""
      });
      return new MockDocSnapshot(true, docRef.id, data.data, docRef);
    }
    // If this doc truly does not exist server-side, record the miss so the
    // exact doc we queried won't hit the network again; a scope load, a
    // refresh or a write to this path will correct it.
    if (!error) {
      missingPaths.add(docRef.path);
    }
  } catch (e) {
    console.warn(`[Supabase Compatibility] direct getDoc failed for ${docRef.path}:`, e);
  }

  return fromLocal();
};

export const getDocs = async (queryOrCol: MockColRef | MockQuery): Promise<MockQuerySnapshot> => {
  const colRef = queryOrCol instanceof MockColRef ? queryOrCol : queryOrCol.colRef;
  const constraints = queryOrCol instanceof MockQuery ? queryOrCol.constraints : [];

  const runInMemoryFilter = (rawDocs: FallbackDoc[]) => {
    let documents = rawDocs
      .filter(d => d.collection === colRef.collectionName)
      .map(row => ({
        id: row.id,
        data: row.data,
        path: row.path
      }));

    // If query is for a subcollection, match path
    if (colRef.path.includes("/")) {
      const prefix = colRef.path + "/";
      documents = documents.filter(d => d.path.startsWith(prefix));
    }

    // Apply where constraints
    for (const constraint of constraints) {
      if (constraint.type === "where") {
        const { field, op, value } = constraint;
        documents = documents.filter(doc => {
          const docVal = field === "__documentId__" ? doc.id : (doc.data ? doc.data[field] : undefined);
          if (op === "==") return docVal === value;
          if (op === "!=") return docVal !== value;
          if (op === ">") return docVal > value;
          if (op === "<") return docVal < value;
          if (op === ">=") return docVal >= value;
          if (op === "<=") return docVal <= value;
          if (op === "array-contains") return Array.isArray(docVal) && docVal.includes(value);
          if (op === "in") return Array.isArray(value) && value.includes(docVal);
          return true;
        });
      }
    }

    // Apply ordering constraints
    const orderConstraint = constraints.find(c => c.type === "orderBy");
    if (orderConstraint) {
      const { field, direction } = orderConstraint;
      documents.sort((a, b) => {
        const valA = a.data ? a.data[field] : undefined;
        const valB = b.data ? b.data[field] : undefined;
        if (valA === valB) return 0;
        if (valA === undefined) return 1;
        if (valB === undefined) return -1;
        const comp = valA > valB ? 1 : -1;
        return direction === "asc" ? comp : -comp;
      });
    }

    // Apply limit
    const limitConstraint = constraints.find(c => c.type === "limit");
    if (limitConstraint) {
      documents = documents.slice(0, limitConstraint.n);
    }

    const snapshots = documents.map(d => new MockDocSnapshot(true, d.id, d.data, doc(colRef, d.id)));
    return new MockQuerySnapshot(snapshots);
  };

  if (!isRealSupabase) {
    return runInMemoryFilter(getLocalDocs());
  }

  const loaded = await ensureScopeLoaded(colRef);
  if (loaded) {
    return runInMemoryFilter(getCachedDocs(colRef));
  }
  return runInMemoryFilter(getLocalDocs());
};

// Top-level increment() sentinels inside an update payload
const extractIncrementFields = (updates: any): { field: string; amount: number }[] => {
  const out: { field: string; amount: number }[] = [];
  for (const key in updates) {
    const val = updates[key];
    if (val instanceof MockFieldValue && val.type === "increment") {
      out.push({ field: key, amount: Number(val.payload) || 0 });
    }
  }
  return out;
};

// Persist a write that contains increment() sentinels. Increments are applied
// ATOMICALLY on the server via the increment_document_field RPC (never as a
// client-computed sum, which causes lost updates). Non-increment fields are
// then written as a partial document so the server's incremented value is
// never overwritten. Returns true when fully handled server-side.
const persistIncremental = async (docRef: MockDocRef, updates: any, finalData: any): Promise<boolean> => {
  const increments = extractIncrementFields(updates);
  if (increments.length === 0) return false;

  const supabase = await getSupabase();
  for (const inc of increments) {
    const { error } = await supabase.rpc("increment_document_field", {
      p_path: docRef.path,
      p_field: inc.field,
      p_amount: inc.amount,
    });
    if (error) {
      if (!isRpcUnavailable(error)) {
        console.warn(`[Supabase Compatibility] atomic increment failed on ${docRef.path}.${inc.field}:`, error);
      }
      return false; // fall back to the legacy whole-document write
    }
  }

  const nonIncFields = Object.keys(updates).filter(
    (k) => !(updates[k] instanceof MockFieldValue && updates[k].type === "increment"),
  );
  if (nonIncFields.length === 0) return true; // increments only -> nothing else to persist

  const nonIncData: any = { ...finalData };
  for (const inc of increments) delete nonIncData[inc.field];

  const { error } = await supabase
    .from("documents")
    .upsert({
      path: docRef.path,
      collection: docRef.collectionName,
      id: docRef.id,
      data: nonIncData,
      updated_at: new Date().toISOString()
    }, { onConflict: "path" });

  if (error) {
    console.warn(`[Supabase Compatibility] partial write failed on ${docRef.path}:`, error);
    return false;
  }
  return true;
};

export const setDoc = async (docRef: MockDocRef, data: any, options?: { merge?: boolean }): Promise<void> => {
  const applyLocalSet = () => {
    const localDocs = getLocalDocs();
    const index = localDocs.findIndex(d => d.path === docRef.path);
    let finalData = data;
    if (options?.merge && index !== -1) {
      finalData = applyFieldValues(localDocs[index].data, data);
    } else {
      finalData = applyFieldValues({}, data);
    }

    const newDoc: FallbackDoc = {
      path: docRef.path,
      collection: docRef.collectionName,
      id: docRef.id,
      data: finalData,
      updated_at: new Date().toISOString()
    };

    if (index !== -1) {
      localDocs[index] = newDoc;
    } else {
      localDocs.push(newDoc);
    }
    saveLocalDocs(localDocs);
  };

  if (!isRealSupabase) {
    applyLocalSet();
    return;
  }

  let finalData = data;
  if (options?.merge) {
    const current = memoryDb.get(docRef.path);
    let base = current?.data;
    if (base == null && !missingPaths.has(docRef.path)) {
      const serverData = await getServerDocData(docRef.path);
      base = serverData != null ? serverData : getLocalDocs().find(d => d.path === docRef.path)?.data;
    }
    finalData = applyFieldValues(base || {}, data);
  } else {
    finalData = applyFieldValues({}, data);
  }

  // Optimistic commit: update UI instantly, persist to network in the background
  setCached({
    path: docRef.path,
    collection: docRef.collectionName,
    id: docRef.id,
    data: finalData,
    updated_at: new Date().toISOString()
  });
  notifyListeners(docRef.path);

  // Relational collections persist through the sanctioned RPC.
  if (RELATIONAL_MAP[docRef.collectionName]) {
    const res = await persistRelWrite(docRef, finalData);
    if (res === "ok") return;
    if (res === "error") {
      applyLocalSet();
      return;
    }
    // res === "missing" -> migration not applied yet, fall back to documents
  }

  // Table-backed collections write to their dedicated relational table.
  const writeScope = scopeKeyOfPath(docRef.path);
  const writeBridge = getTableBridge(writeScope);
  if (writeBridge) {
    try {
      const supabase = await getSupabase();

      // Client errors are logged through the sanctioned RPC only (the errors
      // table has direct writes revoked).
      if (writeBridge.table === "errors" && isRealSupabase) {
        const p_data = {
          uid: finalData.uid ?? null,
          username: finalData.userName ?? null,
          message: finalData.message ?? "",
          context: finalData.context ?? null,
          source: finalData.source ?? "",
          stack: finalData.stack ?? null,
          url: finalData.url ?? null,
          useragent: finalData.userAgent ?? null,
          count: finalData.count ?? 1,
          ts: typeof finalData.ts === "number" ? finalData.ts : Date.now(),
          createdat: toMs(finalData.createdAt) ?? undefined,
          extra: finalData.extra ?? {},
        };
        const { error } = await supabase.rpc("log_error", { p_data, p_id: docRef.id });
        if (error) throw error;
        return;
      }

      const row = writeBridge.docToRow({ ...finalData, id: docRef.id }, docRef.path);
      if (writeBridge.syncIsMs) {
        row[writeBridge.syncCol || "timestamp"] = Date.now();
      } else {
        row[writeBridge.syncCol || "updated_at"] = new Date().toISOString();
      }
      const onConflict =
        writeBridge.table === "friends" ? ["user_id", "friend_id"] : writeBridge.keyField;
      const { error } = await supabase
        .from(writeBridge.table)
        .upsert(row, { onConflict });
      if (error) throw error;
      return;
    } catch (err) {
      console.warn(`[Supabase Compatibility] table write failed on ${docRef.path}:`, err);
      queueFailedWrite(docRef, finalData);
      applyLocalSet();
      return;
    }
  }

  if (options?.merge) {
    const handled = await persistIncremental(docRef, data, finalData);
    if (handled) return;
  }

  try {
    const supabase = await getSupabase();
    const { error } = await supabase
      .from("documents")
      .upsert({
        path: docRef.path,
        collection: docRef.collectionName,
        id: docRef.id,
        data: finalData,
        updated_at: new Date().toISOString()
      }, { onConflict: "path" });

    if (error) throw error;
  } catch (err) {
    console.warn(`[Supabase Compatibility] setDoc failed on ${docRef.path}, storing locally:`, err);
    queueFailedWrite(docRef, finalData);
    applyLocalSet();
  }
};

export const updateDoc = async (docRef: MockDocRef, updates: any): Promise<void> => {
  const applyLocalUpdate = () => {
    const localDocs = getLocalDocs();
    const index = localDocs.findIndex(d => d.path === docRef.path);
    const currentData = index !== -1 ? localDocs[index].data : {};
    const finalData = applyFieldValues(currentData, updates);

    const newDoc: FallbackDoc = {
      path: docRef.path,
      collection: docRef.collectionName,
      id: docRef.id,
      data: finalData,
      updated_at: new Date().toISOString()
    };

    if (index !== -1) {
      localDocs[index] = newDoc;
    } else {
      localDocs.push(newDoc);
    }
    saveLocalDocs(localDocs);
  };

  if (!isRealSupabase) {
    applyLocalUpdate();
    return;
  }

  const current = memoryDb.get(docRef.path);
  let currentData = current?.data;
  if (currentData == null && !missingPaths.has(docRef.path)) {
    const serverData = await getServerDocData(docRef.path);
    currentData = serverData != null ? serverData : getLocalDocs().find(d => d.path === docRef.path)?.data;
  }
  const finalData = applyFieldValues(currentData || {}, updates);

  // Optimistic commit: update UI instantly, persist to network in the background
  setCached({
    path: docRef.path,
    collection: docRef.collectionName,
    id: docRef.id,
    data: finalData,
    updated_at: new Date().toISOString()
  });
  notifyListeners(docRef.path);

// Relational collections persist through the sanctioned RPC.
    if (RELATIONAL_MAP[docRef.collectionName]) {
      const res = await persistRelWrite(docRef, finalData);
      if (res === "ok") return;
      if (res === "error") {
        applyLocalUpdate();
        return;
      }
      // res === "missing" -> migration not applied yet, fall back to documents
    }

    // Table-backed collections (rooms, admin_alerts, chats, ...) upsert their row.
    const updScope = scopeKeyOfPath(docRef.path);
    const updBridge = getTableBridge(updScope);
    if (updBridge) {
      try {
        const supabase = await getSupabase();
        if (updBridge.table === "errors" && isRealSupabase) {
          const ts = typeof finalData.ts === "number" ? finalData.ts : Date.now();
          const { error } = await supabase.rpc("bump_error_count", {
            p_id: docRef.id,
            p_last_at: ts,
          });
          if (error) throw error;
          return;
        }
        const row = updBridge.docToRow({ ...finalData, id: docRef.id }, docRef.path);
        if (updBridge.syncIsMs) {
          row[updBridge.syncCol || "timestamp"] = Date.now();
        } else {
          row[updBridge.syncCol || "updated_at"] = new Date().toISOString();
        }
        const onConflict =
          updBridge.table === "friends" ? ["user_id", "friend_id"] : updBridge.keyField;
        const { error } = await supabase
          .from(updBridge.table)
          .upsert(row, { onConflict });
        if (error) {
          if (error.code === "42501") {
            applyLocalUpdate();
            return;
          }
          throw error;
        }
        return;
      } catch (err) {
        console.warn(`[Supabase Compatibility] updateDoc failed on ${docRef.path}, storing locally:`, err);
        queueFailedWrite(docRef, finalData);
        applyLocalUpdate();
        return;
      }
    }

    const handled = await persistIncremental(docRef, updates, finalData);
  if (handled) return;

  try {
    const supabase = await getSupabase();
    const { error } = await supabase
      .from("documents")
      .upsert({
        path: docRef.path,
        collection: docRef.collectionName,
        id: docRef.id,
        data: finalData,
        updated_at: new Date().toISOString()
      }, { onConflict: "path" });

    if (error) throw error;
  } catch (err) {
    console.warn(`[Supabase Compatibility] updateDoc failed on ${docRef.path}, storing locally:`, err);
    queueFailedWrite(docRef, finalData);
    applyLocalUpdate();
  }
};

export const addDoc = async (colRef: MockColRef, data: any): Promise<MockDocRef> => {
  const randomId = "id_" + Math.random().toString(36).substr(2, 9);
  const docRef = doc(colRef, randomId);
  await setDoc(docRef, data);
  return docRef;
};

export const deleteDoc = async (docRef: MockDocRef): Promise<void> => {
  const applyLocalDelete = () => {
    const localDocs = getLocalDocs();
    const filtered = localDocs.filter(d => d.path !== docRef.path);
    saveLocalDocs(filtered);
  };

  if (!isRealSupabase) {
    applyLocalDelete();
    return;
  }

  // Optimistic delete: update UI instantly, persist to network in the background
  const existing = memoryDb.get(docRef.path);
  if (existing) {
    removeCached(existing);
  } else {
    memoryDb.delete(docRef.path);
  }
  missingPaths.add(docRef.path);
  notifyListeners(docRef.path);

  try {
    const supabase = await getSupabase();

    // Table-backed collections delete from their dedicated relational table.
    const delScope = scopeKeyOfPath(docRef.path);
    const delBridge = getTableBridge(delScope);
    if (delBridge) {
      let q = supabase.from(delBridge.table).delete();
      q = q.eq(delBridge.keyField, docRef.id);
      if (delBridge.parentIdColumn) {
        q = q.eq(delBridge.parentIdColumn, docRef.path.split("/")[1]);
      }
      const { error } = await q;
      if (error) throw error;
      return;
    }

    // Relational collections delete from their real table.
    if (RELATIONAL_MAP[docRef.collectionName]) {
      const map = RELATIONAL_MAP[docRef.collectionName];
      const { error } = await supabase
        .from(map.table)
        .delete()
        .eq(map.keyField, docRef.id);
      if (error) throw error;
      return;
    }

    const { error } = await supabase
      .from("documents")
      .delete()
      .eq("path", docRef.path);

    if (error) throw error;
  } catch (err) {
    console.warn(`[Supabase Compatibility] deleteDoc failed on ${docRef.path}, removing locally:`, err);
    applyLocalDelete();
  }
};

// Realtime-free snapshot listener with local event-pubsub and resource-friendly smart polling
const getListenerPath = (queryOrDoc: MockDocRef | MockColRef | MockQuery): string => {
  if (queryOrDoc instanceof MockDocRef) return queryOrDoc.path;
  if (queryOrDoc instanceof MockColRef) return queryOrDoc.path;
  return queryOrDoc.colRef.path;
};

// Diff-based docChanges() support: remembers the last set of doc ids per listener
// path and reports added/removed docs on the next snapshot.
const snapshotDocHistory = new Map<string, string[]>();

const attachDocChanges = (path: string, snap: MockQuerySnapshot): MockQuerySnapshot => {
  const prevIds = snapshotDocHistory.get(path) || [];
  const curIds = snap.docs.map(d => d.id);
  snapshotDocHistory.set(path, curIds);
  (snap as any).docChanges = () => {
    const changes: any[] = [];
    curIds.forEach(id => {
      if (!prevIds.includes(id)) {
        const d = snap.docs.find(x => x.id === id);
        changes.push({ type: "added", doc: { id, data: () => (d ? d.data() : null) } });
      }
    });
    prevIds.forEach(id => {
      if (!curIds.includes(id)) {
        changes.push({ type: "removed", doc: { id, data: () => null } });
      }
    });
    return changes;
  };
  return snap;
};

export const onSnapshot = (
  queryOrDoc: MockDocRef | MockColRef | MockQuery,
  onNext: (snap: any) => void,
  onError?: (err: any) => void
) => {
  const isDoc = queryOrDoc instanceof MockDocRef;
  const listenerPath = getListenerPath(queryOrDoc);

  // Unsubscribe race: a getDoc/getDocs started before unsubscribe() must not
  // deliver after it. `active` flips false in the unsubscribe handler and
  // every pending delivery checks it.
  let active = true;
  const deliverDoc = () => {
    getDoc(queryOrDoc as MockDocRef)
      .then((snap) => { if (active) onNext(snap); })
      .catch((err) => { if (active) onError?.(err); });
  };
  const deliverQuery = () => {
    getDocs(queryOrDoc as MockColRef | MockQuery)
      .then((s) => attachDocChanges(listenerPath, s))
      .then((s) => { if (active) onNext(s); })
      .catch((err) => { if (active) onError?.(err); });
  };
  const deliver = () => { if (isDoc) deliverDoc(); else deliverQuery(); };

  // A lone doc subscription must register its scope with the delta sweep
  // and re-deliver once that scope has loaded: cache-first reads would
  // otherwise freeze the doc on a stale localStorage snapshot forever
  // (stale fleet owner/members, stale room participants).
  if (isDoc) {
    const docRef = queryOrDoc as MockDocRef;
    const scope = scopeKeyOfPath(docRef.path);
    void ensureScopeLoaded(new MockColRef(null, scope, docRef.collectionName)).then(() => {
      if (active) deliverDoc();
    });
  }

  // 1. Fire initial data load
  deliver();

  // Always register local callback to allow instant client-side updates upon local writes
  const localCb = () => {
    if (active) deliver();
  };
  const listener = { cb: localCb, path: listenerPath };
  listeners.add(listener);

  // Return unsubscribe handler
  return () => {
    active = false;
    listeners.delete(listener);
    // Don't keep per-listener history forever (memory grew one entry per
    // path for the whole session).
    snapshotDocHistory.delete(listenerPath);
  };
};

// Global refresh: one gentle request per minute (only while the window is focused
// and at least one listener is active) catches remote changes for all listeners
// at once instead of polling per listener. Minute spacing keeps idle study tabs
// from spending the whole free Egress quota on empty delta sweeps.
if (isRealSupabase) {
  setInterval(() => {
    if (listeners.size === 0) {
      return;
    }
    if (typeof document !== "undefined" && document.hidden) {
      return;
    }
    refreshFromServer();
  }, 60000);
}

// Transactions Support (Simple Lock-free execution wrapper)
export const runTransaction = async (dbInstance: any, updateFunction: (transaction: any) => Promise<any>): Promise<any> => {
  const transactionObj = {
    get: async (docRef: MockDocRef) => getDoc(docRef),
    set: async (docRef: MockDocRef, data: any, options?: any) => setDoc(docRef, data, options),
    update: async (docRef: MockDocRef, data: any) => updateDoc(docRef, data),
    delete: async (docRef: MockDocRef) => deleteDoc(docRef)
  };
  return await updateFunction(transactionObj);
};

export const writeBatch = (_dbInstance?: any) => {
  const operations: (() => Promise<void>)[] = [];
  return {
    set: (docRef: MockDocRef, data: any, options?: any) => {
      operations.push(() => setDoc(docRef, data, options));
    },
    update: (docRef: MockDocRef, data: any) => {
      operations.push(() => updateDoc(docRef, data));
    },
    delete: (docRef: MockDocRef) => {
      operations.push(() => deleteDoc(docRef));
    },
    commit: async () => {
      for (const op of operations) {
        await op();
      }
    }
  };
};


// 6. Auth Emulation APIs — implemented in ./supabaseAuth (auth-js only) to
// keep the full Supabase SDK out of the initial bundle. Re-exported here so
// firebase.ts and other call sites keep working unchanged.
export {
  auth,
  getAuth,
  mapSupabaseUser,
  signInWithPopup,
  signOut,
  signInAnonymously,
  onAuthStateChanged,
  onIdTokenChanged,
  signInWithRedirect,
  getRedirectResult,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  updateEmail,
  updatePassword,
  updateProfile,
  verifyBeforeUpdateEmail,
  GoogleAuthProvider,
  FacebookAuthProvider,
  GithubAuthProvider,
  TwitterAuthProvider,
  OAuthProvider,
  EmailAuthProvider,
  PhoneAuthProvider,
  RecaptchaVerifier,
} from "./supabaseAuth";

// 7. Global Exports
export const db = {};
export const initializeApp = (_config?: any) => ({});
export const getFirestore = (_app?: any, _databaseId?: any) => db;
export const initializeFirestore = (_app?: any, _settings?: any, _databaseId?: any) => db;
export const disableNetwork = async () => {};
export const getDocFromServer = getDoc;
