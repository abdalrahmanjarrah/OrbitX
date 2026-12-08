// Stale-chunk self-healing: after a deploy, hashed lazy chunks change names.
// A tab opened before the deploy still runs the old bundle and fails when it
// lazily imports a chunk that no longer exists ("Failed to fetch dynamically
// imported module"). The only real cure is a fresh index.html.

const RELOAD_GUARD_KEY = "orbitx-chunk-reload";
// A tab can live through several deploys: one reload per cooldown window
// instead of one per tab session (which left the second deploy unfixable).
const RELOAD_COOLDOWN_MS = 10 * 60 * 1000;

const CHUNK_ERROR_PATTERNS: RegExp[] = [
  /dynamically imported module/i,
  /Loading chunk/i,
  /ChunkLoadError/i,
  /Importing a module script failed/i,
];

export function isChunkLoadErrorMessage(message: unknown): boolean {
  if (typeof message !== "string" || !message) return false;
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(message));
}

type GuardStorage = Pick<Storage, "getItem" | "setItem">;

/** Returns true when no reload happened in the last cooldown window. */
export function reloadOnceForChunkError(
  storage: GuardStorage = sessionStorage,
  now: number = Date.now()
): boolean {
  try {
    const last = Number(storage.getItem(RELOAD_GUARD_KEY) || 0);
    if (last && now - last < RELOAD_COOLDOWN_MS) return false;
    storage.setItem(RELOAD_GUARD_KEY, String(now));
    return true;
  } catch {
    return true;
  }
}

/** Listen for chunk-load failures anywhere and reload once to heal. */
export function installChunkErrorAutoReload(): () => void {
  if (typeof window === "undefined") return () => {};

  const maybeReload = (message: unknown) => {
    if (!isChunkLoadErrorMessage(message)) return;
    if (reloadOnceForChunkError()) window.location.reload();
  };

  const onError = (e: ErrorEvent) => maybeReload(e.message);
  const onRejection = (e: PromiseRejectionEvent) =>
    maybeReload((e.reason as { message?: unknown } | null)?.message ?? String(e.reason ?? ""));
  // Vite fires this specifically for failed dynamic-import preloads.
  const onPreloadError = () => {
    if (reloadOnceForChunkError()) window.location.reload();
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("vite:preloadError", onPreloadError);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("vite:preloadError", onPreloadError);
  };
}
