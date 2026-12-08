// stationRepo.ts — طبقة التخزين الموحّدة للمحطات (النقطة الوحيدة لقاعدة البيانات)
//
// قبل هذه الطبقة، كود المحطات كان يخاطب المستودع مباشرة بأكثر من 30 موضعاً:
// doc(db,"rooms",...), collection(db,"rooms",...), addDoc, getDocs, deleteDoc...
// منتشرة بين sessionEngine, HomeView, StationCard, Dashboard. أي كيان يخزن
// بمسار واحد وكل المنطق المتعلق بالمحطات لازم يعدّي من هنا — فإذا اتغير جدول
// التخزين (Firestore ↔ Supabase ↔ جدول علائقي) يتغير هنا فقط.
//
// الضمانات: لا نغير أي سلوك. كل دالة تنفذ نفس العمليات التي كانت منتشرة،
// بنفس الوسائط، بنفس الخطوات.

import { db } from "../firebase";
import { callRpc } from "../supabaseAdapter";
import {
  doc,
  collection,
  query,
  where,
  orderBy,
  limit,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
  deleteField,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  addDoc,
  setDoc,
} from "firebase/firestore";
import type { Room } from "../shared";

// ── مسارات المستودع (Document/Collection references) ─────────────

export const roomDoc = (stationId: string) => doc(db, "rooms", stationId);
export const roomCollection = () => collection(db, "rooms");
export const messagesCollection = (stationId: string) =>
  collection(db, "rooms", stationId, "messages");
export const participantsCollection = (stationId: string) =>
  collection(db, "rooms", stationId, "participants");
export const typingCollection = (stationId: string) =>
  collection(db, "rooms", stationId, "typing");
export const participantPresenceDoc = (stationId: string, uid: string) =>
  doc(db, "rooms", stationId, "participants", uid);

// ── عمليات على المحطة نفسها ───────────────────────────────────────

export async function getRoom(stationId: string): Promise<(Room & { id: string }) | null> {
  const snap = await getDoc(roomDoc(stationId));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as Room & { id: string }) : null;
}

export async function updateRoom(stationId: string, updates: any): Promise<void> {
  await updateDoc(roomDoc(stationId), updates);
}

export async function deleteRoom(stationId: string): Promise<void> {
  await deleteDoc(roomDoc(stationId));
}

export async function createRoom(data: any): Promise<string> {
  const ref = await addDoc(roomCollection(), data);
  return ref.id;
}

export async function joinRoomParticipants(roomId: string, uid: string): Promise<void> {
  await updateRoom(roomId, { participants: arrayUnion(uid), emptyAt: null });
}

// ── الرسائل والدردشة ──────────────────────────────────────────────

export function latestMessagesQuery(stationId: string) {
  return query(messagesCollection(stationId), orderBy("timestamp", "desc"), limit(50));
}

export async function addRoomMessage(
  stationId: string,
  data: Record<string, any>,
): Promise<string> {
  const ref = await addDoc(messagesCollection(stationId), data);
  return ref.id;
}

export async function addSystemMessage(
  stationId: string,
  text: string,
  extra: Record<string, any> = {},
): Promise<string> {
  return addRoomMessage(stationId, {
    text,
    userId: "system",
    userName: "نظام التنبيه",
    userPhoto: "",
    timestamp: serverTimestamp(),
    type: "text",
    ...extra,
  });
}

export async function deleteRoomMessage(stationId: string, messageId: string): Promise<void> {
  await deleteDoc(doc(messagesCollection(stationId), messageId));
}

// ── مؤشر "يكتب الآن" (typing indicator) ───────────────────────────

export async function setTypingIndicator(
  stationId: string,
  uid: string,
  data: { name: string; time: number },
): Promise<void> {
  await setDoc(doc(typingCollection(stationId), uid), data);
}

export async function deleteTypingIndicator(stationId: string, uid: string): Promise<void> {
  await deleteDoc(doc(typingCollection(stationId), uid));
}

// ── الحضور (Presence) ─────────────────────────────────────────────

export async function setParticipantPresence(
  stationId: string,
  uid: string,
  data: Record<string, any>,
): Promise<void> {
  await setDoc(participantPresenceDoc(stationId, uid), data);
}

export async function deleteParticipantPresence(stationId: string, uid: string): Promise<void> {
  await deleteDoc(participantPresenceDoc(stationId, uid));
}

export async function getParticipantPresenceDocs(stationId: string): Promise<any> {
  return getDocs(participantsCollection(stationId));
}

