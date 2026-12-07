import { describe, it, expect, vi, beforeEach } from "vitest";

const callRpcMock = vi.fn();
const requestXpGrantMock = vi.fn().mockResolvedValue(999);

// NOTE: vitest.config aliases 'firebase/firestore' to src/supabaseAdapter.ts,
// so doc/updateDoc must live in this same mock (a separate firestore mock
// would collide on the resolved path and shadow callRpc).
vi.mock("../src/supabaseAdapter", () => ({
  callRpc: (...args: any[]) => callRpcMock(...args),
  isRpcUnavailable: () => false,
  patchCachedUserXp: vi.fn(),
  doc: vi.fn(() => ({})),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  increment: vi.fn(() => ({})),
}));

vi.mock("../src/lib/xpSystem", () => ({
  requestXpGrant: (...args: any[]) => requestXpGrantMock(...args),
}));

vi.mock("../src/firebase", () => ({
  db: {},
  updateDoc: vi.fn().mockResolvedValue(undefined),
}));

import { claimChest } from "../src/lib/timeChests";

function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

function seedReadyCycle(elapsedMs: number) {
  const cycleStart = Date.now() - elapsedMs;
  localStorage.setItem("chest_cycle_start", String(cycleStart));
  localStorage.setItem("chest_claimed", JSON.stringify([]));
  localStorage.setItem("chest_last_date", todayUTC());
  return cycleStart;
}

function storedClaimed(): number[] {
  return JSON.parse(localStorage.getItem("chest_claimed") || "[]");
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function wireRpc(cycleStart: number, claimResponse: any) {
  callRpcMock.mockImplementation(async (fn: string) => {
    if (fn === "start_chest_cycle") {
      return {
        success: true,
        data: { cycleStartMs: cycleStart, claimedChests: [], date: todayUTC() },
        error: null,
      };
    }
    if (fn === "claim_time_chest") return claimResponse;
    return { success: false, data: null, error: { message: "unknown rpc" } };
  });
}

describe("claimChest (server-signed claims)", () => {
  beforeEach(() => {
    localStorage.clear();
    callRpcMock.mockReset();
    requestXpGrantMock.mockClear();
  });

  it("pays only the amount the server granted and syncs claimed state from the server", async () => {
    const cycleStart = seedReadyCycle(16 * 60 * 1000); // chests 0 and 1 ready
    wireRpc(cycleStart, {
      success: true,
      data: {
        granted: 5,
        alreadyClaimed: false,
        cycleStartMs: cycleStart,
        claimedChests: [0],
        xp: 105,
        level: 2,
      },
      error: null,
    });

    const user: any = { uid: "chest-user-1", isGuest: false };
    const granted = await claimChest(0, user);
    await flush();

    expect(granted).toBe(5);
    expect(requestXpGrantMock).not.toHaveBeenCalled();
    expect(storedClaimed()).toEqual([0]);
  });

  it("returns 0 and adopts the server claimed list when the server says already claimed", async () => {
    const cycleStart = seedReadyCycle(16 * 60 * 1000);
    wireRpc(cycleStart, {
      success: true,
      data: {
        granted: 0,
        alreadyClaimed: true,
        cycleStartMs: cycleStart,
        claimedChests: [0, 1],
        xp: 120,
        level: 2,
      },
      error: null,
    });

    const user: any = { uid: "chest-user-2", isGuest: false };
    const granted = await claimChest(1, user);
    await flush();

    expect(granted).toBe(0);
    expect(storedClaimed()).toEqual([0, 1]);
  });

  it("fails closed (0 XP, no local claim) when the claim RPC fails", async () => {
    const cycleStart = seedReadyCycle(16 * 60 * 1000);
    wireRpc(cycleStart, {
      success: false,
      data: null,
      error: { code: "PGRST202", message: "function not found" },
    });

    const user: any = { uid: "chest-user-3", isGuest: false };
    const granted = await claimChest(0, user);
    await flush();

    expect(granted).toBe(0);
    expect(requestXpGrantMock).not.toHaveBeenCalled();
    expect(storedClaimed()).toEqual([]);
  });

  it("never calls the server for guest users", async () => {
    const cycleStart = seedReadyCycle(16 * 60 * 1000);
    wireRpc(cycleStart, { success: true, data: { granted: 5 }, error: null });

    const user: any = { uid: "chest-guest", isGuest: true };
    const granted = await claimChest(0, user);
    await flush();

    expect(granted).toBe(0);
    expect(callRpcMock).not.toHaveBeenCalledWith("claim_time_chest", expect.anything());
  });
});
