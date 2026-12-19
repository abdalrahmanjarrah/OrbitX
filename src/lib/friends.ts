// Friendship write operations + pure helpers for the friends page.
// Operations mirror the exact batches already used by UserModal /
// NotificationsDropdown so every surface writes the same server shapes.

import {
  doc,
  collection,
  query,
  where,
  limit,
  increment,
  serverTimestamp,
} from "firebase/firestore";
import { db, getDoc, getDocs, addDoc, deleteDoc, writeBatch } from "../firebase";
import { callRpc } from "../supabaseAdapter";
import { queueUserPrefs } from "./userPrefs";

export interface FriendActor {
  uid: string;
  displayName?: string;
  photoURL?: string | null;
}

// ---------- pure helpers ----------

// A friendship row is a friend only when accepted. Rows written before the
// status field existed carry no status and are legacy accepted friendships;
// an explicit "pending" is a request that still needs the other side's yes.
export const isAcceptedFriendship = (status: unknown): boolean =>
  status == null || status === "" || status === "accepted";

export const computeMutualFriendIds = (mine: Set<string>, theirs: Set<string>): string[] =>
  [...mine].filter((id) => theirs.has(id));

export const isOnlineNow = (lastActiveTime: number | undefined | null, now: number): boolean =>
  !!lastActiveTime && now - lastActiveTime < 300_000;

export const addToBlockedList = (blocked: string[], uid: string): string[] =>
  blocked.includes(uid) ? blocked : [...blocked, uid];

export const removeFromBlockedList = (blocked: string[], uid: string): string[] =>
  blocked.filter((id) => id !== uid);

export const normalizeNameForSearch = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .trim();

export function filterProfilesByName<T extends { displayName?: string }>(
  profiles: T[],
  queryText: string,
  excludeIds: Set<string>,
): T[] {
  const withUid = profiles.filter((p: any) => p.uid && !excludeIds.has(p.uid));
  const q = normalizeNameForSearch(queryText);
  if (!q) return withUid;
  return withUid.filter((p) => normalizeNameForSearch(p.displayName || "").includes(q));
}

// Local mirror of the blocked list (instant + available in surfaces that
// don't receive the full user object, e.g. the notifications dropdown).
const blockedLocalKey = (uid: string) => `blockedUserIds:${uid}`;

export function getLocalBlockedIds(uid: string): string[] {
  try {
    const raw = localStorage.getItem(blockedLocalKey(uid));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function setLocalBlockedIds(uid: string, ids: string[]): void {
  try {
    localStorage.setItem(blockedLocalKey(uid), JSON.stringify(ids));
  } catch {}
}

function persistBlockedList(uid: string, ids: string[]): void {
  setLocalBlockedIds(uid, ids);
  queueUserPrefs(uid, { blockedUserIds: ids });
}

// ---------- write operations (mirror existing flows) ----------

export async function sendFriendRequest(me: FriendActor, targetUid: string): Promise<void> {
  const batch = writeBatch(db);
  batch.set(doc(db, "users", me.uid, "friends", targetUid), {
    status: "pending",
    timestamp: serverTimestamp(),
  });
  batch.set(doc(collection(db, "users", targetUid, "notifications")), {
    type: "friend_request",
    senderId: me.uid,
    senderName: me.displayName || "",
    senderPhoto: me.photoURL || "",
    content: `يريد ${me.displayName || "شخص"} أن يكون صديقك في الفضاء!`,
    read: false,
    timestamp: serverTimestamp(),
  });
  await batch.commit();
}

export async function acceptFriendRequest(
  me: FriendActor,
  senderUid: string,
  notificationId: string,
): Promise<void> {
  // Preferred path: atomic server RPC (migration 000021). The legacy batch
  // below increments the OTHER user's friendsCount through
  // rel_register_user, which forbids cross-user writes for non-admins —
  // that silently stranded accepted requests as "pending" (verified live:
  // accepter got no error, sender stayed pending, no accepted notif).
  const rpc = await callRpc("accept_friend_request", {
    p_sender: senderUid,
    p_recipient: me.uid,
    p_notification_id: notificationId,
  });
  if (rpc.success) return;

  // Fallback until the migration is applied (or RPC unavailable).
  const batch = writeBatch(db);
  batch.set(doc(db, "users", me.uid, "friends", senderUid), {
    status: "accepted",
    timestamp: serverTimestamp(),
  });
  batch.set(doc(db, "users", senderUid, "friends", me.uid), {
    status: "accepted",
    timestamp: serverTimestamp(),
  });
  batch.update(doc(db, "users", me.uid), { friendsCount: increment(1) });
  batch.update(doc(db, "users", senderUid), { friendsCount: increment(1) });
  batch.delete(doc(db, "users", me.uid, "notifications", notificationId));
  await batch.commit();

  if (senderUid && senderUid !== me.uid) {
    addDoc(collection(db, "users", senderUid, "notifications"), {
      type: "friend_request_accepted",
      content: `قبل ${me.displayName || "شخص"} طلب صداقتك! أنتم الآن رفقاء في الفضاء. 🚀`,
      senderId: me.uid,
      senderName: me.displayName || "",
      senderPhoto: me.photoURL || "",
      read: false,
      timestamp: serverTimestamp(),
    }).catch(() => {});
  }
}

export async function declineFriendRequest(
  me: FriendActor,
  senderUid: string,
  notificationId: string,
): Promise<void> {
  await deleteDoc(doc(db, "users", me.uid, "notifications", notificationId));
  if (senderUid) {
    deleteDoc(doc(db, "users", senderUid, "friends", me.uid)).catch(() => {});
    addDoc(collection(db, "users", senderUid, "notifications"), {
      type: "friend_request_declined",
      content: `رفض ${me.displayName || "شخص"} طلب صداقتك.`,
      senderId: me.uid,
      senderName: me.displayName || "",
      senderPhoto: me.photoURL || "",
      read: false,
      timestamp: serverTimestamp(),
    }).catch(() => {});
  }
}

export async function cancelSentFriendRequest(meUid: string, targetUid: string): Promise<void> {
  await deleteDoc(doc(db, "users", meUid, "friends", targetUid));
  // Best-effort: remove the request notification from their inbox.
  try {
    const snap = await getDocs(
      query(
        collection(db, "users", targetUid, "notifications"),
        where("senderId", "==", meUid),
        where("type", "==", "friend_request"),
        limit(5),
      ),
    );
    for (const d of snap.docs) {
      await deleteDoc(doc(db, "users", targetUid, "notifications", d.id)).catch(() => {});
    }
  } catch {}
}

export async function unfriendUsers(aUid: string, bUid: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, "users", aUid, "friends", bUid));
  batch.delete(doc(db, "users", bUid, "friends", aUid));
  batch.update(doc(db, "users", aUid), { friendsCount: increment(-1) });
  batch.update(doc(db, "users", bUid), { friendsCount: increment(-1) });
  await batch.commit();
}

