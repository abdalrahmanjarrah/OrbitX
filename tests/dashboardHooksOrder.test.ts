import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Regression guard for the Phase 155 crash ("Rendered fewer hooks than
// expected" when entering a station): Dashboard must not call top-level
// hooks after its conditional early returns, because React counts hooks
// per render and a branch flip then crashes the whole app. This static
// scan only checks 2-space-indented hook calls in the component body.
describe("Dashboard hooks order", () => {
  it("keeps all top-level hooks above the first conditional return", () => {
    const src = readFileSync(
      resolve(process.cwd(), "src/views/Dashboard.tsx"),
      "utf8",
    );
    const lines = src.split("\n");
    const retIdx = lines.findIndex((l) => /^ {2}if \(!user\) return null;/.test(l));
    expect(retIdx).toBeGreaterThan(-1);
    const hookRe = /^  (const \[|use(State|Effect|Memo|Callback|Ref|Context|Reducer)\()/;
    const lateHooks = lines.slice(retIdx + 1).filter((l) => hookRe.test(l));
    expect(lateHooks).toEqual([]);
  });
});
