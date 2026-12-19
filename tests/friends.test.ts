import { describe, expect, it } from "vitest";
import {
  addToBlockedList,
  computeMutualFriendIds,
  filterProfilesByName,
  isAcceptedFriendship,
  isOnlineNow,
  removeFromBlockedList,
} from "../src/lib/friends";

describe("friend helpers", () => {
  it("treats only accepted (or legacy no-status) rows as friends", () => {
    expect(isAcceptedFriendship("accepted")).toBe(true);
    expect(isAcceptedFriendship(undefined)).toBe(true);
    expect(isAcceptedFriendship(null)).toBe(true);
    expect(isAcceptedFriendship("")).toBe(true);
    expect(isAcceptedFriendship("pending")).toBe(false);
  });

  it("computes mutual friends as the intersection of both lists", () => {
    const mine = new Set(["a", "b", "c"]);
    const theirs = new Set(["b", "c", "d"]);
    expect(computeMutualFriendIds(mine, theirs)).toEqual(["b", "c"]);
    expect(computeMutualFriendIds(mine, new Set())).toEqual([]);
  });

  it("treats last-active within 5 minutes as online", () => {
    const now = 1_000_000;
    expect(isOnlineNow(now - 299_000, now)).toBe(true);
    expect(isOnlineNow(now - 300_000, now)).toBe(false);
    expect(isOnlineNow(undefined, now)).toBe(false);
    expect(isOnlineNow(0, now)).toBe(false);
  });

  it("adds/removes blocked ids without duplicates", () => {
    expect(addToBlockedList([], "u1")).toEqual(["u1"]);
    expect(addToBlockedList(["u1"], "u1")).toEqual(["u1"]);
    expect(addToBlockedList(["u1"], "u2")).toEqual(["u1", "u2"]);
    expect(removeFromBlockedList(["u1", "u2"], "u1")).toEqual(["u2"]);
  });

  it("filters profiles by name fragment, excluding given ids", () => {
    const profiles = [
      { uid: "1", displayName: "Salma Al-hosban" },
      { uid: "2", displayName: "سارة أحمد" },
      { uid: "3", displayName: "Omar" },
    ] as any[];
    expect(filterProfilesByName(profiles, "salma", new Set()).map((p: any) => p.uid)).toEqual(["1"]);
    expect(filterProfilesByName(profiles, "سارة", new Set()).map((p: any) => p.uid)).toEqual(["2"]);
    expect(filterProfilesByName(profiles, "", new Set(["2"])).map((p: any) => p.uid)).toEqual(["1", "3"]);
    expect(filterProfilesByName(profiles, "zzz", new Set())).toEqual([]);
  });
});