async function friendDocStatus(uid: string, friendUid: string): Promise<string | null> {
  try {
    const snap = await getDoc(doc(db, "users", uid, "friends", friendUid));
    if (!snap.exists()) return null;
    return (snap.data() as { status?: string })?.status || null;
  } catch {
    return null;
  }
}

/**
 * Block a user: sever any friendship/pending both ways (with correct
 * friendsCount decrements) and persist the updated blocked list.
 * Returns the new blocked list so callers can update local state.
 */
export async function blockUser(
  me: FriendActor,
  targetUid: string,
  currentBlocked: string[],
): Promise<string[]> {
  const [mineBefore, theirsBefore] = await Promise.all([
    friendDocStatus(me.uid, targetUid),
    friendDocStatus(targetUid, me.uid),
  ]);
  const wasAccepted = mineBefore === "accepted" || theirsBefore === "accepted";

  const batch = writeBatch(db);
  batch.delete(doc(db, "users", me.uid, "friends", targetUid));
  batch.delete(doc(db, "users", targetUid, "friends", me.uid));
  if (wasAccepted) {
    batch.update(doc(db, "users", me.uid), { friendsCount: increment(-1) });
    batch.update(doc(db, "users", targetUid), { friendsCount: increment(-1) });
  }
  await batch.commit();

  // Best-effort: clear pending request notifications in both inboxes.
  for (const [ownerUid, senderUid] of [
    [me.uid, targetUid],
    [targetUid, me.uid],
  ] as const) {
    try {
      const snap = await getDocs(
        query(
          collection(db, "users", ownerUid, "notifications"),
          where("senderId", "==", senderUid),
          where("type", "==", "friend_request"),
          limit(5),
        ),
      );
      for (const d of snap.docs) {
        await deleteDoc(doc(db, "users", ownerUid, "notifications", d.id)).catch(() => {});
      }
    } catch {}
  }

  const nextBlocked = addToBlockedList(currentBlocked, targetUid);
  persistBlockedList(me.uid, nextBlocked);
  return nextBlocked;
}

export function unblockUser(meUid: string, targetUid: string, currentBlocked: string[]): string[] {
  const nextBlocked = removeFromBlockedList(currentBlocked, targetUid);
  persistBlockedList(meUid, nextBlocked);
  return nextBlocked;
}
