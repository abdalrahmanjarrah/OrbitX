// Pure helpers for reading the Supabase session out of browser storage.
//
// The auth client is a bare `GoTrueClient`, so it writes its session under
// `authClient.storageKey` — which is `supabase.auth.token`. The legacy
// `sb-<project-ref>-auth-token` key belongs to supabase-js. Scanning for
// `sb-*-auth-token` therefore missed the real session and could resurrect a
// stale guest session from an older deployment, downgrading a signed-in user.

export type StoredAuthUser = {
  id: string;
  is_anonymous?: boolean;
  app_metadata?: { provider?: string } | null;
};

export type StoredAuthSession = {
  access_token: string;
  refresh_token: string;
  user?: StoredAuthUser;
};

export type SessionStorageLike = {
  getItem(key: string): string | null;
};

export type ReadAuthSessionOptions = {
  currentKey: string;
  legacyKey?: string | null;
  storage: SessionStorageLike;
  // When set, a stored session whose access token was issued by another
  // Supabase project (its JWT `ref` claim differs) is treated as absent.
  // The shared `supabase.auth.token` key survives a project migration, so
  // without this check the previous project's session is trusted as-is.
  expectedProjectRef?: string | null;
};

export const projectRefFromSupabaseUrl = (supabaseUrl: string): string | null => {
  if (!supabaseUrl) return null;
  try {
    return new URL(supabaseUrl).hostname.split(".")[0] || null;
  } catch {
    return null;
  }
};

export const accessTokenProjectRef = (token: string): string | null => {
  const part = token?.split(".")[1];
  if (!part) return null;
  try {
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
    const payload = JSON.parse(atob(padded));
    if (typeof payload?.ref === "string") return payload.ref;
    // Older GoTrue tokens carry no ref claim; the issuer URL names the project.
    if (typeof payload?.iss === "string") {
      return new URL(payload.iss).hostname.split(".")[0] || null;
    }
    return null;
  } catch {
    return null;
  }
};

export const isSessionFromProject = (
  session: StoredAuthSession,
  expectedProjectRef?: string | null,
): boolean => {
  if (!expectedProjectRef) return true;
  const ref = accessTokenProjectRef(session.access_token);
  // Tokens without a ref claim cannot be proven foreign; Supabase always
  // issues one, so only an explicit mismatch is rejected.
  return ref === null || ref === expectedProjectRef;
};

const parseStoredSession = (raw: string | null): StoredAuthSession | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.access_token !== "string" || !parsed.access_token) return null;
    if (typeof parsed?.refresh_token !== "string" || !parsed.refresh_token) return null;
    return parsed as StoredAuthSession;
  } catch {
    return null;
  }
};

export const isAnonymousStoredSession = (session: StoredAuthSession): boolean => {
  const user = session.user;
  if (!user) return false;
  return user.is_anonymous === true || user.app_metadata?.provider === "anonymous";
};

export const readAuthSession = ({
  currentKey,
  legacyKey,
  storage,
  expectedProjectRef,
}: ReadAuthSessionOptions): StoredAuthSession | null => {
  const current = parseStoredSession(storage.getItem(currentKey));
  if (current && isSessionFromProject(current, expectedProjectRef)) return current;

  if (!legacyKey || legacyKey === currentKey) return null;
  const legacy = parseStoredSession(storage.getItem(legacyKey));
  if (!legacy || !isSessionFromProject(legacy, expectedProjectRef)) return null;
  // A guest identity left behind by the old deployment must never come back
  // to life on its own; real sessions are safe to migrate once.
  return isAnonymousStoredSession(legacy) ? null : legacy;
};

export const shouldIgnoreStoredSession = (
  stored: StoredAuthSession,
  currentUser: { isAnonymous?: boolean } | null | undefined,
): boolean => {
  // Signed-out users and guests may keep a guest identity; only a real
  // signed-in user must be protected from a stale guest session.
  if (!currentUser || currentUser.isAnonymous === true) return false;
  return isAnonymousStoredSession(stored);
};

export const legacyAuthStorageKeyForUrl = (supabaseUrl: string): string | null => {
  const projectRef = projectRefFromSupabaseUrl(supabaseUrl);
  return projectRef ? `sb-${projectRef}-auth-token` : null;
};
