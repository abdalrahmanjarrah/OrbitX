// Per-station deep links: https://<domain>/station/<stationId>
// The link is just an address (not a secret). Membership gates in
// StudyRoomView decide who may actually enter private stations.

const PENDING_STATION_KEY = "pendingStationId";

export function stationIdFromPath(pathname: string): string | null {
  const match = /^\/station\/([A-Za-z0-9_-]+)\/?$/.exec(pathname);
  return match ? match[1] : null;
}

export function capturePendingStationFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const stationId = stationIdFromPath(window.location.pathname);
  if (!stationId) return null;
  try {
    localStorage.setItem(PENDING_STATION_KEY, stationId);
  } catch {}
  return stationId;
}

export function consumePendingStationId(): string | null {
  try {
    const stationId = localStorage.getItem(PENDING_STATION_KEY);
    if (stationId) localStorage.removeItem(PENDING_STATION_KEY);
    return stationId;
  } catch {
    return null;
  }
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
