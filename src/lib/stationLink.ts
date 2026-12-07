// Per-station deep links: https://<domain>/station/<stationId>
// The link is just an address (not a secret). Membership gates in
// StudyRoomView decide who may actually enter private stations.

const PENDING_STATION_KEY = "pendingStationId";
// Capture runs once per page load: after Dashboard consumes the pending id,
// App re-renders must not rewrite it from the (still station) URL.
let pendingStationCaptured = false;

export function stationIdFromPath(pathname: string): string | null {
  const match = /^\/station\/([A-Za-z0-9_-]+)\/?$/.exec(pathname);
  return match ? match[1] : null;
}

export function capturePendingStationFromUrl(): string | null {
  if (typeof window === "undefined" || pendingStationCaptured) return null;
  pendingStationCaptured = true;
  const stationId = stationIdFromPath(window.location.pathname);
  if (!stationId) return null;
  try {
    // sessionStorage: the pending id must not outlive this tab/login handoff.
    sessionStorage.setItem(PENDING_STATION_KEY, stationId);
  } catch {}
  return stationId;
}

export function consumePendingStationId(): string | null {
  try {
    const stationId = sessionStorage.getItem(PENDING_STATION_KEY);
    if (stationId) sessionStorage.removeItem(PENDING_STATION_KEY);
    // Drop any pre-fix localStorage copy so it can never resurrect.
    localStorage.removeItem(PENDING_STATION_KEY);
    return stationId;
  } catch {
    return null;
  }
}

export function clearPendingStationId(): void {
  try {
    sessionStorage.removeItem(PENDING_STATION_KEY);
    localStorage.removeItem(PENDING_STATION_KEY);
  } catch {}
}

export function stationShareUrl(stationId: string): string {
  return `${window.location.origin}/station/${stationId}`;
}

export function syncStationUrl(stationId: string | null): void {
  if (typeof window === "undefined") return;
  const targetPath = stationId ? `/station/${stationId}` : "/";
  if (window.location.pathname !== targetPath) {
    window.history.replaceState(null, "", targetPath);
  }
}
