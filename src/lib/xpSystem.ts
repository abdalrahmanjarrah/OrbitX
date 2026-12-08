/**
 * XP System - Centralized logic for all XP and progression operations.
 * 
 * ==========================================
 * ⚠️ DEVELOPER PROTECTION WARNING ⚠️
 * ANY FUTURE XP WRITES **MUST** GO THROUGH THIS FILE ONLY.
 * 
 * No component, side-effect, or background interval should EVER use
 * updateDoc(), setDoc(), or increment() for XP, levels, or progression
 * directly. Direct mutations cause race conditions, allow client-side hacking,
 * and make debugging incredibly difficult.
 * 
 * If you need to grant/deduct XP:
 * Use: requestXpGrant() 
 * 
 * If you need to deduct XP for a storefront:
 * Use: purchaseItemXpDeduction()
 * 
 * We have a monkey-patch interceptor in DEV mode that will log loud warnings
 * if any component bypasses this architecture.
 * ==========================================
 * 
 * ARCHITECTURE & ANTI-CHEAT FLOW
 * ==========================================
 * 
 * 1. XP Flow:
 *    - Components call `requestXpGrant(..., amount, source)` instead of `updateDoc`.
 *    - Positive background XP uses transaction locking.
 *    - Exact new level is calculated dynamically during the transaction to ensure
 *      no level de-syncs happen if multiple XP sources trigger simultaneously.
 *    - Logs are sent to `Debugger` representing the success state.
 * 
 * 2. Anti-Cheat & Transaction Locking:
 *    - Every request uses `runTransaction`.
 *    - It calculates time differences securely on the cloud.
 * 
 * 3. Cooldown System & Multi-Tab Protection:
 *    - Checks `now - lastXpUpdate`.
 *    - If multiple tabs try to grant focus XP (e.g. they both calculate 1 min passed),
 *      the first one acquires the lock, increments `lastXpUpdate`. 
 *      The second tab fails the `< 50000ms` check and is safely discarded.
 * 
 * 4. Level Calculations:
 *    - Base formula: `Math.floor(XP / 1000) + 1`
 *    - Recalculated dynamically inside the transaction.
 * 
 * ==========================================
 */

import { db, updateDoc } from '../firebase';
import { doc } from 'firebase/firestore';
import { Debugger } from '../firebaseDebug';
import { callRpc, isRpcUnavailable, patchCachedUserXp } from '../supabaseAdapter';
import { getLevelFromXp } from './levelConfig';

// Whether the server-side grant_xp RPC has been deployed. Once confirmed
// present we stop using the client-side fallback entirely.
let xpRpcAvailable: boolean | null = null;

const rpcGrantXp = async (
  userId: string,
  fleetId: string | undefined,
  roomChallengeId: string | null,
  isPlayer1: boolean,
  amount: number,
  source: string,
  forceBypassLock: boolean
): Promise<number> => {
  const { success, data, error } = await callRpc('grant_xp', {
    p_user_id: userId,
    p_fleet_id: fleetId || null,
    p_challenge_id: roomChallengeId || null,
    p_is_player1: !!isPlayer1,
    p_amount: Math.round(amount),
    p_source: source,
    p_force: !!forceBypassLock,
  });
  if (success) {
    xpRpcAvailable = true;
    if (data?.blocked) return -1;
    if (!data?.success) return 0;
    Debugger.logXP(amount, source, (data?.xp || 0) - amount, data?.xp || 0);
    // Reflect the server-confirmed balance immediately (no reload / sweep wait).
    if (typeof data?.xp === 'number') patchCachedUserXp(userId, data.xp, data.level);
    // Trust the server-derived amount (migration 000017 may grant less
    // than requested); callers credit minutes/challenges from this value.
    return typeof data?.amount === 'number' ? data.amount : amount;
  }
  if (!isRpcUnavailable(error)) {
    Debugger.logSuspicious(`grant_xp RPC failed: ${String(error?.message || error)}`);
  }
  xpRpcAvailable = false;
  return 0;
};

