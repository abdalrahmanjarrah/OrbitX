import { describe, it, expect } from "vitest";
import {
  ADMIN_CONSOLE_PATH,
  isAdminConsolePath,
  parseRoute,
  pathForTab,
  pathForDiscussion,
  pathForFleet,
  slugifyFleetName,
  shouldRedirectLoggedOutToLanding,
} from "../src/lib/routes";

describe("pathForTab", () => {
  it("maps every dashboard tab to its own path", () => {
    expect(pathForTab("home")).toBe("/");
    expect(pathForTab("leaderboard")).toBe("/leaderboard");
    expect(pathForTab("challenges")).toBe("/challenges");
    expect(pathForTab("fleets")).toBe("/fleets");
    expect(pathForTab("discussions")).toBe("/discussions");
    expect(pathForTab("schedule")).toBe("/schedule");
    expect(pathForTab("blackholes")).toBe("/blackholes");
    expect(pathForTab("support")).toBe("/support");
    expect(pathForTab("friends")).toBe("/friends");
    expect(pathForTab("search")).toBe("/search");
    expect(pathForTab("profile")).toBe("/profile");
  });
});

describe("parseRoute", () => {
  it("parses tab paths (with or without trailing slash)", () => {
    expect(parseRoute("/leaderboard")).toEqual({ tab: "leaderboard" });
    expect(parseRoute("/leaderboard/")).toEqual({ tab: "leaderboard" });
    // The old /admin tab path is retired: the panel lives on the secret
    // console path now, so /admin parses as an unknown route.
    expect(parseRoute("/admin").tab).toBeUndefined();
    // The awareness section was deleted entirely, so its old path is unknown.
    expect(parseRoute("/awareness").tab).toBeUndefined();
    expect(parseRoute("/friends")).toEqual({ tab: "friends" });
    expect(parseRoute("/")).toEqual({ tab: "home" });
    expect(parseRoute("")).toEqual({ tab: "home" });
  });

  it("parses the landing route", () => {
    expect(parseRoute("/landing")).toEqual({ landing: true, tab: undefined, userId: undefined, stationId: undefined, discussionId: undefined });
  });

  it("parses user profile deep links", () => {
    expect(parseRoute("/u/user-123")).toEqual({
      tab: undefined,
      userId: "user-123",
      stationId: undefined,
      discussionId: undefined,
      landing: undefined,
    });
  });

  it("parses discussion deep links", () => {
    const parsed = parseRoute("/discussions/disc-42");
    expect(parsed.tab).toBe("discussions");
    expect(parsed.discussionId).toBe("disc-42");
  });

  it("keeps station deep links intact", () => {
    const parsed = parseRoute("/station/station-9");
    expect(parsed.stationId).toBe("station-9");
    expect(parsed.tab).toBeUndefined();
  });

  it("returns empty for unknown paths", () => {
    expect(parseRoute("/no-such-page")).toEqual({
      tab: undefined,
      userId: undefined,
      stationId: undefined,
      discussionId: undefined,
      landing: undefined,
    });
  });
});

describe("fleet deep links", () => {
  it("parses per-fleet paths", () => {
    const parsed = parseRoute("/fleets/fleet-7");
    expect(parsed.tab).toBe("fleets");
    expect(parsed.fleetId).toBe("fleet-7");
    expect(parseRoute("/fleets").fleetId).toBeUndefined();
    expect(parseRoute("/fleets").tab).toBe("fleets");
  });

  it("builds fleet paths and falls back to the tab path", () => {
    expect(pathForFleet("fleet-7")).toBe("/fleets/fleet-7");
    expect(pathForFleet(null)).toBe("/fleets");
    expect(pathForFleet(undefined)).toBe("/fleets");
    expect(pathForFleet("")).toBe("/fleets");
  });

  it("builds named fleet paths (slug + id) and parses them back", () => {
    expect(pathForFleet({ id: "id_3vsscydut", name: "الشعب" })).toBe(
      "/fleets/الشعب-id_3vsscydut"
    );
    expect(pathForFleet({ id: "id_abc", name: "My Fleet!" })).toBe(
      "/fleets/my-fleet-id_abc"
    );
    const parsed = parseRoute("/fleets/الشعب-id_3vsscydut");
    expect(parsed.tab).toBe("fleets");
    expect(parsed.fleetId).toBe("id_3vsscydut");
    // Plain-id links from before slugs existed keep working.
    expect(parseRoute("/fleets/id_3vsscydut").fleetId).toBe("id_3vsscydut");
  });

  it("slugifies fleet names safely", () => {
    expect(slugifyFleetName("أسطول الشعب")).toBe("أسطول-الشعب");
    expect(slugifyFleetName("  My   Fleet!! ")).toBe("my-fleet");
    expect(slugifyFleetName("")).toBe("fleet");
    expect(slugifyFleetName(undefined)).toBe("fleet");
    expect(slugifyFleetName("!!!")).toBe("fleet");
    expect(slugifyFleetName("الشَّعْب")).toBe("الشعب");
  });
});

describe("shouldRedirectLoggedOutToLanding", () => {
  it("redirects logged-out deep links to /landing", () => {
    expect(shouldRedirectLoggedOutToLanding("/leaderboard")).toBe(true);
    expect(shouldRedirectLoggedOutToLanding("/u/user-1")).toBe(true);
    expect(shouldRedirectLoggedOutToLanding("/fleets/الشعب-id_x")).toBe(true);
    expect(shouldRedirectLoggedOutToLanding("/discussions")).toBe(true);
    expect(shouldRedirectLoggedOutToLanding("/no-such-page")).toBe(true);
  });

  it("redirects the root too, but leaves /landing and station links alone", () => {
    // Root "/" is the in-app home for signed-in users; logged-out visitors
    // there are sent to /landing (and restored to "/" after login).
    expect(shouldRedirectLoggedOutToLanding("/")).toBe(true);
    expect(shouldRedirectLoggedOutToLanding("")).toBe(true);
    expect(shouldRedirectLoggedOutToLanding("/landing")).toBe(false);
    expect(shouldRedirectLoggedOutToLanding("/station/station-9")).toBe(false);
  });
});

describe("admin console path", () => {
  it("is recognised exactly, with or without trailing slash", () => {
    expect(isAdminConsolePath(ADMIN_CONSOLE_PATH)).toBe(true);
    expect(isAdminConsolePath(ADMIN_CONSOLE_PATH + "/")).toBe(true);
    expect(isAdminConsolePath("/admin")).toBe(false);
    expect(isAdminConsolePath("/")).toBe(false);
  });

  it("is exempt from the logged-out landing redirect (gate handles sign-in)", () => {
    expect(shouldRedirectLoggedOutToLanding(ADMIN_CONSOLE_PATH)).toBe(false);
  });
});

describe("pathForDiscussion", () => {
  it("builds discussion paths and falls back to the tab path", () => {
    expect(pathForDiscussion("disc-42")).toBe("/discussions/disc-42");
    expect(pathForDiscussion(null)).toBe("/discussions");
    expect(pathForDiscussion(undefined)).toBe("/discussions");
    expect(pathForDiscussion("")).toBe("/discussions");
  });
});
