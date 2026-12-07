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

export type DashboardTab =
  | "home"
  | "chat"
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
  | "challenges"
  | "systemmap";

const TAB_PATHS: Record<DashboardTab, string> = {
  home: "/",
  chat: "/chat",
  search: "/search",
  profile: "/profile",
  discussions: "/discussions",
  schedule: "/schedule",
  admin: "/admin",
  leaderboard: "/leaderboard",
  awareness: "/awareness",
  blackholes: "/blackholes",
  fleets: "/fleets",
  support: "/support",
  challenges: "/challenges",
  systemmap: "/systemmap",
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

export function pathForFleet(fleetId: string | null | undefined): string {
  return fleetId ? `/fleets/${fleetId}` : "/fleets";
}

export interface ParsedRoute {
  tab?: DashboardTab;
  userId?: string;
  stationId?: string;
  discussionId?: string;
  fleetId?: string;
  landing?: boolean;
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
  if (seg[0] === "station" && seg[1]) return { ...empty, stationId: seg[1] };
  if (seg[0] === "discussions" && seg[1]) {
    return { ...empty, tab: "discussions", discussionId: seg[1] };
  }
  if (seg[0] === "fleets" && seg[1]) {
    return { ...empty, tab: "fleets", fleetId: seg[1] };
  }
  const tab = PATH_TO_TAB.get(clean);
  return tab ? { ...empty, tab } : empty;
}
