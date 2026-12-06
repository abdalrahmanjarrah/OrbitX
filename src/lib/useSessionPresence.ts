import { useEffect, useRef } from "react";
import type { MutableRefObject, Dispatch, SetStateAction } from "react";
import { arrayUnion, arrayRemove, deleteField, serverTimestamp } from "firebase/firestore";
import { auth, updateDoc, getDoc, setDoc, deleteDoc } from "../firebase";
import { Room, UserData } from "../shared";
import { setUserActivity } from "./userStatus";
import {
  roomDoc,
  addRoomMessage,
  setParticipantPresence,
  participantPresenceDoc,
  getParticipantPresenceDocs,
} from "./stationRepo";
import { resolveStartTimeMs, isTimerRunning, isFocusRound } from "./sessionCore";

// Shared context owned by the engine orchestrator but read/written by the
// presence subsystem (same objects, same identity — behavior is preserved).
export interface SessionPresenceShared {
  userRef: MutableRefObject<UserData>;
  roomSnapshotRef: MutableRefObject<Room | null>;
  isJoinedRef: MutableRefObject<boolean>;
  isExitingRef: MutableRefObject<boolean>;
  authTokenRef: MutableRefObject<string>;
  clockOffsetRef: MutableRefObject<number>;
  activeHookInstances: Map<string, string>;
  setIsJoined: Dispatch<SetStateAction<boolean>>;
  setHasJoinedStation: Dispatch<SetStateAction<boolean>>;
  performSafeExit: (options?: {
    isPenalty?: boolean;
    penaltyReason?: string;
    penaltyAmount?: number;
    customExitMessage?: string;
    skipFirebaseUpdate?: boolean;
    serverSyncOnly?: boolean;
  }) => Promise<void>;
}

const PRESENCE_HEARTBEAT_MS = 20000; // write my own "I'm alive" marker every 20s while joined
const PRESENCE_STALE_MS = 120000;    // no heartbeat for 2 min → user is a ghost (closed the site)
const SWEEP_INTERVAL_MS = 30000;     // how often a joined client re-checks the point room
const IDLE_HOST_KICK_MS = 30 * 60 * 1000; // leader idle (round not running) for 30 min → kicked out of the round

