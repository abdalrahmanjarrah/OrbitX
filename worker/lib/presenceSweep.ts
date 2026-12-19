// Server-side ghost sweep: removes room participants whose presence
// heartbeat went stale (closed tab/browser, lost network, crash) without
// waiting for another joined client to run the client-side sweep.
import { callRpc, deleteDocument, supabaseFetch, type WorkerEnv } from "./supabase";

const STALE_MS = 300_000; // 5 min: hidden tabs throttle timers, so don't kick open tabs

export interface SweepRoomRow {
  id: string;
  participants: string[] | null;
  updated_at: string | null;
}

export interface PresenceData {
  lastSeenAt?: number | string;
  joinedAt?: number | string;
}

const toMs = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n;
  const parsed = Date.parse(String(v));
  return Number.isNaN(parsed) ? null : parsed;
};

// Pure decision: a participant is a ghost when their last heartbeat (or join
// stamp) is older than the stale window. Members with no presence doc at all
// get a grace window from the room's own last write, so a brand-new joiner
// whose first heartbeat hasn't landed is never removed.
export const staleParticipants = (
  room: { participants: string[]; updatedAt: number },
  presence: Map<string, PresenceData>,
  now: number,
): string[] =>
  room.participants.filter((uid) => {
    const p = presence.get(uid);
    const seen = toMs(p?.lastSeenAt) ?? toMs(p?.joinedAt);
    if (seen === null) return now - room.updatedAt > STALE_MS;
    return now - seen > STALE_MS;
  });

export async function sweepStalePresence(
  env: WorkerEnv,
  dryRun = false,
): Promise<{ rooms: number; stale: Array<{ roomId: string; uid: string }> }> {
  const now = Date.now();
  const roomsRes = await supabaseFetch(env, "rooms?select=id,participants,updated_at");
  const rooms = (await roomsRes.json()) as SweepRoomRow[];

  const presenceRes = await supabaseFetch(
    env,
    "documents?select=path,data&path=like." + encodeURIComponent("rooms/%/participants/%"),
  );
  const presenceRows = (await presenceRes.json()) as Array<{ path: string; data: PresenceData }>;
  const byRoom = new Map<string, Map<string, PresenceData>>();
  for (const row of presenceRows) {
    const [, roomId, , uid] = String(row.path || "").split("/");
    if (!roomId || !uid) continue;
    if (!byRoom.has(roomId)) byRoom.set(roomId, new Map());
    byRoom.get(roomId)!.set(uid, row.data || {});
  }

  const stale: Array<{ roomId: string; uid: string }> = [];
  for (const room of rooms) {
    const participants = Array.isArray(room.participants) ? room.participants : [];
    if (participants.length === 0) continue;
    const ghosts = staleParticipants(
      { participants, updatedAt: toMs(room.updated_at) ?? 0 },
      byRoom.get(room.id) || new Map(),
      now,
    );
    for (const uid of ghosts) stale.push({ roomId: room.id, uid });
  }

  if (dryRun) return { rooms: rooms.length, stale };

  for (const { roomId, uid } of stale) {
    try {
      // leave_room accepts p_uid only for the service role; it also hands the
      // host role over and stamps emptyAt.
      await callRpc(env, "leave_room", { p_room_id: roomId, p_uid: uid });
      await deleteDocument(env, `rooms/${roomId}/participants/${uid}`);
    } catch (error) {
      console.warn("[presence-sweep] failed", roomId, uid, String(error).slice(0, 200));
    }
  }
  return { rooms: rooms.length, stale };
}
