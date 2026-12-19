import { describe, expect, it } from "vitest";
import { mergeDuelCandidates } from "../src/lib/duelOpponents";

const u = (uid: string) => ({ uid, displayName: uid }) as any;

describe("mergeDuelCandidates", () => {
  it("merges friends and search results without duplicates", () => {
    const merged = mergeDuelCandidates("me", [u("a"), u("b")], [u("b"), u("c")]);
    expect(merged.map((x) => x.uid)).toEqual(["a", "b", "c"]);
  });

  it("never offers myself as an opponent", () => {
    const merged = mergeDuelCandidates("me", [u("me"), u("a")], [u("me")]);
    expect(merged.map((x) => x.uid)).toEqual(["a"]);
  });

  it("skips entries without a uid", () => {
    const merged = mergeDuelCandidates("me", [{ displayName: "x" } as any], []);
    expect(merged).toEqual([]);
  });
});
