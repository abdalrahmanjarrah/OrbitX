import { useEffect, useRef } from "react";
import type { MutableRefObject, Dispatch, SetStateAction } from "react";
import { arrayUnion, arrayRemove, deleteField, doc, serverTimestamp } from "firebase/firestore";
import { auth, db, getDoc, setDoc, deleteDoc } from "../firebase";
import { Room, UserData } from "../shared";
import { setUserActivity } from "./userStatus";
import { callRpc } from "../supabaseAdapter";
import {
  roomDoc,
  messagesCollection,
  setParticipantPresence,
  participantPresenceDoc,
  getParticipantPresenceDocs,
} from "./stationRepo";
import { resolveStartTimeMs, shouldResetAbandonedRound } from "./sessionCore";
import { apiUrl } from "./apiBase";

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
// Hidden tabs throttle timers (often to 1/min) and can freeze entirely, so a
// short window would kick members whose tab is still open. 5 min tolerates
// throttling; a real close is still removed instantly by the unload beacon.
const PRESENCE_STALE_MS = 300000;    // no heartbeat for 5 min → user is a ghost (closed the site)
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
  const heartbeatRef = useRef<NodeJS.Timeout | null>(null);
  const joinJoinedAtRef = useRef<number | null>(null);
  const lastSweepAtRef = useRef(0);
  // Station the auto-join already claimed a slot in (per-station, not boolean:
  // switching stations in the same mount must re-join the new room).
  const autoJoinStationRef = useRef<string | null>(null);
  // True only after a snapshot actually lists us as a participant. The sync
  // bail-out below ignores snapshots until then, so the optimistic window
  // between setIsJoined(true) and the write landing can't self-eject us.
  const joinedConfirmedRef = useRef(false);
  // Station whose unload beacon already fired (pagehide fires once per page
  // lifecycle; reset on a bfcache restore so the next real unload can fire).
  const beaconFiredForRef = useRef<string | null>(null);

  // Claim a seat transactionally: presence doc FIRST (so ghost sweepers see a
  // joinedAt before the union lands), then abort if the room filled up between
  // the view's capacity check and now. The adapter transaction is a sequential
  // get/set, so this narrows the race as far as the layer allows — the get is
  // a fresh re-read inside the claim, never the stale local snapshot.
  const claimSlotAndJoin = async (sid: string): Promise<boolean> => {
    const uid = shared.userRef.current.uid;
    const now = Date.now() + shared.clockOffsetRef.current;
    joinJoinedAtRef.current = now;
    try {
      await setParticipantPresence(sid, uid, {
        joinedAt: now,
        lastSeenAt: now,
        userName: shared.userRef.current.displayName || uid,
      });
    } catch {
      // Presence write is best-effort here; the heartbeat rewrites it every
      // 20s and the sweep grace covers the gap. The slot claim still proceeds.
    }
    let claimed = false;
    try {
      // Server-side seat claim: the RPC locks the room row, enforces real
      // capacity and privacy (join code), and clears emptyAt atomically.
      // The old runTransaction was a cached get + sequential update that
      // reported success even when the server rejected the join.
      const rpc = await callRpc("join_room", { p_room_id: sid });
      const result: any = rpc?.data || {};
      claimed = !!(rpc?.success && result.success);
    } catch {
      claimed = false;
    }
    if (!claimed) {
      deleteDoc(participantPresenceDoc(sid, uid)).catch(() => {});
    }
    return claimed;
  };
  // Latest claim function for listeners registered once (pageshow rejoin).
  const claimSlotAndJoinRef = useRef(claimSlotAndJoin);
  claimSlotAndJoinRef.current = claimSlotAndJoin;

  // Window unload listener to clear participant entry immediately using a keepalive beacon to the backend.
  // pagehide ONLY (beforeunload also fires for the same unload → double beacon
  // removed live membership twice) and only ONCE per station per page life.
  // A bfcache freeze also fires pagehide, so a persisted pageshow re-claims
  // the seat the beacon just gave up.
  useEffect(() => {
    const handlePageHide = () => {
      if (beaconFiredForRef.current === stationId) return;
      beaconFiredForRef.current = stationId;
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
          fetch(apiUrl("/api/leave-room"), {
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
            navigator.sendBeacon(apiUrl("/api/leave-room"), blob);
          } catch (e2) {}
        }
      }
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      // Restored from bfcache: we were beaconed out on freeze — re-claim the
      // seat now, and ignore the sync bail-out until a snapshot lists us again.
      if (!event.persisted) return;
      beaconFiredForRef.current = null;
      if (!shared.isJoinedRef.current || isSpectator) return;
      joinedConfirmedRef.current = false;
      void claimSlotAndJoinRef.current(stationId).then((claimed) => {
        if (claimed) {
          autoJoinStationRef.current = stationId;
          // NOT confirmed yet: only a snapshot listing us confirms (below).
          // Confirming here races the stale local room snapshot and the
          // sync bail-out below self-ejects the fresh joiner.
          shared.setIsJoined(true);
        } else {
          shared.performSafeExit({ serverSyncOnly: true });
        }
      });
    };
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [stationId, isSpectator]);

  // Auto-join on mounting. The seat is claimed BEFORE any joined state flips:
  // setIsJoined(true) only after the transactional union has landed — a room
  // that filled up in between (or vanished) exits instead of overselling.
  useEffect(() => {
    if (isSpectator) return;
    if (autoJoinStationRef.current === stationId) return;
    autoJoinStationRef.current = stationId;
    joinedConfirmedRef.current = false;
    let cancelled = false;
    const capturedStationId = stationId;
    const autoJoin = async () => {
      const claimed = await claimSlotAndJoinRef.current(capturedStationId);
      if (cancelled || capturedStationId !== stationId) return;
      if (!claimed) {
        shared.performSafeExit({ serverSyncOnly: true });
        return;
      }
      autoJoinStationRef.current = capturedStationId;
      // joinedConfirmedRef stays false until a room snapshot actually
      // lists us (sync effect below): confirming on RPC success races
      // the stale local snapshot and self-ejects non-creator joiners.
      shared.setHasJoinedStation(true);
      shared.setIsJoined(true);
      try {
        await setUserActivity(shared.userRef.current.uid, `في مدار محطة: ${shared.roomSnapshotRef.current?.name || "خاصة"}`);
      } catch (e) {}
    };
    void autoJoin();
    return () => {
      cancelled = true;
    };
  }, [stationId, isSpectator]);

  // Real-time presence synchronization across tabs and kick actions.
  // Ignored until a snapshot has actually listed us (joinedConfirmedRef): our
  // own join write may not be reflected in this snapshot yet, and bailing out
  // here is what used to self-eject fresh joiners.
  useEffect(() => {
    if (room && isJoined && !isSpectator && !shared.isExitingRef.current) {
      const isStillParticipant = (room.participants || []).includes(user.uid);
      if (isStillParticipant) {
        joinedConfirmedRef.current = true;
        return;
      }
      if (!joinedConfirmedRef.current) return;
      console.log("[Presence Sync] User was removed from participants on another client. Exiting locally.");
      shared.performSafeExit({ serverSyncOnly: true });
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
      // Server-authoritative cleanup: idle-leader removal (30m) and
      // empty-room deletion (5m) run on Postgres, never in a frozen tab.
      void callRpc("cleanup_station", { p_room_id: stationId }).catch(() => {});
    };
    beat();
    heartbeatRef.current = setInterval(beat, PRESENCE_HEARTBEAT_MS);
    // Returning to the tab beats immediately: a throttled/frozen hidden tab
    // must not look like a ghost right when the user comes back.
    const beatOnVisible = () => {
      if (document.visibilityState === "visible") beat();
    };
    document.addEventListener("visibilitychange", beatOnVisible);
    return () => {
      document.removeEventListener("visibilitychange", beatOnVisible);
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

          // Last room write (any update bumps it): a participant with NO
          // presence doc at all gets a grace window from this, so a brand-new
          // member whose union landed but whose first heartbeat hasn't can
          // never be ghost-removed in that gap.
          const lastRoomActivity =
            resolveStartTimeMs(curRoom.updatedAt ?? curRoom.createdAt) || 0;

          // Ghost = no fresh heartbeat AND not a brand-new member. Grace rule:
          // someone who joined within the last STALE window is never removed,
          // even if their first heartbeat hasn't landed yet. With no presence
          // doc at all, the room's own last write is the grace clock.
          const ghostUids = participants.filter((p) => {
            if (p === user.uid) return false;
            const presenceT = presence.get(p);
            const joinedT = joinedAt.get(p);
            if (joinedT !== undefined && now - joinedT <= PRESENCE_STALE_MS) return false;
            if (presenceT === undefined) {
              if (joinedT === undefined) {
                return now - lastRoomActivity > PRESENCE_STALE_MS;
              }
              return now - joinedT > PRESENCE_STALE_MS;
            }
            return now - presenceT > PRESENCE_STALE_MS;
          });

          const currentHost = curRoom.hostId || curRoom.creatorId;
          const updates: any = {};
          let handoverMade = false;
          let kickedIdleHost: string | null = null;

          // Decide who should run the sweep's writes: the live host, or — when
          // no host is reachable — any active participant (self-healing).
          if (currentHost) {
            const hostIsGhost = ghostUids.includes(currentHost);
            const hostDropped = !participants.includes(currentHost);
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
            }
          }

          // A timer left running by an abandoned host: any handover resets it
          // to idle so the station is usable again — not only when THIS client
          // happens to be the next host.
          if (handoverMade && shouldResetAbandonedRound(curRoom, now)) {
            updates.timerStatus = "idle";
            updates.startTime = deleteField();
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
            // Stamp emptyAt (never deleteField): the room-listing expiry keys
            // off it, so an emptied room must carry the moment it emptied.
            updates.emptyAt = serverTimestamp();
            updates.timerStatus = "idle";
          }

          // Deterministic system-message id: every sweeper racing to announce
          // the SAME removal/handover writes the same doc, so duplicates
          // overwrite one message instead of stacking copies in the chat.
          const postSweepMessage = (kind: string, parts: string[], text: string) => {
            const seed = `${stationId}|${kind}|${[...parts].sort().join(",")}`;
            let hash = 5381;
            for (let i = 0; i < seed.length; i++) {
              hash = ((hash << 5) + hash + seed.charCodeAt(i)) >>> 0;
            }
            const msgRef = doc(messagesCollection(stationId), `sys_${kind}_${hash.toString(36)}`);
            return setDoc(msgRef, {
              text,
              userId: "system",
              userName: "نظام التنبيه",
              userPhoto: "",
              timestamp: serverTimestamp(),
              type: "text",
            });
          };

          // Ghost removal + handover run server-side: members cannot
          // delete each other under RLS, and the RPC re-verifies staleness.
          const rpcHost = (updates.hostId as string) || null;
          const rpcResetTimer = updates.timerStatus === "idle";
          return callRpc("sweep_room", {
            p_room_id: stationId,
            p_remove: removeUids,
            p_host: rpcHost,
            p_reset_timer: rpcResetTimer,
          }).then(async (rpcRes: any) => {
            if (!rpcRes?.success || !(rpcRes.data as any)?.success) return undefined;
            // Removed users' presence docs die with their membership.
            if (removeUids.length > 0) {
              await Promise.allSettled(
                removeUids.map((u) => deleteDoc(participantPresenceDoc(stationId, u))),
              );
            }
            // Only announce what verifiably happened: re-read the room and
            // confirm our removals/handover actually landed before posting.
            let removalConfirmed = removeUids.length === 0;
            let handoverConfirmed = !handoverMade;
            try {
              const afterSnap = await getDoc(roomRef);
              if (afterSnap.exists()) {
                const after = afterSnap.data() as Room;
                const afterParticipants = after.participants || [];
                removalConfirmed = removeUids.every((u) => !afterParticipants.includes(u));
                handoverConfirmed = !handoverMade || (after.hostId || after.creatorId) === updates.hostId;
              }
            } catch {
              return undefined;
            }
            if (!removalConfirmed || !handoverConfirmed) return undefined;
            if (kickedIdleHost && remaining.length > 0 && updates.hostId) {
              const kickedName = nameById.get(kickedIdleHost) || "أحد القادة";
              const nextName = nameById.get(updates.hostId as string) || "عضو";
              return postSweepMessage(
                "idle_kick",
                [kickedIdleHost, updates.hostId as string],
                `⏱️ القائد (${kickedName}) بقي في المحطة بدون تشغيل الجولة لمدة نصف ساعة — تم طرده، والقيادة الآن لـ (${nextName}).`,
              );
            }
            if (ghostUids.length > 0 && remaining.length > 0) {
              return postSweepMessage(
                "ghost",
                ghostUids,
                `👻 غادر ${ghostUids.length} المحطة تلقائياً (أغلقوا الموقع أو انقطعوا لا إرادياً).`,
              );
            }
            if (handoverMade && updates.hostId) {
              return postSweepMessage(
                "handover",
                [currentHost || "", updates.hostId as string],
                `🛰️ تم نقل قيادة المحطة إلى عضو نشط آخر تلقائياً.`,
              );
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