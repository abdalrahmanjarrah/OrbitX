import { describe, it, expect } from "vitest";
import { staleParticipants } from "../worker/lib/presenceSweep";

const NOW = 1_000_000_000_000;

const presence = (entries: Record<string, { lastSeenAt?: number; joinedAt?: number }>) =>
  new Map(Object.entries(entries));

describe("staleParticipants", () => {
  it("keeps a participant with a fresh heartbeat", () => {
    const stale = staleParticipants(
      { participants: ["a"], updatedAt: NOW - 60_000 },
      presence({ a: { lastSeenAt: NOW - 30_000 } }),
      NOW,
    );
    expect(stale).toEqual([]);
  });

  it("removes a participant whose heartbeat stopped for over 5 minutes", () => {
    const stale = staleParticipants(
      { participants: ["a"], updatedAt: NOW - 60_000 },
      presence({ a: { lastSeenAt: NOW - 301_000 } }),
      NOW,
    );
    expect(stale).toEqual(["a"]);
  });

  it("falls back to joinedAt when lastSeenAt is missing", () => {
    const stale = staleParticipants(
      { participants: ["a"], updatedAt: NOW },
      presence({ a: { joinedAt: NOW - 360_000 } }),
      NOW,
    );
    expect(stale).toEqual(["a"]);
  });

  it("gives a grace window to a new member with no presence doc yet", () => {
    const stale = staleParticipants(
      { participants: ["a"], updatedAt: NOW - 60_000 },
      presence({}),
      NOW,
    );
    expect(stale).toEqual([]);
  });

  it("removes a member with no presence doc once the room has been quiet past the window", () => {
    const stale = staleParticipants(
      { participants: ["a"], updatedAt: NOW - 360_000 },
      presence({}),
      NOW,
    );
    expect(stale).toEqual(["a"]);
  });

  it("only judges participants of that room", () => {
    const stale = staleParticipants(
      { participants: ["a", "b"], updatedAt: NOW - 360_000 },
      presence({ a: { lastSeenAt: NOW - 10_000 }, b: { lastSeenAt: NOW - 400_000 } }),
      NOW,
    );
    expect(stale).toEqual(["b"]);
  });
});