// Presence subsystem: keep the station "alive" data honest across tabs and
// clients — idempotent heartbeat, ghost cleanup, host handover, auto-join on
// mount, the unload beacon, and local bail-out when removed on another client.
export function useSessionPresence(
  stationId: string,
  user: UserData,
  room: Room | null,
  isSpectator: boolean,
  isJoined: boolean,
  shared: SessionPresenceShared
) {
  const roomRef = roomDoc(stationId);
  const autoJoinAttempted = useRef(false);
  const heartbeatRef = useRef<NodeJS.Timeout | null>(null);
  const joinJoinedAtRef = useRef<number | null>(null);
  const lastSweepAtRef = useRef(0);

  // Window unload listener to clear participant entry immediately using a keepalive beacon to the backend
  useEffect(() => {
    const handleUnload = () => {
      shared.activeHookInstances.delete(shared.userRef.current.uid);
      // Synchronously trigger exit cleanup if user was joined
      if (shared.isJoinedRef.current && !isSpectator) {
        const payload = JSON.stringify({
          userId: shared.userRef.current.uid,
          roomId: stationId,
          userName: shared.userRef.current.displayName || shared.userRef.current.uid,
          token: shared.authTokenRef.current || undefined
        });

        // Use keepalive fetch which is fully supported by modern browsers for unload telemetry
        try {
          fetch("/api/leave-room", {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: payload,
            keepalive: true
          });
        } catch (e) {
          try {
            const blob = new Blob([payload], { type: "application/json" });
            navigator.sendBeacon("/api/leave-room", blob);
          } catch (e2) {}
        }
      }
    };
    window.addEventListener("beforeunload", handleUnload);
    window.addEventListener("pagehide", handleUnload);
    return () => {
      window.removeEventListener("beforeunload", handleUnload);
      window.removeEventListener("pagehide", handleUnload);
    };
  }, [stationId, isSpectator]);

  // Auto-join on mounting
  useEffect(() => {
    const autoJoin = async () => {
      if (isSpectator) return;
      if (!autoJoinAttempted.current) {
        autoJoinAttempted.current = true;
        shared.setHasJoinedStation(true);
        shared.setIsJoined(true);
        try {
await updateDoc(roomRef, {
          participants: arrayUnion(shared.userRef.current.uid),
          emptyAt: null,
        });
        setParticipantPresence(stationId, shared.userRef.current.uid, {
          joinedAt: Date.now() + shared.clockOffsetRef.current,
        }).catch(() => {});
        await setUserActivity(shared.userRef.current.uid, `في مدار محطة: ${shared.roomSnapshotRef.current?.name || "خاصة"}`);
        } catch (e) {}
      }
    };
    autoJoin();
  }, [stationId, isSpectator]);

  // Real-time presence synchronization across tabs and kick actions
  useEffect(() => {
    if (room && isJoined && !isSpectator && !shared.isExitingRef.current) {
      const isStillParticipant = (room.participants || []).includes(user.uid);
      if (!isStillParticipant) {
        console.log("[Presence Sync] User was removed from participants on another client. Exiting locally.");
        shared.performSafeExit({ serverSyncOnly: true });
      }
    }
  }, [room?.participants, user.uid, isJoined, isSpectator, shared.performSafeExit]);

  // ---------------------------------------------------------------- Presence
  // 1) Heartbeat: while joined, keep a per-user "I'm alive" doc under
  //    rooms/{stationId}/participants/{uid} so other open clients (and this
  //    hook's own sweep) can tell who actually left the site. Works through
  //    the documents fallback, exactly like messages/typing.
  useEffect(() => {
    if (isSpectator || !isJoined || !auth.currentUser) {
      if (heartbeatRef.current) clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
      return;
    }
    const presenceRef = participantPresenceDoc(stationId, user.uid);
    const beat = () => {
      if (joinJoinedAtRef.current === null) {
        joinJoinedAtRef.current = Date.now() + shared.clockOffsetRef.current;
      }
      setDoc(presenceRef, {
        joinedAt: joinJoinedAtRef.current,
        lastSeenAt: Date.now() + shared.clockOffsetRef.current,
        userName: (user.displayName || user.uid),
      }).catch(() => {});
    };
    beat();
    heartbeatRef.current = setInterval(beat, PRESENCE_HEARTBEAT_MS);
    return () => {
      if (heartbeatRef.current) {
        clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }
      deleteDoc(presenceRef).catch(() => {});
    };
  }, [isJoined, isSpectator, stationId, user.uid]);

  // 2) Ghost sweep + host handover, run while joined (not spectator):
  //    - Removes participants whose heartbeat went stale (closed the site).
  //    - Hands the host role over when the host is a ghost, OR when the host
  //      kept the station idle (timer not running) for IDLE_HOST_KICK_MS.
  //    - Resets a timer that was left running by an abandoned host (ancient
  //      startTime) back to idle when this client is taking over the host role.
  //    Writes are idempotent (arrayRemove / deterministic next-host sort), so
  //    multiple clients sweeping at the same time can't corrupt the room.
  useEffect(() => {
    if (isSpectator || !isJoined || !auth.currentUser) return;
    const sweep = () => {
      const now = Date.now() + shared.clockOffsetRef.current;
      if (now - lastSweepAtRef.current < SWEEP_INTERVAL_MS) return;
      lastSweepAtRef.current = now;

      // Authoritative fresh room read — kick/handover decisions must never rely
      // on a stale local snapshot. (That is what made a host who JUST started
      // the round get falsely read as "idle" and kicked out of his own station.)
      getDoc(roomRef)
        .then((roomSnap) => {
          if (!roomSnap.exists()) return undefined;
          const curRoom = roomSnap.data() as Room;
          const participants = curRoom.participants || [];
          if (participants.length === 0) return undefined;

          return getParticipantPresenceDocs(stationId).then(
            (snap) => {
          const presence = new Map<string, number>();
          const joinedAt = new Map<string, number>();
          const nameById = new Map<string, string>();
          snap.docs.forEach((d: any) => {
            const data = d.data() || {};
            const t = resolveStartTimeMs(data.lastSeenAt ?? 0);
            if (t && t > 0) presence.set(d.id, t);
            const j = resolveStartTimeMs(data.joinedAt ?? 0);
            if (j && j > 0) joinedAt.set(d.id, j);
            if (data.userName) nameById.set(d.id, String(data.userName));
          });

          // Ghost = no fresh heartbeat AND not a brand-new member. Grace rule:
          // someone who joined within the last STALE window is never removed,
          // even if their first heartbeat hasn't landed yet.
          const ghostUids = participants.filter((p) => {
            if (p === user.uid) return false;
            const presenceT = presence.get(p);
            const joinedT = joinedAt.get(p);
            if (joinedT !== undefined && now - joinedT <= PRESENCE_STALE_MS) return false;
            if (presenceT === undefined) return joinedT === undefined;
            return now - presenceT > PRESENCE_STALE_MS;
          });

          const currentHost = curRoom.hostId || curRoom.creatorId;
          const updates: any = {};
          let handoverMade = false;
          let myTakeover = false;
          let kickedIdleHost: string | null = null;

          // Decide who should run the sweep's writes: the live host, or — when
          // no host is reachable — any active participant (self-healing).
          if (currentHost) {
            const hostIsGhost = ghostUids.includes(currentHost);
            const hostDropped = !participants.includes(currentHost);
            const lastRoomActivity =
              resolveStartTimeMs(curRoom.updatedAt ?? curRoom.createdAt) || 0;
            const idleSince =
              curRoom.timerStatus === "idle" ? now - lastRoomActivity : 0;
            const hostIsLazyIdle =
              curRoom.timerStatus === "idle" &&
              !hostIsGhost &&
              idleSince > IDLE_HOST_KICK_MS;

            // Active members eligible for leadership, ordered by join time
            // ("مي دخل بعده" takes over when the leader is removed).
            const activeCandidates = participants
              .filter((p) => p !== currentHost && !ghostUids.includes(p))
              .sort(
                (a, b) =>
                  (joinedAt.get(a) || 0) - (joinedAt.get(b) || 0)
              );
            const leaderJoinedAt = joinedAt.get(currentHost) || 0;
            const takeoverCandidate =
              activeCandidates.find(
                (p) => (joinedAt.get(p) || 0) > leaderJoinedAt
              ) || activeCandidates[0] || null;

            const shouldHandover = hostIsGhost || hostDropped || hostIsLazyIdle;
            const nextHost =
              takeoverCandidate ||
              (participants.length === 1 ? participants[0] : null);

            // Requirement: a PRESENT leader who left the round off for 30 min
            // is kicked out of the round entirely; the next person who joined
            // after him takes over.
            if (hostIsLazyIdle && activeCandidates.length > 0 && nextHost !== currentHost) {
              kickedIdleHost = currentHost;
            }

            if (shouldHandover && nextHost && nextHost !== currentHost) {
              updates.hostId = nextHost;
              handoverMade = true;
              myTakeover = nextHost === user.uid;
            }
          }

          // A timer left running by an abandoned host: whoever takes the host
          // role resets it to idle so the station is usable again, and doesn't
          // inherit doomed focus/break cycles from an ancient startTime.
          if (myTakeover && isTimerRunning(curRoom.timerStatus) && curRoom.startTime) {
            const start = resolveStartTimeMs(curRoom.startTime);
            if (start !== null) {
              const durMs =
                (isFocusRound(curRoom.timerStatus) ? curRoom.timerDuration : curRoom.breakDuration) *
                60 *
                1000;
              if (now - start > durMs * 3 + 5 * 60 * 1000) {
                updates.timerStatus = "idle";
                updates.startTime = deleteField();
              }
            }
          }

          const removeUids = [...ghostUids];
          if (kickedIdleHost) removeUids.push(kickedIdleHost);
          if (removeUids.length > 0) {
            updates.participants = arrayRemove(...removeUids);
          }

          if (Object.keys(updates).length === 0) return;

          const remaining = participants.filter((p) => !removeUids.includes(p));
          if (remaining.length > 0) {
            updates.emptyAt = null;
          } else {
            updates.emptyAt = deleteField();
            updates.timerStatus = "idle";
          }

          return updateDoc(roomRef, updates).then(() => {
            if (kickedIdleHost && remaining.length > 0 && updates.hostId) {
              const kickedName = nameById.get(kickedIdleHost) || "أحد القادة";
              const nextName = nameById.get(updates.hostId as string) || "عضو";
              return addRoomMessage(stationId, {
                text: `⏱️ القائد (${kickedName}) بقي في المحطة بدون تشغيل الجولة لمدة نصف ساعة — تم طرده، والقيادة الآن لـ (${nextName}).`,
                userId: "system",
                userName: "نظام التنبيه",
                userPhoto: "",
                timestamp: serverTimestamp(),
                type: "text",
              });
            }
            if (ghostUids.length > 0 && remaining.length > 0) {
              return addRoomMessage(stationId, {
                text: `👻 غادر ${ghostUids.length} المحطة تلقائياً (أغلقوا الموقع أو انقطعوا لا إرادياً).`,
                userId: "system",
                userName: "نظام التنبيه",
                userPhoto: "",
                timestamp: serverTimestamp(),
                type: "text",
              });
            }
            if (handoverMade) {
              return addRoomMessage(stationId, {
                text: `🛰️ تم نقل قيادة المحطة إلى عضو نشط آخر تلقائياً.`,
                userId: "system",
                userName: "نظام التنبيه",
                userPhoto: "",
                timestamp: serverTimestamp(),
                type: "text",
              });
            }
            return undefined;
          });
          });
        })
        .catch(() => {});
    };
    sweep();
    const sweepInterval = setInterval(sweep, SWEEP_INTERVAL_MS);
    return () => clearInterval(sweepInterval);
  }, [isJoined, isSpectator, stationId, user.uid]);
}