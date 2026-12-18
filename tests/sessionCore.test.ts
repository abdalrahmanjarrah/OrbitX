import { describe, it, expect, vi, afterEach } from "vitest";
import {
  resolveStartTimeMs,
  generateAfkSchedule,
  computeRemainingSeconds,
  isFocusRound,
  isTimerRunning,
  classifyStationMessage,
  canControlStationRound,
  shouldResetAbandonedRound,
  isPushOptInNeeded,
} from "../src/lib/sessionCore";

describe("resolveStartTimeMs", () => {
  it("returns null for empty/falsy input", () => {
    expect(resolveStartTimeMs(null)).toBeNull();
    expect(resolveStartTimeMs(undefined)).toBeNull();
    expect(resolveStartTimeMs(0)).toBeNull();
    expect(resolveStartTimeMs("")).toBeNull();
  });

  it("parses ISO strings and rejects invalid strings", () => {
    const iso = "2026-01-01T12:00:00.000Z";
    expect(resolveStartTimeMs(iso)).toBe(new Date(iso).getTime());
    expect(resolveStartTimeMs("not-a-date")).toBeNull();
  });

  it("accepts epoch milliseconds numbers and rejects NaN numbers", () => {
    expect(resolveStartTimeMs(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(resolveStartTimeMs(NaN)).toBeNull();
  });

  it("handles Firestore Timestamp-like objects via toDate()", () => {
    const ts = { toDate: () => new Date("2026-02-02T00:00:00.000Z") };
    expect(resolveStartTimeMs(ts)).toBe(new Date("2026-02-02T00:00:00.000Z").getTime());
  });

  it("handles { seconds } objects (Supabase bridge rows) and NaN seconds", () => {
    expect(resolveStartTimeMs({ seconds: 1_700_000_000 })).toBe(1_700_000_000_000);
    expect(resolveStartTimeMs({ seconds: NaN })).toBeNull();
    expect(resolveStartTimeMs({ seconds: "not-a-number" })).toBeNull();
  });
});

describe("generateAfkSchedule", () => {
  it("returns [] for rounds shorter than ~11 minutes", () => {
    expect(generateAfkSchedule(600)).toEqual([]);
  });

  it("always returns numbers >= 600s and < duration - 60s", () => {
    const duration = 60 * 60; // 60 min
    for (let i = 0; i < 20; i++) {
      const sched = generateAfkSchedule(duration);
      expect(sched.length).toBeGreaterThan(0);
      for (const t of sched) {
        expect(t).toBeGreaterThanOrEqual(600);
        expect(t).toBeLessThan(duration - 60);
      }
    }
  });

  it("keeps consecutive checks at least 5 minutes apart", () => {
    const sched = generateAfkSchedule(60 * 60);
    for (let i = 1; i < sched.length; i++) {
      expect(sched[i] - sched[i - 1]).toBeGreaterThanOrEqual(300);
    }
  });

  it("produces a deterministic shape when Math.random is fixed", () => {
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const sched = generateAfkSchedule(1200);
      expect(sched).toEqual([870]);
    } finally {
      spy.mockRestore();
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
});

describe("computeRemainingSeconds", () => {
  it("clamps below zero to zero", () => {
    expect(computeRemainingSeconds(Date.now() - 60_000, 60_000, Date.now())).toBe(0);
  });

  it("is never NaN and never negative", () => {
    expect(computeRemainingSeconds(0, 0, Number.MAX_SAFE_INTEGER)).toBe(0);
  });

  it("computes the rounded-down remaining seconds in the normal range", () => {
    const start = 1_700_000_000_000;
    const durationMs = 25 * 60_000;
    const now = start + 65_000; // 1m5s elapsed → 23m55s left
    expect(computeRemainingSeconds(start, durationMs, now)).toBe(23 * 60 + 55);
  });
});

describe("state predicate helpers", () => {
  it("isFocusRound is true only for focus, not idle/break/undefined", () => {
    expect(isFocusRound("focus")).toBe(true);
    expect(isFocusRound("break")).toBe(false);
    expect(isFocusRound("idle")).toBe(false);
    expect(isFocusRound(undefined)).toBe(false);
  });

  it("isTimerRunning is false only for idle", () => {
    expect(isTimerRunning("focus")).toBe(true);
    expect(isTimerRunning("break")).toBe(true);
    expect(isTimerRunning("idle")).toBe(false);
    expect(isTimerRunning("unknown-value")).toBe(true);
  });
});

describe("classifyStationMessage", () => {
  it("classifies exit-penalty messages as distraction", () => {
    expect(
      classifyStationMessage({ isExitPenalty: true, userId: "user-1", type: "text" }),
    ).toBe("distraction");
  });

  it("classifies system messages as presence regardless of their text language", () => {
    expect(
      classifyStationMessage({ userId: "system", type: "text", text: "🚀 غادر المحرك المحطة." }),
    ).toBe("presence");
    expect(
      classifyStationMessage({ userId: "system", type: "text", text: "🚀 X joined the station." }),
    ).toBe("presence");
  });

  it("returns null for ordinary user messages", () => {
    expect(
      classifyStationMessage({ userId: "user-1", type: "text", text: "hello" }),
    ).toBeNull();
    expect(classifyStationMessage({})).toBeNull();
  });

  it("prioritizes distraction over presence when both flags exist", () => {
    expect(classifyStationMessage({ isExitPenalty: true, userId: "system" })).toBe(
      "distraction",
    );
  });
});

describe("canControlStationRound", () => {
  const room = (overrides: Record<string, unknown> = {}) => ({
    hostId: "host-1",
    creatorId: "host-1",
    participants: ["host-1", "member-1", "member-2"],
    ...overrides,
  });

  it("always lets the host control the round", () => {
    expect(canControlStationRound(room(), "host-1", false, false)).toBe(true);
    expect(canControlStationRound(room(), "host-1", false, true)).toBe(true);
  });

  it("lets an admin control the round", () => {
    expect(canControlStationRound(room(), "admin-1", true, false)).toBe(true);
  });

  it("does NOT let a member control while the host is still in the room", () => {
    expect(canControlStationRound(room(), "member-1", false, false)).toBe(false);
  });

  it("lets a member control once the host has left the participants", () => {
    const abandoned = room({ participants: ["member-1", "member-2"] });
    expect(canControlStationRound(abandoned, "member-1", false, false)).toBe(true);
  });

  it("never lets a spectator control, even after the host left", () => {
    const abandoned = room({ participants: ["member-1"] });
    expect(canControlStationRound(abandoned, "member-1", false, true)).toBe(false);
  });

  it("uses creatorId when hostId is missing", () => {
    const legacy = room({ hostId: undefined, participants: ["member-1"] });
    expect(canControlStationRound(legacy, "member-1", false, false)).toBe(true);
    expect(canControlStationRound(room({ hostId: undefined }), "member-1", false, false)).toBe(false);
  });

  it("is safe on a missing room", () => {
    expect(canControlStationRound(null, "member-1", false, false)).toBe(false);
  });
});

describe("shouldResetAbandonedRound", () => {
  const TEN_MIN = 10 * 60 * 1000;

  it("never resets an idle station", () => {
    expect(shouldResetAbandonedRound({ timerStatus: "idle", startTime: 1 }, Date.now())).toBe(false);
  });

  it("never resets a running round without a start time", () => {
    expect(shouldResetAbandonedRound({ timerStatus: "focus" }, Date.now())).toBe(false);
    expect(shouldResetAbandonedRound({ timerStatus: "focus", startTime: "bad" }, Date.now())).toBe(false);
  });

  it("does not reset a round that is still within a healthy window", () => {
    const now = 1_800_000_000_000;
    const round = { timerStatus: "focus", startTime: now - TEN_MIN, timerDuration: 25 };
    expect(shouldResetAbandonedRound(round, now)).toBe(false);
  });

  it("resets a focus round that ran far past its duration", () => {
    const now = 1_800_000_000_000;
    const round = { timerStatus: "focus", startTime: now - 90 * 60 * 1000, timerDuration: 25 };
    expect(shouldResetAbandonedRound(round, now)).toBe(true);
  });

  it("resets a break round that ran far past its duration", () => {
    const now = 1_800_000_000_000;
    const round = { timerStatus: "break", startTime: now - 60 * 60 * 1000, breakDuration: 5 };
    expect(shouldResetAbandonedRound(round, now)).toBe(true);
  });
});

describe("isPushOptInNeeded", () => {
  it("offers opt-in only when push works and permission is still undecided", () => {
    expect(isPushOptInNeeded(false, "default")).toBe(false);
    expect(isPushOptInNeeded(true, "granted")).toBe(false);
    expect(isPushOptInNeeded(true, "denied")).toBe(false);
    expect(isPushOptInNeeded(true, "default")).toBe(true);
  });
});