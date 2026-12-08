import {
  db,
  getDocs,
  updateDoc,
  doc,
  collection,
  query,
  where,
  limit,
} from "../firebase";
import { requestXpGrant } from "./xpSystem";
import { callRpc, patchCachedUserXp } from "../supabaseAdapter";
import type { UserData } from "../shared";

export const REFERRAL_REWARD_XP = 100;

const localPaidKey = (inviterUid: string, inviteeUid: string) =>
  `orbitx_ref_paid_${inviterUid}_${inviteeUid}`;

const wasPaidLocally = (inviterUid: string, inviteeUid: string): boolean => {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(localPaidKey(inviterUid, inviteeUid)) === "1";
  } catch {
    return false;
  }
};

const markPaidLocally = (inviterUid: string, inviteeUid: string) => {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(localPaidKey(inviterUid, inviteeUid), "1");
  } catch {}
};

/**
 * Pays the inviter 100 XP for each friend who signed up through their invite
 * link (?invite=UID). Runs once per app open on the inviter's own client.
 *
 * Why from the inviter's client:
 *  - grant_xp only lets a session award XP to itself, so the invitee's
 *    session cannot credit the inviter.
 *  - We scan profiles carrying `invitedBy == myUid` and grant once per pair,
 *    tracking payouts in `users/{uid}.referralsRewarded`.
 *
 * Guards:
 *  - Self-invites are skipped (invitedBy === own uid).
 *  - Guest accounts are never counted.
 *  - The grant goes through requestXpGrant(..., force=true) which routes to the
 *    server-side grant_xp RPC, so the server cooldown caps farming.
 *  - A local "paid" marker per inviter+invitee prevents repeat grants on reload
 *    when the remote marker fails to persist.
 */
export async function checkAndRewardReferrals(
  user: UserData,
  onRewarded?: (count: number) => void,
): Promise<void> {
  if (!user?.uid || user.isGuest) return;

  const already = new Set(user.referralsRewarded || []);
  // Mirror any already-recorded ids into local storage so future reloads stay safe.
  for (const id of Array.from(already)) markPaidLocally(user.uid, id);

  const profilesRef = collection(db, "profiles");
  const q = query(
    profilesRef,
    where("invitedBy", "==", user.uid),
    limit(50),
  );

  let snap;
  try {
    snap = await getDocs(q);
  } catch {
    return;
  }

  let rewarded = 0;
  for (const ds of snap.docs) {
    const profile = ds.data() as Partial<UserData>;
    const inviteeUid = profile.uid || ds.id;
    if (!inviteeUid || inviteeUid === user.uid) continue;
    if (profile.isGuest) continue;
    if (already.has(inviteeUid) || wasPaidLocally(user.uid, inviteeUid)) {
      already.add(inviteeUid);
      markPaidLocally(user.uid, inviteeUid);
      continue;
    }

    // Server-verified claim RPC first (migration 000026): unique-invitee
    // ledger + daily cap live server-side. Legacy grant is only the
    // pre-migration fallback.
    let granted = 0;
    const claim = await callRpc("claim_referral_reward", { p_invitee: inviteeUid });
    if (claim.success) {
      if (claim.data?.paid) {
        granted = REFERRAL_REWARD_XP;
        if (typeof claim.data.xp === "number") {
          patchCachedUserXp(user.uid, claim.data.xp, claim.data.level);
        }
      }
    } else {
      granted = await requestXpGrant(
        user.uid,
        user.fleetId || null,
        null,
        false,
        REFERRAL_REWARD_XP,
        "invite_referral",
        true,
      );
    }
    if (granted > 0) {
      already.add(inviteeUid);
      rewarded++;
      // Persist marker immediately so a reload cannot re-grant the same invitee.
      markPaidLocally(user.uid, inviteeUid);
      try {
        await updateDoc(doc(db, "users", user.uid), {
          referralsRewarded: Array.from(already),
        });
      } catch {
        // XP was already granted; local marker prevents a reload loop.
      }
    }
  }

  if (rewarded > 0) {
    onRewarded?.(rewarded);
  }
}
