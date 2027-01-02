// Lightweight auth-only layer built on @supabase/auth-js (GoTrueClient).
// Keeping this separate from the full Supabase SDK means the landing page
// only ships the auth client (~100KB) instead of the entire supabase-js
// stack (auth + postgrest + realtime + storage) which is lazy-loaded on the
// first data call in supabaseAdapter.ts. Both clients share the same
// localStorage session token, so a login here is immediately visible there.
import { GoTrueClient, type Session, type User } from "@supabase/auth-js";
import {
  readAuthSession,
  shouldIgnoreStoredSession,
  legacyAuthStorageKeyForUrl,
  projectRefFromSupabaseUrl,
  accessTokenProjectRef,
  isSessionFromProject,
  type StoredAuthSession,
} from "./lib/authStorage";
import { DESKTOP_REDIRECT_URL, isTauri, logOAuthDebug, runDesktopOAuthFlow } from "./lib/desktopAuth";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || "https://your-project-id.supabase.co";
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || "your-anon-key";

export const authClient = new GoTrueClient({
  url: `${supabaseUrl}/auth/v1`,
  headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` },
  autoRefreshToken: true,
  persistSession: true,
  detectSessionInUrl: true,
});

if (import.meta.env.DEV && typeof window !== "undefined") {
  (window as any).__orbitxAuthClient = authClient;
}

let cachedUser: any = null;

// The OAuth popup can land on a different OrbitX origin (for example the
// canonical `orbitx.study` Site URL) when the current origin is not in the
// Supabase redirect allow-list. In that case the popup receives the session
// but the parent window cannot see it through localStorage. These origins are
// allowed to hand the freshly-created session back via postMessage.
const TRUSTED_AUTH_ORIGINS = [
  "https://orbitx.study",
  "https://www.orbitx.study",
  "https://orbitx.abdalrahmanjarrah94.workers.dev",
];

export const isTrustedAuthOrigin = (origin: string): boolean => {
  if (!origin) return false;
  if (typeof window !== "undefined" && origin === window.location.origin) return true;
  if (TRUSTED_AUTH_ORIGINS.includes(origin)) return true;
  try {
    const url = new URL(origin);
    return (
      (url.hostname === "localhost" || url.hostname === "127.0.0.1") &&
      (url.protocol === "http:" || url.protocol === "https:")
    );
  } catch {
    return false;
  }
};

// The auth client writes under its own key (`supabase.auth.token`). The
// `sb-<project-ref>-auth-token` key is the old supabase-js one; reading it is
// only a one-time migration path for real sessions, never for guests.
const AUTH_STORAGE_KEY =
  (authClient as unknown as { storageKey?: string }).storageKey || "supabase.auth.token";
const LEGACY_AUTH_STORAGE_KEY = legacyAuthStorageKeyForUrl(supabaseUrl);
const PROJECT_REF = projectRefFromSupabaseUrl(supabaseUrl);

const readStoredAuthSession = (): StoredAuthSession | null => {
  if (typeof window === "undefined") return null;
  try {
    return readAuthSession({
      currentKey: AUTH_STORAGE_KEY,
      legacyKey: LEGACY_AUTH_STORAGE_KEY,
      storage: window.localStorage,
      expectedProjectRef: PROJECT_REF,
    });
  } catch {
    return null;
  }
};

// The shared `supabase.auth.token` key survives a Supabase project migration.
// A session issued by the previous project must be dropped at load, before
// any code trusts it: its tokens fail every call on the new project (401s)
// and the app would sit on the loading screen forever.
const purgeStoredSessionFromOtherProject = (): void => {
  if (typeof window === "undefined" || !PROJECT_REF) return;
  try {
    for (const key of [AUTH_STORAGE_KEY, LEGACY_AUTH_STORAGE_KEY]) {
      if (!key) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const ref = accessTokenProjectRef(JSON.parse(raw)?.access_token || "");
      if (ref && ref !== PROJECT_REF) window.localStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable: the read paths above still filter by project ref.
  }
};
purgeStoredSessionFromOtherProject();

// Adopt a session that was written to the shared storage by another window
// (the OAuth popup or a second tab). `getSession()` already reads storage, but
// calling `setSession()` also refreshes the in-memory client and notifies the
// data client, so every later query uses the new identity.
let adoptingFromStorage: Promise<any | null> | null = null;
export const syncSessionFromStorage = async (): Promise<any | null> => {
  if (adoptingFromStorage) return adoptingFromStorage;
  adoptingFromStorage = (async () => {
    const stored = readStoredAuthSession();
    if (!stored) {
      if (cachedUser) cachedUser = null;
      return null;
    }
    // A stale guest session must never replace a signed-in user.
    if (shouldIgnoreStoredSession(stored, cachedUser)) {
      return cachedUser;
    }
    // If the same identity is already loaded there is nothing to adopt.
    if (cachedUser && stored.user && cachedUser.uid === stored.user.id) {
      return cachedUser;
    }
    const { data, error } = await authClient.setSession({
      access_token: stored.access_token,
      refresh_token: stored.refresh_token,
    });
    if (error) {
      // Do not surface the stored identity when it could not be adopted: the
      // real session in memory may still be the signed-in user.
      console.warn("[Auth] could not adopt the stored session:", error.message);
      return null;
    }
    return data.user ? mapSupabaseUser(data.user) : null;
  })().finally(() => {
    adoptingFromStorage = null;
  });
  return adoptingFromStorage;
};

// Adopt the exact tokens sent by the OAuth popup. Needed when the popup and
// the parent window end up on different origins and localStorage is not shared.
const jwtSubject = (token?: string | null): string | null => {
  if (!token) return null;
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(
      normalized.length + ((4 - (normalized.length % 4)) % 4),
      "=",
    );
    const payload = JSON.parse(atob(padded));
    return typeof payload?.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
};

export const adoptSessionTokens = async (
  accessToken?: string | null,
  refreshToken?: string | null,
): Promise<any | null> => {
  if (!accessToken || !refreshToken) return null;
  // Same identity already loaded (e.g. the same-origin storage event and the
  // popup message arriving together) — no need to repeat the network call.
  if (cachedUser && cachedUser.uid === jwtSubject(accessToken)) {
    return cachedUser;
  }
  const { data, error } = await authClient.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  if (error) {
    console.warn("[Auth] could not adopt popup session tokens:", error.message);
    return null;
  }
  return data.user ? mapSupabaseUser(data.user) : null;
};

export const mapSupabaseUser = (sbUser: User | null) => {
  if (import.meta.env.DEV && typeof window !== "undefined") {
    (window as any).__orbitxLastMappedUser = sbUser
      ? { id: sbUser.id, email: sbUser.email, is_anonymous: sbUser.is_anonymous, provider: sbUser.app_metadata?.provider }
      : "null";
  }
  if (!sbUser) {
    cachedUser = null;
    return null;
  }
  const isAnonymous = !!sbUser.is_anonymous || sbUser.app_metadata?.provider === "anonymous";
  const mapped = {
    uid: sbUser.id,
    id: sbUser.id,
    email: isAnonymous ? null : sbUser.email,
    displayName: isAnonymous
      ? (sbUser.user_metadata?.name || "زائر")
      : (sbUser.user_metadata?.full_name || sbUser.user_metadata?.name || "رائد فضاء"),
    photoURL: isAnonymous
      ? `https://api.dicebear.com/7.x/bottts/svg?seed=${sbUser.id}`
      : (sbUser.user_metadata?.avatar_url || ""),
    emailVerified: !!sbUser.email_confirmed_at,
    isAnonymous,
    providerData: isAnonymous
      ? []
      : [
          {
            providerId: "google",
            uid: sbUser.id,
            displayName: sbUser.user_metadata?.full_name || sbUser.user_metadata?.name || "رائد فضاء",
            email: sbUser.email,
            photoURL: sbUser.user_metadata?.avatar_url || "",
          },
        ],
    getIdToken: async () => {
      const { data } = await authClient.getSession();
      return data.session?.access_token || "";
    },
  };
  cachedUser = mapped;
  return mapped;
};

