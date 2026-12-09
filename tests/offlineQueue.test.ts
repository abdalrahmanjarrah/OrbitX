import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Regression guard: a write that fails offline used to be applied to
// localStorage only and silently lost on reload (prefs, messages, rooms).
// Every localStorage fallback site must also queue the write for retry.
describe("offline write queue", () => {
  const src = readFileSync(
    resolve(process.cwd(), "src/supabaseAdapter.ts"),
    "utf8",
  );

  it("exports a flush entry point and retries on reconnect", () => {
    expect(src).toContain("export async function flushFailedWrites");
    expect(src).toContain('window.addEventListener("online"');
  });

  it("queues every write that falls back to localStorage", () => {
    const fallbacks = src.match(/storing locally:`, err\);|table write failed on \$\{docRef\.path\}:`, err\);/g) || [];
    const queued = (src.match(/queueFailedWrite\(docRef, finalData\)/g) || []).length;
    expect(fallbacks.length).toBeGreaterThan(0);
    expect(queued).toBe(fallbacks.length);
  });
});
