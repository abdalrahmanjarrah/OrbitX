import { describe, it, expect } from "vitest";
import { sortSupportTickets, ticketActivityMs } from "../src/lib/supportSort";

const ticket = (over: Record<string, unknown>) => ({
  id: "t",
  status: "open",
  updatedAt: 0,
  messages: [] as { createdAt: number }[],
  ...over,
});

describe("sortSupportTickets", () => {
  it("puts open tickets above closed ones regardless of recency", () => {
    const closedNew = ticket({ id: "closed-new", status: "closed", updatedAt: 9000 });
    const openOld = ticket({ id: "open-old", status: "open", updatedAt: 1000 });
    const sorted = sortSupportTickets([closedNew, openOld]);
    expect(sorted.map((t) => t.id)).toEqual(["open-old", "closed-new"]);
  });

  it("orders by newest activity first within each group", () => {
    const a = ticket({ id: "a", updatedAt: 1000 });
    const b = ticket({ id: "b", updatedAt: 3000 });
    const c = ticket({ id: "c", updatedAt: 2000 });
    expect(sortSupportTickets([a, b, c]).map((t) => t.id)).toEqual(["b", "c", "a"]);
  });

  it("uses the last message time when updatedAt is missing (reply bumps ticket up)", () => {
    const replied = ticket({
      id: "replied",
      updatedAt: null,
      messages: [{ createdAt: 5000 }],
    });
    const quiet = ticket({ id: "quiet", updatedAt: 4000 });
    expect(sortSupportTickets([quiet, replied]).map((t) => t.id)).toEqual([
      "replied",
      "quiet",
    ]);
  });

  it("accepts ISO-string updatedAt (local optimistic writes)", () => {
    const t = ticket({ id: "iso", updatedAt: "2026-12-09T10:00:00.000Z" });
    expect(ticketActivityMs(t)).toBe(Date.parse("2026-12-09T10:00:00.000Z"));
  });
});
