// URL routing for the app: every view has its own shareable path.
//
//   /                      dashboard home (stations)
//   /landing               public landing page (even when signed in)
//   /<tab>                 dashboard tabs (leaderboard, challenges, ...)
//   /u/<uid>               another user's unified profile (modal)
//   /discussions/<id>      a specific discussion thread
//   /station/<id>          a study station (handled by stationLink too)
//
// Dashboard keeps the URL in sync with the open tab/profile/discussion and
// restores the view from the URL on load and on back/forward navigation.

import { stationIdFromPath } from "./stationLink";

/**
 * Standalone admin console path. Deliberately NOT in TAB_PATHS and not
 * linked from any main-site navigation: the panel lives outside the
 * dashboard shell, behind sign-in + admin role + a server-verified PIN
 * (see AdminConsoleGate / migration 000023). Bookmark it; don't share it.
 */
export const ADMIN_CONSOLE_PATH = "/admin-console-7f3k9";

export function isAdminConsolePath(pathname: string): boolean {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  return clean === ADMIN_CONSOLE_PATH;
}

export type DashboardTab =
  | "home"
  | "search"
  | "profile"
  | "discussions"
  | "schedule"
  | "admin"
  | "leaderboard"
  | "awareness"
  | "blackholes"
  | "fleets"
  | "support"
  | "friends"
  | "challenges";

const TAB_PATHS: Partial<Record<DashboardTab, string>> = {
  home: "/",
  search: "/search",
  profile: "/profile",
  discussions: "/discussions",
  schedule: "/schedule",
  // No "admin" entry: /admin is retired (panel moved to ADMIN_CONSOLE_PATH).
  leaderboard: "/leaderboard",
  awareness: "/awareness",
  blackholes: "/blackholes",
  fleets: "/fleets",
  support: "/support",
  friends: "/friends",
  challenges: "/challenges",
};

const PATH_TO_TAB = new Map<string, DashboardTab>(
  Object.entries(TAB_PATHS).map(([tab, path]) => [path, tab as DashboardTab])
);

export function pathForTab(tab: DashboardTab): string {
  return TAB_PATHS[tab] ?? "/";
}

export function pathForDiscussion(discussionId: string | null | undefined): string {
  return discussionId ? `/discussions/${discussionId}` : "/discussions";
}

/** URL-safe slug from a fleet name (Arabic letters kept, spaces/punct -> '-'). */
export function slugifyFleetName(name: unknown): string {
  if (typeof name !== "string") return "fleet";
  const slug = name
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u0652]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug || "fleet";
}

/**
 * Fleet path: with a fleet object it carries the human-readable slug plus
 * the real id (`/fleets/<slug>-<id>`) — the id makes it unique and keeps
 * old links working even after a rename. A bare id string keeps the plain
 * form for backward compatibility.
 */
export function pathForFleet(
  fleet: { id: string; name?: unknown } | string | null | undefined
): string {
  if (!fleet) return "/fleets";
  if (typeof fleet === "string") return fleet ? `/fleets/${fleet}` : "/fleets";
  if (!fleet.id) return "/fleets";
  return `/fleets/${slugifyFleetName(fleet.name)}-${fleet.id}`;
}

export interface ParsedRoute {
  tab?: DashboardTab;
  userId?: string;
  stationId?: string;
  discussionId?: string;
  fleetId?: string;
  landing?: boolean;
}

/**
 * Logged-out visitors are sent to /landing to sign in first — including at
 * the root "/", which is the in-app home for signed-in users (their intended
 * path, "/" included, is remembered and restored after login). /station/*
 * keeps its own capture-and-restore flow and is left alone.
 */
export function shouldRedirectLoggedOutToLanding(pathname: string): boolean {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  // The admin console handles its own sign-in prompt.
  if (isAdminConsolePath(clean)) return false;
  const parsed = parseRoute(clean);
  if (parsed.landing || parsed.stationId) return false;
  return true;
}

export function parseRoute(pathname: string): ParsedRoute {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  const empty: ParsedRoute = {
    tab: undefined,
    userId: undefined,
    stationId: undefined,
    discussionId: undefined,
    fleetId: undefined,
    landing: undefined,
  };
  if (clean === "/landing") return { ...empty, landing: true };
  const seg = clean.split("/").filter(Boolean);
  if (seg[0] === "u" && seg[1]) return { ...empty, userId: seg[1] };
  if (seg[0] === "station") {
    // Same validity rules as stationIdFromPath: a malformed segment (dot,
    // extra path part) is not a station — home, so the URL gets rewritten.
    const stationId = stationIdFromPath(clean);
    return stationId ? { ...empty, stationId } : { ...empty, tab: "home" };
  }
  if (seg[0] === "discussions" && seg[1]) {
    return { ...empty, tab: "discussions", discussionId: seg[1] };
  }
  if (seg[0] === "fleets" && seg[1]) {
    // Named form "<slug>-<id>": resolve by the real id suffix (ids contain
    // no '-', slugs never contain '_', so "-id_" marks the true id start).
    const marker = seg[1].indexOf("-id_");
    const fleetId = marker >= 0 ? seg[1].slice(marker + 1) : seg[1];
    return { ...empty, tab: "fleets", fleetId };
  }
  const tab = PATH_TO_TAB.get(clean);
  return tab ? { ...empty, tab } : empty;
}