const sessionBelongsToThisProject = (session: Session | null): boolean =>
  !session ||
  isSessionFromProject(
    { access_token: session.access_token, refresh_token: session.refresh_token },
    PROJECT_REF,
  );

// Eagerly populate cachedUser from the current session.
if (typeof window !== "undefined") {
  authClient.getSession().then(({ data: { session } }) => {
    if (!sessionBelongsToThisProject(session)) {
      authClient.signOut().catch(() => {});
      return;
    }
    if (session?.user) mapSupabaseUser(session.user);
  }).catch(() => {});

  authClient.onAuthStateChange((_event, session) => {
    if (!sessionBelongsToThisProject(session)) {
      authClient.signOut().catch(() => {});
      cachedUser = null;
      return;
    }
    if (session?.user) mapSupabaseUser(session.user);
    else cachedUser = null;
  });
}

// Helper to get the correct redirect URL for the OAuth popup.
// Must stay on the SAME origin as the app so the PKCE code_verifier (stored in
// that origin's localStorage) can complete the session exchange inside the popup.
const getRedirectUrl = () => {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const base = import.meta.env.BASE_URL || "/";
  const basePath = base.startsWith("/") ? base : "/" + base;
  return (origin + basePath).replace(/\/+$/, "") || "https://orbitx.study";
};

