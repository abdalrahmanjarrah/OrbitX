import { useSyncExternalStore } from "react";
import { getSupabase, isRealSupabase } from "../supabaseAdapter";

// Site-basics settings: maintenance mode, a persistent global banner, and
// on/off toggles for toggleable features. Stored server-side in
// public.site_settings (migration 20261205000011); every client reads them
// and the Dashboard enforces them. Fail-open everywhere: any fetch problem
// (offline, placeholder env, missing table) yields the defaults below, so
// settings can never lock the site (or its admins) out.

export type FeatureKey = "challenges" | "fleets" | "discussions" | "blackholes";

export interface SiteSettings {
  maintenance: { enabled: boolean; message: string };
  banner: { enabled: boolean; text: string };
  features: Record<FeatureKey, boolean>;
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  maintenance: { enabled: false, message: "" },
  banner: { enabled: false, text: "" },
  features: { challenges: true, fleets: true, discussions: true, blackholes: true },
};

export type SiteSettingsLoadState = "idle" | "ready" | "missing_table" | "error";

const asRecord = (v: any): Record<string, any> =>
  v && typeof v === "object" && !Array.isArray(v) ? v : {};

const asBool = (v: any, fallback: boolean): boolean =>
  typeof v === "boolean" ? v : fallback;

const asText = (v: any): string => (typeof v === "string" ? v : "");

/** Merge raw settings rows (or null/garbage) over the safe defaults. */
export function normalizeSiteSettings(
  rows: { key: string; value: any }[] | null | undefined
): SiteSettings {
  const byKey = new Map<string, any>();
  for (const row of rows || []) {
    if (row?.key) byKey.set(row.key, row.value);
  }
  const maintenance = asRecord(byKey.get("maintenance"));
  const banner = asRecord(byKey.get("banner"));
  const features = asRecord(byKey.get("features"));
  return {
    maintenance: {
      enabled: asBool(maintenance.enabled, DEFAULT_SITE_SETTINGS.maintenance.enabled),
      message: asText(maintenance.message),
    },
    banner: {
      enabled: asBool(banner.enabled, DEFAULT_SITE_SETTINGS.banner.enabled),
      text: asText(banner.text),
    },
    features: {
      challenges: asBool(features.challenges, true),
      fleets: asBool(features.fleets, true),
      discussions: asBool(features.discussions, true),
      blackholes: asBool(features.blackholes, true),
    },
  };
}

let snapshot: SiteSettings = DEFAULT_SITE_SETTINGS;
let loadState: SiteSettingsLoadState = "idle";
let fetching: Promise<SiteSettings> | null = null;
let refreshTimer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((cb) => cb());
}

function setSnapshot(next: SiteSettings) {
  if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
  snapshot = next;
  notify();
}

function isMissingTableError(error: any): boolean {
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  return (
    code === "PGRST205" ||
    code === "42P01" ||
    (message.includes("site_settings") && message.toLowerCase().includes("schema cache"))
  );
}

export async function fetchSiteSettings(force = false): Promise<SiteSettings> {
  if (!isRealSupabase) {
    loadState = "ready";
    notify();
    return snapshot;
  }
  if (fetching && !force) return fetching;
  fetching = (async () => {
    try {
      // The shell splash waits on this fetch: a hung network must not freeze
      // the whole app. Fail open to defaults after 4s.
      const timeout = (ms: number) =>
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("site-settings-timeout")), ms),
        );
      const supabase = await Promise.race([getSupabase(), timeout(4000)]);
      const query = supabase.from("site_settings").select("key,value");
      const { data, error } = await Promise.race([query, timeout(4000)]);
      if (error) throw error;
      loadState = "ready";
      setSnapshot(normalizeSiteSettings(data));
      // loadState transitions must notify even when settings are unchanged
      // (setSnapshot early-returns on equality) or the shell splash lingers.
      notify();
    } catch (error) {
      loadState = isMissingTableError(error) ? "missing_table" : "error";
      notify();
    } finally {
      fetching = null;
    }
    return snapshot;
  })();
  return fetching;
}

export async function saveSiteSetting(
  key: "maintenance" | "banner" | "features",
  value: SiteSettings[typeof key],
  adminUid: string
): Promise<boolean> {
  if (!isRealSupabase) return false;
  try {
    const supabase = await getSupabase();
    const { error } = await supabase.from("site_settings").upsert(
      {
        key,
        value,
        updated_by: adminUid,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" }
    );
    if (error) throw error;
    await fetchSiteSettings(true);
    return true;
  } catch (error) {
    loadState = isMissingTableError(error) ? "missing_table" : "error";
    notify();
    return false;
  }
}

function startPolling() {
  if (refreshTimer) return;
  void fetchSiteSettings();
  refreshTimer = setInterval(() => {
    void fetchSiteSettings(true);
  }, 45000);
}

function stopPollingIfIdle() {
  if (listeners.size > 0 || !refreshTimer) return;
  clearInterval(refreshTimer);
  refreshTimer = null;
}

function subscribeToSiteSettings(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  startPolling();
  const onFocus = () => {
    void fetchSiteSettings(true);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("focus", onFocus);
  }
  return () => {
    listeners.delete(onStoreChange);
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", onFocus);
    }
    stopPollingIfIdle();
  };
}

function subscribeToLoadState(onStoreChange: () => void): () => void {
  return subscribeToSiteSettings(onStoreChange);
}

export function useSiteSettings(): {
  settings: SiteSettings;
  loadState: SiteSettingsLoadState;
  refresh: () => Promise<SiteSettings>;
} {
  const settings = useSyncExternalStore(
    subscribeToSiteSettings,
    () => snapshot,
    () => snapshot
  );
  const state = useSyncExternalStore(
    subscribeToLoadState,
    () => loadState,
    () => loadState
  );
  return { settings, loadState: state, refresh: () => fetchSiteSettings(true) };
}
