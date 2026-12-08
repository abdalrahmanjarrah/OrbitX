import { describe, expect, it } from "vitest";
import { getWeekStartISO } from "../src/lib/utils";

describe("getWeekStartISO", () => {
  it("returns the local Monday as YYYY-MM-DD", () => {
    // 2026-12-07 is a Monday; 2026-12-08 Tuesday; 2026-12-13 Sunday.
    expect(getWeekStartISO(new Date(2026, 11, 7, 15, 30))).toBe("2026-12-07");
    expect(getWeekStartISO(new Date(2026, 11, 8, 0, 30))).toBe("2026-12-07");
    expect(getWeekStartISO(new Date(2026, 11, 13, 23, 59))).toBe("2026-12-07");
    expect(getWeekStartISO(new Date(2026, 11, 14, 1, 0))).toBe("2026-12-14");
  });
});
