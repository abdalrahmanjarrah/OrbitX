import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Regression guard for the guided-tour kick-out bug (Phase 184). A real
// user finished two tours and the third kept ejecting him: on mobile every
// step silently skipped (joyride polled the hidden desktop pill copy),
// Esc/X only advanced a step in continuous mode (v2 props like
// showSkipButton are ignored by react-joyride v3), and a tour left at a
// stuck beacon resumed mid-tour on relaunch. These static checks pin the
// v3 semantics and the visible-target/before-hook wiring in place.
describe("guided tour guards", () => {
  const src = readFileSync(
    resolve(process.cwd(), "src/views/Dashboard.tsx"),
    "utf8",
  );

  it("uses real v3 skip semantics (X and Skip end the tour)", () => {
    expect(src).toContain('"skip"');
    expect(src).toContain('closeButtonAction: "skip"');
    expect(src).not.toContain("showSkipButton");
  });

  it("localizes the progress button (no English Next x of y)", () => {
    expect(src).toContain("nextWithProgress:");
    expect(src).toContain("من {total}");
  });

  it("disables joyride's own dismiss/overlay advance (Esc handled by app)", () => {
    expect(src).toContain("dismissKeyAction: false");
    expect(src).toContain("overlayClickAction: false");
  });

  it("remounts the tour fresh on every launch (no stuck beacon resume)", () => {
    expect(src).toContain("key={tourRunKey}");
    expect(src).toContain("setTourRunKey((k) => k + 1)");
  });

  it("targets the visible pill copy and switches tab via before hook", () => {
    expect(src).toContain("visibleTourTarget(selector)");
    expect(src).toContain("getClientRects().length > 0");
    expect(src).toContain("before: async () =>");
  });

  it("matches the CSS md breakpoint and drops disabled-feature steps", () => {
    expect(src).toContain("getTourSteps(window.innerWidth < 768)");
    expect(src).toContain("TOUR_FEATURE_BY_TARGET");
  });

  it("stops the tour on station entry and rechecks auto-start at fire time", () => {
    expect(src).toContain("if (activeStation) setRunTour(false);");
    expect(src).toContain("if (live.station || live.seenTour || live.wizardDone) return;");
  });
});
