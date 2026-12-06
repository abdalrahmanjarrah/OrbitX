/**
 * Daily habits: consecutive-day streak + once-per-day login reward.
 *
 * Architecture:
 * - computeStreak is pure (see streakCore.ts).
 * - applyDailyStreak is idempotent: it only writes to the DB when a new
 *   calendar day is detected, so re-mounting the home tab never causes
 *   extra writes (important for our Firestore quota headroom).
 * - The reward is granted through requestXpGrant -> grant_xp RPC, so it is
 *   capped (≤120) and anti-cheat safe. Guests may claim it too, but do not
 *   get a public profile.
 */
import { db, updateDoc } from "../firebase";
import { doc } from "firebase/firestore";
import { requestXpGrant } from "./xpSystem";
import { callRpc, isRpcUnavailable } from "../supabaseAdapter";
import { todayDateString, computeStreak } from "./streakCore";

export { todayDateString } from "./streakCore";

export const DAILY_REWARD_XP = 15;

export interface DailyStreakResult {
  streak: number;
  isNewDay: boolean;
  rewardDue: boolean;
}

export interface StreakUser {
  uid: string;
  streak?: number;
  lastActiveDate?: string;
  lastDailyReward?: string;
  fleetId?: string;
  isGuest?: boolean;
}

export async function applyDailyStreak(
  user: StreakUser,
): Promise<DailyStreakResult> {
  const today = todayDateString();
  const last = user.lastActiveDate || "";
  const currentStreak = user.streak || 0;
  const streak = computeStreak(last, currentStreak, today);
  const isNewDay = last !== today;

  if (isNewDay) {
    const updates: Record<string, string | number> = {
      streak,
      lastActiveDate: today,
    };
    await updateDoc(doc(db, "users", user.uid), updates).catch(() => {});
    if (!user.isGuest) {
      await updateDoc(doc(db, "profiles", user.uid), {
        streak,
        lastActiveDate: today,
      }).catch(() => {});
    }
  }

  const rewardDue = user.lastDailyReward !== today;
  return { streak, isNewDay, rewardDue };
}

export async function claimDailyReward(user: StreakUser): Promise<boolean> {
  const today = todayDateString();
  const grantDailyXp = () =>
    requestXpGrant(user.uid, user.fleetId, null, false, DAILY_REWARD_XP, "daily_reward", true);

  // Preferred path: atomic server-side once-per-day mark. The marker write
  // through rel_register_user silently drops lastdailyreward (see migration
  // 20261205000004), so the client-side marker alone cannot be trusted.
  const mark = await callRpc("mark_daily_reward", { p_day: today });
  if (mark.success) {
    if (!mark.data?.claimed) return false; // already claimed today, server-side
    const granted = await grantDailyXp();
    if (granted > 0) return true;
    // XP failed after marking: clear the marker so the user can retry today.
    await callRpc("mark_daily_reward", { p_day: "" }).catch(() => {});
    return false;
  }
  if (!isRpcUnavailable(mark.error)) {
    return false;
  }

  // Fallback (mark_daily_reward not deployed yet): legacy grant-first flow.
  const granted = await grantDailyXp();
  if (!granted) return false;
  await updateDoc(doc(db, "users", user.uid), {
    lastDailyReward: today,
  }).catch(() => {});
  return true;
}
