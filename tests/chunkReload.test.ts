import { describe, it, expect } from "vitest";
import {
  isChunkLoadErrorMessage,
  reloadOnceForChunkError,
} from "../src/lib/chunkReload";

describe("isChunkLoadErrorMessage", () => {
  it("recognizes stale-chunk failures after a deploy", () => {
    expect(
      isChunkLoadErrorMessage(
        "Failed to fetch dynamically imported module: https://orbitx.study/assets/QuranPlayer-CgrKbQY1.js"
      )
    ).toBe(true);
    expect(isChunkLoadErrorMessage("Loading chunk 123 failed")).toBe(true);
    expect(
      isChunkLoadErrorMessage("ChunkLoadError: Loading chunk 42 failed")
    ).toBe(true);
    expect(
      isChunkLoadErrorMessage("Importing a module script failed for url 'x.js'")
    ).toBe(true);
  });

  it("ignores ordinary errors", () => {
    expect(isChunkLoadErrorMessage("Cannot read properties of undefined")).toBe(false);
    expect(isChunkLoadErrorMessage("Network request failed")).toBe(false);
    expect(isChunkLoadErrorMessage(undefined)).toBe(false);
    expect(isChunkLoadErrorMessage(null)).toBe(false);
    expect(isChunkLoadErrorMessage(42)).toBe(false);
  });
});

describe("reloadOnceForChunkError", () => {
  const fakeStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    };
  };

  it("allows one reload per cooldown window instead of once per tab", () => {
    const storage = fakeStorage();
    const t0 = 1_000_000;
    expect(reloadOnceForChunkError(storage, t0)).toBe(true);
    expect(reloadOnceForChunkError(storage, t0 + 60_000)).toBe(false);
    // A second deploy hours later in the same tab heals again.
    expect(reloadOnceForChunkError(storage, t0 + 11 * 60_000)).toBe(true);
  });
});