// ── جلب المحطات الظاهرة لمستخدم (المنطق الذي كان في HomeView) ─────

// تفسير حقل emptyAt بكل صيغه (رقم ms، كائن toMillis، {seconds}، ISO نصي).
export function roomEmptyAtMs(emptyAt: any): number {
  if (typeof emptyAt === "number") return emptyAt;
  if (emptyAt?.toMillis) return emptyAt.toMillis();
  if (emptyAt?.seconds) return emptyAt.seconds * 1000;
  const parsed = Date.parse(String(emptyAt));
  return isNaN(parsed) ? 0 : parsed;
}

// يعيد قائمة المحطات التي يَراها المستخدم (يُخفي التحديات، الخاص غير
// المسموح به، والمحطات الفارغة منذ أكثر من 5 دقائق — ويحذف هذه الأخيرة).
export function visibleStationsFromDocs(
  docs: ReadonlyArray<{ id: string; exists: () => boolean; data: () => any; ref: any }>,
  uid: string,
  attemptedDeletes?: Set<string>,
): Array<Room & { id: string }> {
  const fetched: Array<Room & { id: string }> = [];
  const now = Date.now();

  docs.forEach((docSnap) => {
    if (!docSnap.exists()) return;
    const data = docSnap.data() as Room & { isChallenge?: boolean };

    // المحطات أقلّية: التحديات لا تظهر في قائمة المحطات
    if (data?.isChallenge) return;

    // الخاص غير المسموح يختفي (المالك يرى محطته حتى لو فارغة)
    if (
      data?.isPrivate &&
      data.creatorId !== uid &&
      !data.participants?.includes(uid)
    ) {
      return;
    }

    // محطة فارغة منذ أكثر من 5 دقائق تُحذف تلقائياً
    if (data?.participants?.length === 0 && data.emptyAt) {
      if (now - roomEmptyAtMs(data.emptyAt) > 300000) {
        if (!attemptedDeletes?.has(docSnap.id)) {
          attemptedDeletes?.add(docSnap.id);
          deleteDoc(docSnap.ref).catch(() => {});
        }
        return;
      }
    }

    if (data) fetched.push({ id: docSnap.id, ...data });
  });

  return fetched;
}

export async function listVisibleStations(uid: string): Promise<Array<Room & { id: string }>> {
  const roomsQuery = query(roomCollection(), orderBy("createdAt", "desc"), limit(50));
  const roomsSnap = await getDocs(roomsQuery);
  return visibleStationsFromDocs(roomsSnap.docs as any, uid);
}

export async function findStationByJoinCode(
  code: string,
): Promise<{ id: string } | null> {
  // Preferred path (migration 000026): the definer RPC verifies the code
  // and joins the caller server-side — private-room joincodes are no
  // longer readable by non-members through plain queries.
  const joined = await callRpc("join_room_by_code", { p_code: code });
  if (joined.success) {
    return joined.data?.room_id ? { id: joined.data.room_id } : null;
  }
  const q = query(roomCollection(), where("joinCode", "==", code), limit(1));
  const snap = await getDocs(q);
  if (snap.empty) return null;
  return { id: snap.docs[0].id };
}

// أول محطة نشطة للمستخدم (الاسترجاع التلقائي في لوحة التحكم) — الأحدث إنشاءً
// دائمًا، حتى لا يعيد الاسترجاعُ المستخدمَ إلى محطة قديمة تاركًا محطته الجديدة.
export async function findFirstActiveStationId(uid: string): Promise<string | null> {
  const q = query(
    roomCollection(),
    where("participants", "array-contains", uid),
    orderBy("createdAt", "desc"),
    limit(1),
  );
  const snap = await getDocs(q);
  return snap.empty ? null : snap.docs[0].id;
}

// Remove the user from every station except the one kept. Self-healing for
// stale memberships left behind by skip-firebase exits (presence-sync /
// missing-snapshot exits), which otherwise resurrect old stations forever.
export async function leaveStaleStations(uid: string, keepStationId: string): Promise<void> {
  const q = query(roomCollection(), where("participants", "array-contains", uid));
  const snap = await getDocs(q);
  const stale = snap.docs.filter((d) => d.id !== keepStationId);
  await Promise.allSettled(
    stale.map((d) => updateRoom(d.id, { participants: arrayRemove(uid) })),
  );
}

// أداة توليد رمز انضمام (المخصص، بدون أحرف ملتبسة)
export function generateJoinCode(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

// ── أدوات الحقول (تُستخدم في الانتقالات) ──────────────────────────

export const STATION_TIME = { serverTimestamp, deleteField };