/**
 * requestXpGrant
 * The primary method to grant or deduct XP safely.
 *
 * @param userId - The ID of the user receiving XP.
 * @param fleetId - The user's fleet ID, if any.
 * @param roomChallengeId - Challenge ID, if any.
 * @param isPlayer1 - Is the user player 1 in the challenge?
 * @param amount - The amount of XP to grant (positive) or deduct (negative).
 * @param source - A descriptive string identifying why this XP is given/taken.
 * @param forceBypassLock - Set to true for explicit one-time rewards (quests, exits, penalties) to bypass the time lock.
 */
export const requestXpGrant = async (
  userId: string, 
  fleetId: string | undefined, 
  roomChallengeId: string | null,
  isPlayer1: boolean,
  amount: number, 
  source: string,
  forceBypassLock: boolean = false
) => {
  if (amount === 0) return 0;
  // Fail-closed: XP only ever moves through the server-verified grant_xp
  // RPC. The legacy client-side transaction path silently diverged from
  // the server (phantom grants dropped by the relational layer) — a
  // failed/blocked RPC is a hard no, never a local fallback.
  return rpcGrantXp(userId, fleetId, roomChallengeId, isPlayer1, amount, source, forceBypassLock);
};

/**
 * purchaseItemXpDeduction
 * Safely deducts XP for store purchases. Uses transaction to prevent overdraft.
 */
export const purchaseItemXpDeduction = async (userId: string, price: number): Promise<boolean> => {
  if (price <= 0) return false;

  // Server-verified deduction first
  const { success, data } = await callRpc('purchase_item_deduct', {
    p_user_id: userId,
    p_price: Math.round(price),
  });
  if (success) {
    if (data?.success) {
      Debugger.logXP(-price, "store_purchase", (data?.xp || 0) + price, data?.xp || 0);
      if (typeof data?.xp === 'number') patchCachedUserXp(userId, data.xp, data.level);
      return true;
    }
    return false; // insufficient / invalid — server decision is final
  }

  return false;
}

/**
 * adminSetXP
 * Completely overwrites the user's XP (and optionally level) for absolute Admin overrides.
 * This bypasses the increment system altogether.
 * Now verified server-side: only accounts in the admins table may call it.
 */
export const adminSetXP = async (userId: string, newXp: number, newLevel?: number, currentActivity?: string, totalFocusSessions?: number) => {
    // Server-verified path first
    // Level is ALWAYS derived from XP (migration 000025 enforces it
    // server-side too); any caller-supplied level is ignored so the
    // stored level can never drift from the balance again.
    const { success, data } = await callRpc('admin_set_xp', {
      p_user_id: userId,
      p_xp: Math.round(newXp),
      p_level: getLevelFromXp(Math.round(newXp)),
    });
    if (success) {
      if (data?.success) {
        Debugger.logXP(newXp, "admin_override", 0, newXp);
        if (typeof data?.xp === 'number') patchCachedUserXp(userId, data.xp, data.level);
        // Keep activity fields in sync client-side (non-progression)
        if (currentActivity || totalFocusSessions !== undefined) {
          const userRef = doc(db, "users", userId);
          const profileRef = doc(db, "profiles", userId);
          const sync: any = {};
          if (currentActivity !== undefined) sync.currentActivity = currentActivity;
          if (totalFocusSessions !== undefined) sync.totalFocusSessions = totalFocusSessions;
          updateDoc(userRef, sync).catch(() => {});
          updateDoc(profileRef, sync).catch(() => {});
        }
        return true;
      }
      return false; // forbidden etc. — server decision is final
    }

    return false;
}

/**
 * grantChallengeReward
 * Awards the weekly challenge "champion" reward (XP, coins, badge) to the winner.
 * Uses the server-verified grant_challenge_reward RPC when deployed, otherwise
 * falls back to the legacy client-side direct writes.
 */
export const grantChallengeReward = async (challengeId: string, winnerId: string): Promise<boolean> => {
  const { success, data } = await callRpc('grant_challenge_reward', {
    p_challenge_id: challengeId,
    p_winner_id: winnerId,
  });
  if (success) {
    // Reflect the paid balance immediately instead of waiting for the sweep.
    if (data?.success && typeof data.xp === 'number') {
      patchCachedUserXp(winnerId, data.xp, data.level);
    }
    return !!data?.success;
  }

  return false;
}
