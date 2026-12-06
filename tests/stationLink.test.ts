import { describe, expect, it } from "vitest";
import { stationIdFromPath, stationShareUrl } from "../src/lib/stationLink";

describe("stationIdFromPath", () => {
  it("extracts the station id from a deep link", () => {
    expect(stationIdFromPath("/station/id_jk4gd0t3q")).toBe("id_jk4gd0t3q");
    expect(stationIdFromPath("/station/id_jk4gd0t3q/")).toBe("id_jk4gd0t3q");
  });

  it("returns null for non-station paths", () => {
    expect(stationIdFromPath("/")).toBeNull();
    expect(stationIdFromPath("/station/")).toBeNull();
    expect(stationIdFromPath("/station/a/b")).toBeNull();
    expect(stationIdFromPath("/stations/id_x")).toBeNull();
  });
});

describe("stationShareUrl", () => {
  it("builds the canonical domain link", () => {
    expect(stationShareUrl("id_x1")).toContain("/station/id_x1");
  });
});
