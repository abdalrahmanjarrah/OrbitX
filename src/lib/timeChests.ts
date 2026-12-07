import { doc, updateDoc } from "firebase/firestore";
import { db } from "../firebase";
import { callRpc, patchCachedUserXp } from "../supabaseAdapter";
import type { UserData } from "../shared";

export interface ChestConfig {
  delayMs: number;
  xp: number;
  icon: string;
}

export const CHEST_CONFIG: ChestConfig[] = [
  { delayMs: 5 * 60 * 1000, xp: 5, icon: "📦" },
  { delayMs: 15 * 60 * 1000, xp: 15, icon: "📦" },
  { delayMs: 30 * 60 * 1000, xp: 30, icon: "🎁" },
  { delayMs: 60 * 60 * 1000, xp: 60, icon: "🎁" },
  { delayMs: 120 * 60 * 1000, xp: 120, icon: "💎" },
];

function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function getStoredCycleStart(): number {
  try {
    return Number(localStorage.getItem("chest_cycle_start")) || 0;
  } catch {
    return 0;
  }
}

function getStoredClaimed(): number[] {
  try {
    return JSON.parse(localStorage.getItem("chest_claimed") || "[]");
  } catch {
    return [];
  }
}

function getStoredDate(): string {
  try {
    return localStorage.getItem("chest_last_date") || "";
  } catch {
    return "";
  }
}

function saveCycle(start: number, claimed: number[], date: string) {
  try {
    localStorage.setItem("chest_cycle_start", String(start));
    localStorage.setItem("chest_claimed", JSON.stringify(claimed));
    localStorage.setItem("chest_last_date", date);
  } catch {}
}

export type ChestStatus = "locked" | "ready" | "claimed";

export interface ChestState {
  cycleStart: number;
  statuses: ChestStatus[];
  timeUntilNext: number;
  allClaimed: boolean;
}

// getChestState is polled every second by the UI. Guard DB writes so the
// same cycle/claimed set is written at most once per page load.
const chestDbWrites = new Set<string>();

function writeChestsToDb(
  user: UserData | null | undefined,
  cycleStart: number,
  claimed: number[],
  date: string,
): void {
  if (!user?.uid || user.isGuest) return;
  const key = `${user.uid}:${date}:${cycleStart}:${claimed.join(",")}`;
  if (chestDbWrites.has(key)) return;
  chestDbWrites.add(key);
  updateDoc(doc(db, "users", user.uid), {
    timeChests: { cycleStart, claimedChests: claimed, lastCycleDate: date },
  }).catch(() => {
    chestDbWrites.delete(key);
  });
}

function parseClaimedChests(value: unknown): number[] {
  return Array.isArray(value)
    ? value.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n))
    : [];
}

function readDbChests(user?: UserData | null): { cycleStart: number; claimed: number[]; date: string } | null {
  const tc = (user as any)?.timeChests;
  if (!tc || typeof tc !== "object") return null;
  const date = typeof tc.lastCycleDate === "string" ? tc.lastCycleDate : "";
  const cycleStart = Number(tc.cycleStart) || 0;
  const claimed = parseClaimedChests(tc.claimedChests);
  if (!date || !cycleStart) return null;
  return { cycleStart, claimed, date };
}

// The server is the authority for today's cycle: its start is anchored by the
// server clock (resetting local storage cannot restart the timer) and its
// claimed list is server-signed (clearing local state cannot re-open a paid
// chest). Sync once per page load; the 1-second UI poll picks the corrected
// local state up on its next tick. If the RPC is unreachable the local
// display keeps working, but claims stay fail-closed (see claimChest).
const serverCycleSyncAttempted = new Set<string>();

function syncChestCycleFromServer(user: UserData | null | undefined): void {
  if (!user?.uid || user.isGuest) return;
  const today = todayDate();
  const key = `${user.uid}:${today}`;
  if (serverCycleSyncAttempted.has(key)) return;
  serverCycleSyncAttempted.add(key);

  callRpc("start_chest_cycle", {})
    .then((res) => {
      const cycleStart = Number(res.data?.cycleStartMs);
      if (!res.success || !Number.isFinite(cycleStart) || cycleStart <= 0) return;
      const claimed = parseClaimedChests(res.data?.claimedChests);
      saveCycle(cycleStart, claimed, today);
      writeChestsToDb(user, cycleStart, claimed, today);
    })
    .catch(() => {});
}

