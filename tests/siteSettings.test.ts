import { describe, it, expect } from "vitest";
import {
  normalizeSiteSettings,
  DEFAULT_SITE_SETTINGS,
} from "../src/lib/siteSettings";

describe("normalizeSiteSettings", () => {
  it("returns defaults for null/undefined/empty rows", () => {
    expect(normalizeSiteSettings(null)).toEqual(DEFAULT_SITE_SETTINGS);
    expect(normalizeSiteSettings(undefined)).toEqual(DEFAULT_SITE_SETTINGS);
    expect(normalizeSiteSettings([])).toEqual(DEFAULT_SITE_SETTINGS);
  });

  it("reads maintenance, banner and feature toggles", () => {
    const settings = normalizeSiteSettings([
      { key: "maintenance", value: { enabled: true, message: "صيانة" } },
      { key: "banner", value: { enabled: true, text: "أهلًا" } },
      { key: "features", value: { challenges: false, fleets: true } },
    ]);
    expect(settings.maintenance).toEqual({ enabled: true, message: "صيانة" });
    expect(settings.banner).toEqual({ enabled: true, text: "أهلًا" });
    expect(settings.features.challenges).toBe(false);
    expect(settings.features.fleets).toBe(true);
    // Untouched keys stay on.
    expect(settings.features.discussions).toBe(true);
    expect(settings.features.blackholes).toBe(true);
  });

  it("ignores garbage shapes and keeps defaults", () => {
    const settings = normalizeSiteSettings([
      { key: "maintenance", value: "not-an-object" },
      { key: "banner", value: { enabled: "yes", text: 42 } },
      { key: "features", value: null },
      { key: "unknown_key", value: { enabled: true } },
    ]);
    expect(settings).toEqual(DEFAULT_SITE_SETTINGS);
  });

  it("only accepts boolean feature values strictly", () => {
    const settings = normalizeSiteSettings([
      { key: "features", value: { challenges: 0, fleets: "false", discussions: false } },
    ]);
    expect(settings.features.challenges).toBe(true);
    expect(settings.features.fleets).toBe(true);
    expect(settings.features.discussions).toBe(false);
  });
});
