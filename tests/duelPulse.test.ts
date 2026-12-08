import { describe, expect, it } from "vitest";
import {
  addMinutesToDuelPocket,
  duelPulseDelayMs,
  makeDuelPulseCode,
  type DuelPulsePocket,
} from "../src/lib/duelPulse";

describe("duel pulse helpers", () => {
  it("schedules pulses between 5 and 7 minutes", () => {
    expect(duelPulseDelayMs(() => 0)).toBe(5 * 60_000);
    expect(duelPulseDelayMs(() => 0.999)).toBeLessThan(7 * 60_000);
    expect(duelPulseDelayMs(() => 0.999)).toBeGreaterThanOrEqual(5 * 60_000);
  });

  it("schedules the first pulse sooner (2-3 minutes) so short sessions are not stranded", () => {
    expect(duelPulseDelayMs(() => 0, true)).toBe(2 * 60_000);
    expect(duelPulseDelayMs(() => 0.999, true)).toBeGreaterThanOrEqual(2 * 60_000);
    expect(duelPulseDelayMs(() => 0.999, true)).toBeLessThan(3 * 60_000);
  });

  it("makes 4-digit pulse codes", () => {
    expect(makeDuelPulseCode(() => 0)).toBe("1000");
    expect(makeDuelPulseCode(() => 0.999999)).toBe("9999");
  });

  it("accumulates held minutes per challenge and side", () => {
    const pocket: DuelPulsePocket = new Map();
    addMinutesToDuelPocket(pocket, "c1", "progressPlayer1", 3);
    addMinutesToDuelPocket(pocket, "c1", "progressPlayer1", 2);
    addMinutesToDuelPocket(pocket, "c2", "progressPlayer2", 4);
    expect(pocket.get("c1")).toEqual({ field: "progressPlayer1", minutes: 5 });
    expect(pocket.get("c2")).toEqual({ field: "progressPlayer2", minutes: 4 });
  });
});
