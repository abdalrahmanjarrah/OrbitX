import { doc, updateDoc } from "firebase/firestore";
import { db } from "../firebase";
import { requestXpGrant } from "./xpSystem";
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

function readDbChests(user?: UserData | null): { cycleStart: number; claimed: number[]; date: string } | null {
  const tc = (user as any)?.timeChests;
  if (!tc || typeof tc !== "object") return null;
  const date = typeof tc.lastCycleDate === "string" ? tc.lastCycleDate : "";
  const cycleStart = Number(tc.cycleStart) || 0;
  const claimed = Array.isArray(tc.claimedChests)
    ? tc.claimedChests.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n))
    : [];
  if (!date || !cycleStart) return null;
  return { cycleStart, claimed, date };
}

export function getChestState(user?: UserData | null): ChestState {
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
  const state = getChestState(user);
  if (state.statuses[chestIndex] !== "ready") return 0;

  const chest = CHEST_CONFIG[chestIndex];
  const claimed = getStoredClaimed();
  if (claimed.includes(chestIndex)) return 0;

  const granted = await requestXpGrant(
    user.uid,
    user.fleetId || undefined,
    null,
    false,
    chest.xp,
    "time_chest",
    true,
  );

  // Only mark the chest as claimed once the server actually granted the XP.
  // Otherwise a denied grant (e.g. no user row yet) would lock it forever.
  if (granted > 0) {
    claimed.push(chestIndex);
    saveCycle(state.cycleStart, claimed, todayDate());

    writeChestsToDb(user, state.cycleStart, claimed, todayDate());
  }

  return granted;
}
