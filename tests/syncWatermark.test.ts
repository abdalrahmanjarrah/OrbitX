import { describe, it, expect, beforeEach } from "vitest";
import {
  readSyncWatermark,
  writeSyncWatermark,
  initialSyncWatermark,
} from "../src/supabaseAdapter";

const NOW = Date.parse("2026-12-18T20:00:00.000Z");

beforeEach(() => localStorage.clear());

describe("sync watermark (Egress guard)", () => {
  it("starts from a recent cutoff instead of 1970 on a fresh browser", () => {
    const start = initialSyncWatermark(NOW);
    expect(start).toBeGreaterThan(0);
    expect(start).toBeGreaterThan(NOW - 6 * 60 * 1000);
    expect(start).toBeLessThanOrEqual(NOW);
  });

  it("reuses the saved watermark after a reload", () => {
    const stamp = Date.parse("2026-12-18T19:42:00.000Z");
    writeSyncWatermark(stamp);
    expect(readSyncWatermark()).toBe(stamp);
    expect(initialSyncWatermark(NOW)).toBe(stamp);
  });

  it("falls back to a recent cutoff when the saved value is corrupt", () => {
    localStorage.setItem("orbitx:sync-watermark", "not-a-number");
    expect(initialSyncWatermark(NOW)).toBe(NOW - 5 * 60 * 1000);
  });
});
