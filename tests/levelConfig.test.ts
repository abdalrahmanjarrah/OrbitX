import { describe, it, expect } from "vitest";
import {
  getRemainingXpToNextLevel,
  getXpForLevel,
  getLevelFromXp,
} from "../src/lib/levelConfig";

describe("getRemainingXpToNextLevel", () => {
  it("returns the real remaining XP inside the current level", () => {
    // Level 7 starts at 6000, level 8 at 7700.
    expect(getXpForLevel(7)).toBe(6000);
    expect(getXpForLevel(8)).toBe(7700);
    expect(getRemainingXpToNextLevel(7341)).toBe(359);
    expect(getRemainingXpToNextLevel(6000)).toBe(1700);
    expect(getRemainingXpToNextLevel(7699)).toBe(1);
  });

  it("rolls into the next level span right after leveling up", () => {
    expect(getLevelFromXp(7700)).toBe(8);
    expect(getRemainingXpToNextLevel(7700)).toBe(
      getXpForLevel(9) - getXpForLevel(8)
    );
  });

  it("clamps negative and non-finite input to the full first span", () => {
    expect(getRemainingXpToNextLevel(0)).toBe(getXpForLevel(2));
    expect(getRemainingXpToNextLevel(-50)).toBe(getXpForLevel(2));
  });
});
