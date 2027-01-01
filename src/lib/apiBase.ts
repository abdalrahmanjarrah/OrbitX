/** API origin for the desktop build (tauri:// has no API); empty = relative paths (web). */
export function apiBase(): string {
  const raw = import.meta.env.VITE_API_BASE as string | undefined;
  if (!raw) return "";
  return raw.replace(/\/+$/, "");
}

/** Prefix a path with the API base, joining with exactly one "/". */
export function apiUrl(path: string): string {
  return `${apiBase()}${path.startsWith("/") ? path : `/${path}`}`;
}