export function getChestState(user?: UserData | null): ChestState {
  syncChestCycleFromServer(user);
  const today = todayDate();
  const dbState = readDbChests(user);
  const storedDate = getStoredDate();

  let cycleStart = getStoredCycleStart();
  let claimed = getStoredClaimed();

  // DB is the source of truth when present (survives cleared storage / new device).
  if (dbState && dbState.date === today) {
    cycleStart = dbState.cycleStart;
    claimed = dbState.claimed;
    // Keep local mirror in sync so UI stays consistent within this session.
    if (storedDate !== today || getStoredCycleStart() !== cycleStart) {
      saveCycle(cycleStart, claimed, today);
    } else {
      // ensure local claimed mirrors DB (DB wins)
      const local = getStoredClaimed();
      const merged = Array.from(new Set([...local, ...claimed]));
      if (merged.length !== local.length) saveCycle(cycleStart, merged, today);
      claimed = merged;
      // Local-only claims (DB write failed earlier) flow back to the DB once.
      if (merged.length !== dbState.claimed.length) {
        writeChestsToDb(user, cycleStart, merged, today);
      }
    }
  } else if (dbState && dbState.date !== today) {
    // New day per DB record (or stale DB) -> start fresh cycle. But if this
    // device already rolled over today, keep its cycle (user prop may be a
    // stale snapshot; resetting every second would pin the timer at zero).
    if (storedDate === today && getStoredCycleStart()) {
      cycleStart = getStoredCycleStart();
      claimed = getStoredClaimed();
    } else {
      cycleStart = Date.now();
      claimed = [];
      saveCycle(cycleStart, claimed, today);
      writeChestsToDb(user, cycleStart, claimed, today);
    }
  } else if (storedDate !== today || !cycleStart) {
    cycleStart = Date.now();
    claimed = [];
    saveCycle(cycleStart, claimed, today);
    writeChestsToDb(user, cycleStart, claimed, today);
  } else {
    claimed = getStoredClaimed();
    // If local has state but DB has nothing (older account), mirror local -> DB once.
    if (!dbState) {
      writeChestsToDb(user, cycleStart, claimed, today);
    }
  }

  const elapsed = Date.now() - cycleStart;
  const statuses: ChestStatus[] = CHEST_CONFIG.map((chest, i) => {
    if (claimed.includes(i)) return "claimed";
    if (elapsed >= chest.delayMs) return "ready";
    return "locked";
  });

  const firstLockedIdx = statuses.findIndex((s) => s === "locked");
  const timeUntilNext =
    firstLockedIdx >= 0
      ? Math.max(0, CHEST_CONFIG[firstLockedIdx].delayMs - elapsed)
      : 0;

  const allClaimed = statuses.every((s) => s === "claimed");

  return { cycleStart, statuses, timeUntilNext, allClaimed };
}

export async function claimChest(
  chestIndex: number,
  user: UserData,
): Promise<number> {
  if (!user?.uid || user.isGuest) return 0;

  const state = getChestState(user);
  if (state.statuses[chestIndex] !== "ready") return 0;

  // Server-signed claim is the ONLY path: claim_time_chest verifies elapsed
  // time from its own anchored cycle start, marks the chest claimed, and
  // awards the server-priced XP in one transaction. Resetting local storage
  // or the local timer cannot re-open a paid chest, and a failed RPC pays
  // nothing (fail-closed) instead of falling back to a local grant.
  const res = await callRpc("claim_time_chest", {
    p_chest_index: chestIndex,
    p_fleet_id: user.fleetId || null,
  });
  if (!res.success || !res.data) return 0;

  // Adopt the server's cycle/claimed truth locally (covers already-claimed
  // refusals from another tab/device and not-yet-due refusals).
  const cycleStart = Number(res.data.cycleStartMs) || state.cycleStart;
  const claimed = parseClaimedChests(res.data.claimedChests);
  saveCycle(cycleStart, claimed, todayDate());
  writeChestsToDb(user, cycleStart, claimed, todayDate());

  // Reflect the server-confirmed balance immediately (no reload / sweep wait).
  if (typeof res.data.xp === "number") {
    patchCachedUserXp(user.uid, res.data.xp, res.data.level);
  }

  return Number(res.data.granted || 0);
}
