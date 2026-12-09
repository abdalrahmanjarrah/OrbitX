/**
 * Daily reward claim. Streak/day state lives server-side only:
 * claim_daily_reward computes and stores it atomically, and the card
 * reads it via get_daily_status. No client write touches streak here.
 */
import { callRpc, patchCachedUserXp } from "../supabaseAdapter";
import { todayDateString } from "./streakCore";

export { todayDateString } from "./streakCore";

export const DAILY_REWARD_XP = 15;

export interface StreakUser {
  uid: string;
  streak?: number;
  lastActiveDate?: string;
  lastDailyReward?: string;
  fleetId?: string;
  isGuest?: boolean;
}

export async function claimDailyReward(user: StreakUser): Promise<boolean> {
  const today = todayDateString();

  // Single server-bound path: the RPC marks the day AND pays atomically,
  // so no client-side double-claim window exists.
  // No client fallback: it used to pay XP through grant_xp while the marker
  // write was silently reverted by the counters guard (mark_daily_reward did
  // not set the progression flag), so the same user could claim again and
  // again. If the RPC is unavailable, fail closed.
  const claim = await callRpc("claim_daily_reward", { p_day: today });
  if (!claim.success) return false;
  if (!claim.data?.claimed) return false;
  if (typeof claim.data.xp === "number") {
    patchCachedUserXp(user.uid, claim.data.xp, claim.data.level);
  }
  return true;
}