// Google sign in via OAuth popup or redirection
export const signInWithPopup = async (authInstance: any, providerInstance: any) => {
  if (isTauri()) {
    // Drop the throwaway guest session FIRST: signOut({scope:"local"})
    // erases the PKCE code-verifier, so it must run before signInWithOAuth
    // writes a fresh one. (The popup path can sign out after opening the
    // popup because the exchange runs in the popup window immediately;
    // the loopback exchange here happens minutes later, same client.)
    const {
      data: { session: existingSession },
    } = await authClient.getSession();
    if (existingSession?.user?.is_anonymous) {
      await authClient.signOut({ scope: "local" }).catch(() => {});
    }
    const { data, error } = await authClient.signInWithOAuth({
      provider: "google",
      options: { redirectTo: DESKTOP_REDIRECT_URL, skipBrowserRedirect: true },
    });
    if (error) throw error;
    if (!data?.url) throw new Error("تعذّر تجهيز رابط تسجيل الدخول — أعد المحاولة");
    try {
      const ref = new URL(supabaseUrl).hostname.split(".")[0];
      logOAuthDebug("branch:verifier", localStorage.getItem(`sb-${ref}-auth-token-code-verifier`) ? "present" : "MISSING");
    } catch { /* diagnostics only */ }
    await runDesktopOAuthFlow(data.url, async (code) => {
      const { error: exchangeError } = await authClient.exchangeCodeForSession(code);
      if (exchangeError) throw exchangeError;
    });
    const mapped = await syncSessionFromStorage().catch(() => null);
    logOAuthDebug("branch:mapped", mapped ? `uid=${mapped.uid}` : "null");
    if (mapped) window.dispatchEvent(new Event("storage"));
    return { user: null };
  }

  const { data, error } = await authClient.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: getRedirectUrl(),
      skipBrowserRedirect: true,
    },
  });
  if (error) throw error;

  if (data?.url) {
    const width = 600;
    const height = 700;
    const left = window.screen.width / 2 - width / 2;
    const top = window.screen.height / 2 - height / 2;

    const popup = window.open(
      data.url,
      "supabase-oauth",
      `width=${width},height=${height},left=${left},top=${top},status=no,resizable=yes,scrollbars=yes`,
    );
    // A blocked popup used to fail silently. Surface it so the UI can
    // explain, and keep the guest session until OAuth actually opens.
    if (!popup) {
      throw new Error("تعذّر فتح نافذة تسجيل الدخول — اسمح بالنوافذ المنبثقة للموقع ثم أعد المحاولة");
    }
    popup.focus();

    // The popup is open: now it is safe to drop a throwaway guest session
    // locally so a stale bot identity cannot race the callback.
    const {
      data: { session: existingSession },
    } = await authClient.getSession();
    if (existingSession?.user?.is_anonymous) {
      await authClient.signOut({ scope: "local" }).catch(() => {});
    }

    // Poll to detect when the popup is closed (by user or automatic closing) and force a state check
    const pollTimer = setInterval(async () => {
      if (!popup || popup.closed) {
        clearInterval(pollTimer);
        // Adopt the session the popup just wrote to shared storage.
        const mapped = await syncSessionFromStorage().catch(() => null);
        if (mapped) {
          // Fire storage/auth events to trigger immediate state refresh in UI
          window.dispatchEvent(new Event("storage"));
        }
      }
    }, 500);
  }

  return { user: null }; // OAuth redirects, callback handles user state
};

/** Remove every Supabase auth session key from local storage (last resort). */
export function clearSupabaseAuthStorage(): void {
  try {
    Object.keys(localStorage)
      .filter((k) => k.includes("auth-token") || k === "supabase.auth.token")
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    // storage unavailable — nothing more we can do
  }
}

/**
 * Guaranteed sign-out. Prefer a full server-side revoke, but never hang on
 * it: with a stale/broken refresh token (or a wedged session lock) the
 * global call can stall forever, which is exactly how logout appeared to do
 * nothing on Chrome. Fall back to a local sign-out, then to force-clearing
 * the stored session. Always resolves.
 */
export const signOut = async (authInstance: any) => {
  const withTimeout = async <T,>(p: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("sign-out-timeout")), 3000);
    });
    try {
      return await Promise.race([p, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  // signOut() resolves with {error} instead of throwing: a network failure
  // used to return early and leave the user signed in with no message.
  try {
    const res: any = await withTimeout(authClient.signOut({ scope: "global" }));
    if (!res?.error) return;
  } catch {
    // fall through to the guaranteed local path
  }
  try {
    const res: any = await withTimeout(authClient.signOut({ scope: "local" }));
    if (!res?.error) return;
  } catch {
    // force-clear below
  }
  clearSupabaseAuthStorage();
  if (typeof window !== "undefined") {
    // A real StorageEvent carries e.key; a bare Event("storage") is ignored
    // by the auth listener, so the UI never learned about the sign-out.
    window.dispatchEvent(new StorageEvent("storage", { key: AUTH_STORAGE_KEY }));
  }
};

// Anonymous (guest) sign in — creates a throwaway account with no email/provider.
export const signInAnonymously = async (authInstance: any) => {
  const { data, error } = await authClient.signInAnonymously();
  if (error) throw error;
  const mapped = data?.user ? mapSupabaseUser(data.user) : null;
  if (mapped) {
    window.dispatchEvent(new Event("storage"));
  }
  return { user: mapped };
};

export const onAuthStateChanged = (authInstance: any, callback: (user: any) => void) => {
  // Supabase emits several events for the same identity (initial session,
  // storage sync, token refresh). App re-renders and data subscriptions depend
  // on this callback, so never notify twice with the same meaningful user.
  let lastUserKey: string | null = null;
  const emit = (mapped: any) => {
    const key = mapped
      ? [
          mapped.uid,
          mapped.email || "",
          mapped.isAnonymous ? "guest" : "user",
          mapped.displayName || "",
          mapped.photoURL || "",
        ].join("|")
      : "signed-out";
    if (key === lastUserKey) return;
    lastUserKey = key;
    callback(mapped);
  };

  // Try to resolve user synchronously from cachedUser or localStorage first to avoid flash of loading
  let resolvedSync = false;
  if (cachedUser) {
    emit(cachedUser);
    resolvedSync = true;
  } else {
    try {
      const stored = readStoredAuthSession();
      if (stored?.user) {
        emit(mapSupabaseUser(stored.user as unknown as User));
        resolvedSync = true;
      }
    } catch (e) {
      console.warn("Failed sync check in onAuthStateChanged:", e);
    }
  }

  // Trigger initial auth check
  authClient.getSession().then(({ data: { session } }) => {
    if (!sessionBelongsToThisProject(session)) {
      authClient.signOut().catch(() => {});
      emit(mapSupabaseUser(null));
      return;
    }
    emit(mapSupabaseUser(session?.user ?? null));
  }).catch(() => {
    if (!resolvedSync) emit(mapSupabaseUser(null));
  });

  // Wire up state listener
  const { data: { subscription } } = authClient.onAuthStateChange((_event, session) => {
    if (!sessionBelongsToThisProject(session)) {
      authClient.signOut().catch(() => {});
      emit(mapSupabaseUser(null));
      return;
    }
    emit(mapSupabaseUser(session?.user ?? null));
  });

  // Additional check when the window gains focus to guarantee instantaneous session synchronization
  const handleFocus = async () => {
    const mapped = await syncSessionFromStorage().catch(() => null);
    if (mapped) {
      emit(mapped);
      return;
    }
    if (!readStoredAuthSession()) {
      try {
        const {
          data: { session },
        } = await authClient.getSession();
        emit(mapSupabaseUser(session?.user ?? null));
      } catch {
        emit(mapSupabaseUser(null));
      }
    }
  };
  window.addEventListener("focus", handleFocus);

  // Set up storage event listener for instant state sync across popups, tabs and iframes
  const handleStorage = async (e: StorageEvent) => {
    const isAuthKey = e.key === AUTH_STORAGE_KEY || e.key === LEGACY_AUTH_STORAGE_KEY;
    if (!isAuthKey && e.key !== null) return;
    if (!readStoredAuthSession()) {
      // Only the real session disappearing means "signed out"; a legacy guest
      // key vanishing must not sign the user out.
      if (e.key === AUTH_STORAGE_KEY || e.key === null) emit(mapSupabaseUser(null));
      return;
    }
    const mapped = await syncSessionFromStorage().catch(() => null);
    if (mapped) emit(mapped);
  };
  window.addEventListener("storage", handleStorage);

  // Set up a BroadcastChannel to receive auth updates from popup
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel("supabase-auth-channel");
    channel.onmessage = async (event) => {
      if (event.data?.type !== "OAUTH_SUCCESS") return;
      const mapped =
        (await adoptSessionTokens(
          event.data?.access_token,
          event.data?.refresh_token,
        ).catch(() => null)) ??
        (await syncSessionFromStorage().catch(() => null));
      if (mapped) emit(mapped);
    };
  } catch (e) {
    console.error("Failed to initialize BroadcastChannel in listener:", e);
  }

  // Set up message listener for postMessage
  const handleMessage = async (event: MessageEvent) => {
    // Origin handshake for the OAuth popup: reply (no secrets) so the popup
    // can verify WHO opened it before posting tokens. Without this the popup
    // had to guess and used "*".
    if (event.data?.type === "supabase-oauth-ready") {
      try {
        (event.source as WindowProxy | null)?.postMessage(
          { type: "supabase-oauth-origin-ack" },
          event.origin,
        );
      } catch (e) {
        console.error("Failed to ack OAuth popup:", e);
      }
      return;
    }
    if (event.data?.type !== "supabase-oauth-success") return;
    if (!isTrustedAuthOrigin(event.origin)) {
      console.warn("[Auth] ignored OAuth message from untrusted origin:", event.origin);
      return;
    }
    const accessToken =
      typeof event.data?.access_token === "string" ? event.data.access_token : "";
    const refreshToken =
      typeof event.data?.refresh_token === "string" ? event.data.refresh_token : "";
    const mapped =
      (await adoptSessionTokens(accessToken, refreshToken).catch(() => null)) ??
      (await syncSessionFromStorage().catch(() => null));
    if (mapped) emit(mapped);
  };
  window.addEventListener("message", handleMessage);

  return () => {
    subscription.unsubscribe();
    window.removeEventListener("focus", handleFocus);
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener("message", handleMessage);
    if (channel) {
      try {
        channel.close();
      } catch (e) {
        console.error("Error closing channel:", e);
      }
    }
  };
};

export const onIdTokenChanged = (authInstance: any, callback: (user: any) => void) => {
  return onAuthStateChanged(authInstance, callback);
};

export const signInWithRedirect = async (authInstance: any, providerInstance: any) => {
  return signInWithPopup(authInstance, providerInstance);
};

export const getRedirectResult = async () => {
  const { data: { session } } = await authClient.getSession();
  return session?.user ? { user: mapSupabaseUser(session.user) } : null;
};

export const createUserWithEmailAndPassword = async (authInstance: any, email: string, password: string) => {
  const { data, error } = await authClient.signUp({ email, password });
  if (error) throw error;
  return { user: data.user ? mapSupabaseUser(data.user) : null };
};

export const signInWithEmailAndPassword = async (authInstance: any, email: string, password: string) => {
  const { data, error } = await authClient.signInWithPassword({ email, password });
  if (error) throw error;
  return { user: data.user ? mapSupabaseUser(data.user) : null };
};

export const sendPasswordResetEmail = async (authInstance: any, email: string) => {
  const { error } = await authClient.resetPasswordForEmail(email, {
    redirectTo: getRedirectUrl() + "/reset-password",
  });
  if (error) throw error;
};

export const sendEmailVerification = async (userInstance: any) => {
  console.log("sendEmailVerification is managed by Supabase flow on signup.");
};

export const sendSignInLinkToEmail = async (authInstance: any, email: string, actionCodeSettings: any) => {
  const { error } = await authClient.signInWithOtp({
    email,
    options: {
      emailRedirectTo: actionCodeSettings?.url || getRedirectUrl(),
    },
  });
  if (error) throw error;
};

export const signInWithEmailLink = async (authInstance: any, email: string, link: string) => {
  const { data: { session } } = await authClient.getSession();
  return { user: session?.user ? mapSupabaseUser(session.user) : null };
};

export const updateEmail = async (userInstance: any, newEmail: string) => {
  const { data, error } = await authClient.updateUser({ email: newEmail });
  if (error) throw error;
  return { user: data.user ? mapSupabaseUser(data.user) : null };
};

export const updatePassword = async (userInstance: any, newPassword: string) => {
  const { data, error } = await authClient.updateUser({ password: newPassword });
  if (error) throw error;
  return { user: data.user ? mapSupabaseUser(data.user) : null };
};

export const updateProfile = async (userInstance: any, profile: { displayName?: string; photoURL?: string }) => {
  const metadata: any = {};
  if (profile.displayName !== undefined) metadata.full_name = profile.displayName;
  if (profile.photoURL !== undefined) metadata.avatar_url = profile.photoURL;
  const { data, error } = await authClient.updateUser({
    data: metadata,
  });
  if (error) throw error;
  return { user: data.user ? mapSupabaseUser(data.user) : null };
};

export const verifyBeforeUpdateEmail = async (userInstance: any, newEmail: string) => {
  const { data, error } = await authClient.updateUser({ email: newEmail });
  if (error) throw error;
  return { user: data.user ? mapSupabaseUser(data.user) : null };
};

// Dummy provider instances (Firebase-compatible API surface)
export class GoogleAuthProvider {}
export class FacebookAuthProvider {}
export class GithubAuthProvider {}
export class TwitterAuthProvider {}
export class OAuthProvider {}
export class EmailAuthProvider {
  static credential(email: string, password: string) {
    return { providerId: "password", email, password };
  }
}
export class PhoneAuthProvider {}
export class RecaptchaVerifier {}

// Mock Auth wrapper exposing a Firebase-shaped `currentUser`
// (kept synchronous so existing `auth.currentUser?.uid` reads keep working).
class MockAuth {
  get currentUser() {
    if (cachedUser) return cachedUser;
    const stored = readStoredAuthSession();
    if (stored?.user) return mapSupabaseUser(stored.user as unknown as User);
    return null;
  }
}

// 7. Global Exports
export const auth = new MockAuth();
export const getAuth = (_app?: any) => auth;
