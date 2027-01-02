import { useState, useEffect, useRef, useCallback } from "react";
import {
  doc,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
  deleteField,
  increment,
} from "firebase/firestore";
import { 
  auth, 
  db, 
  handleFirestoreError, 
  OperationType,
  getDoc,
  updateDoc,
} from "../firebase";
import { requestXpGrant } from "./xpSystem";
import { Debugger } from "../firebaseDebug";
import { Room, Challenge, UserData } from "../shared";
import { playSound, playAttentionAlert } from "./sound";
import { getWeekStartISO } from "./utils";
import {
  resolveStartTimeMs,
  generateAfkSchedule,
  computeRemainingSeconds,
  isFocusRound,
  isTimerRunning,
  canControlStationRound,
} from "./sessionCore";
import {
  roomDoc,
  addRoomMessage,
  setParticipantPresence,
} from "./stationRepo";
import { callRpc } from "../supabaseAdapter";
import { useSessionChat } from "./useSessionChat";
import { useSessionChallenge } from "./useSessionChallenge";
import { useSessionExit } from "./useSessionExit";
import { useSessionPresence } from "./useSessionPresence";
import { apiUrl } from "./apiBase";
import { safeOnSnapshot } from "./safeSnapshot";

// Global active hook instance tracking to secure mounts against unmount/remount race conditions (e.g. StrictMode, route transitions)
const activeHookInstances = new Map<string, string>(); // userId -> hookInstanceId

// Global session-level in-memory cache for participant profiles to eliminate redundant getDoc loads
const profileCache: Record<string, UserData> = {};

export function useSessionEngine(
  stationId: string,
  user: UserData,
  isSpectator: boolean,
  onExit: () => void
) {
  const [room, setRoom] = useState<Room | null>(null);
  const [timeLeft, setTimeLeft] = useState(0);
  const [participantsData, setParticipantsData] = useState<UserData[]>([]);
  
  // Dialogs and Modals
  const [showExitDialog, setShowExitDialog] = useState(false);
  const [showStudyLinkModal, setShowStudyLinkModal] = useState(false);

  // States
  const [hasJoinedStation, setHasJoinedStation] = useState(false);
  const [isJoined, setIsJoined] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [sharedNotes, setSharedNotes] = useState("");
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [showAFKCheck, setShowAFKCheck] = useState(false);
  // The XP interval below is created once per focus round; reading the AFK
  // flag through a ref keeps it live instead of a stale closure value.
  const showAFKCheckRef = useRef(showAFKCheck);
  showAFKCheckRef.current = showAFKCheck;
  const [isWatchingClass, setIsWatchingClass] = useState(false);
  const [afkTimeLeft, setAfkTimeLeft] = useState(60);
  const [afkRetryTick, setAfkRetryTick] = useState(0);
  const [showFuelLeak, setShowFuelLeakState] = useState(false);
  const [leakedXP, setLeakedXP] = useState(0);
  const [showAlert, setShowAlert] = useState(false);

  // MUTEX / EXIT LOCK
  const isExitingRef = useRef(false);
  const isJoinedRef = useRef(false);
  const lastDistractionWarningMsgTime = useRef(0);

  // STABILITY & SYNC SYSTEM CORES
  const userRef = useRef(user);
  const authTokenRef = useRef("");
  useEffect(() => {
    userRef.current = user;
    (user as any)?.getIdToken?.()
      .then((t: string) => {
        if (t) authTokenRef.current = t;
      })
      .catch(() => {});
  }, [user]);

  const instanceIdRef = useRef<string>("");
  if (!instanceIdRef.current) {
    instanceIdRef.current = Math.random().toString();
  }

  // Register this hook instance as the active session handler for the current user
  useEffect(() => {
    activeHookInstances.set(user.uid, instanceIdRef.current);
    
    // Cleanup active registration only if we are the current active instance on unmount
    return () => {
      if (activeHookInstances.get(user.uid) === instanceIdRef.current) {
        // Delay clearing slightly so the mounting instance has time to override
        setTimeout(() => {
          if (activeHookInstances.get(user.uid) === instanceIdRef.current) {
            activeHookInstances.delete(user.uid);
          }
        }, 500);
      }
    };
  }, [user.uid]);

  // Clock Offset Alignment system to offset local computer clock drift/skews
  const clockOffsetRef = useRef<number>(0);
  useEffect(() => {
    const fetchServerTime = async () => {
      try {
        const startCall = Date.now();
        const res = await fetch(apiUrl("/api/time"), { method: "HEAD" }).catch(() => fetch(apiUrl("/api/time")));
        if (!res) return;
        const dateHeader = res.headers.get("Date");
        if (dateHeader) {
          const serverTime = new Date(dateHeader).getTime();
          const endCall = Date.now();
          const latency = (endCall - startCall) / 2;
          clockOffsetRef.current = (serverTime + latency) - endCall;
          console.log(`[Clock Synchronizer] Calculated clock skew offset: ${clockOffsetRef.current}ms`);
          Debugger.setClockSkew(clockOffsetRef.current);
        }
      } catch (e) {
        console.warn("[Clock Synchronizer] Failed to synchronize clock skew, defaulting to local time.", e);
        Debugger.logError("clock_sync_offset", e);
      }
    };
    fetchServerTime();
  }, [stationId]);

  // References
  const roomRef = roomDoc(stationId);
  const lastXpGrantTimestampRef = useRef<number | null>(null);
  const unsubRoomRef = useRef<(() => void) | null>(null);
  const missingRoomSnapshotsRef = useRef(0);
  const fuelLeakIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const localLeakedRef = useRef<number>(0);
  const afkScheduleRef = useRef<number[]>([]);
  const afkTriggeredRef = useRef<Set<number>>(new Set());
  const participantsCountRef = useRef(0);
  const isWatchingClassRef = useRef(false);
  const studyLinkRef = useRef<string>(
    typeof window !== "undefined"
      ? (user as any)?.studyLink ||
        window.localStorage.getItem("orbitx_study_link") ||
        ""
      : ""
  );
  const roomStatusRef = useRef<string | null>(null);
  const roomSnapshotRef = useRef<Room | null>(null);
  const isTransitioningRef = useRef(false);
  const lastXpUpdateTimeRef = useRef<number | null>(null);
  
  const afkFailCountRef = useRef<number>(0);
  const focusSessionKeyRef = useRef<string>("");
  // Net XP the station actually credited/drained during the CURRENT focus
  // segment (grants + refunds − fuel leaks). Reset per segment and handed to
  // the completion modal so the round summary shows real numbers.
  const sessionXpAccumRef = useRef(0);
  const xpIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const toggleCallLockRef = useRef<boolean>(false);

  const isDistractedRef = useRef<boolean>(false);

  const setShowFuelLeak = useCallback((val: boolean) => {
    setShowFuelLeakState(val);
    if (!val) {
      isDistractedRef.current = false;
      if (fuelLeakIntervalRef.current) {
        clearInterval(fuelLeakIntervalRef.current);
        fuelLeakIntervalRef.current = null;
      }
    }
  }, []);

  const handleVisibilityChangeVal = useCallback(() => {
    if (isSpectator) return;
    if (!isJoinedRef.current) return;

    const shouldBeDistracted = document.visibilityState === "hidden" || !document.hasFocus();

    if (shouldBeDistracted) {
      if (roomStatusRef.current !== "focus") return;
      if (studyLinkRef.current && studyLinkRef.current.trim() !== "") return;
      if (isWatchingClassRef.current) return;

      // Mutex Guard: Only transition into distracted state ONCE per focus loss cycle
      if (isDistractedRef.current) return;
      isDistractedRef.current = true;

      setShowFuelLeakState(true);
      localLeakedRef.current = 0;
      setLeakedXP(0);

      try { playSound("alert"); } catch (e) {}

      if (participantsCountRef.current > 1) {
        const nowMs = Date.now();
        if (nowMs - lastDistractionWarningMsgTime.current > 180000) { // Limit distraction warnings to once per 3 minutes
          lastDistractionWarningMsgTime.current = nowMs;
          addRoomMessage(stationId, {
            text: `🚨 المحرك (${userRef.current.displayName}) توقف عن العمل! السفينة تتباطأ!`,
            userId: "system",
            userName: "نظام التنبيه",
            userPhoto: "",
            timestamp: serverTimestamp(),
            type: "text",
            isExitPenalty: true,
          }).catch(() => {});
        }
      }

      if (!fuelLeakIntervalRef.current) {
        fuelLeakIntervalRef.current = setInterval(async () => {
          // Self-Correcting / Safety check to prevent leaks outside active focus state
          if (!isJoinedRef.current || roomStatusRef.current !== "focus" || isWatchingClassRef.current) {
            if (fuelLeakIntervalRef.current) {
              clearInterval(fuelLeakIntervalRef.current);
              fuelLeakIntervalRef.current = null;
            }
            isDistractedRef.current = false;
            setShowFuelLeakState(false);
            return;
          }

          localLeakedRef.current += 1;
          setLeakedXP(localLeakedRef.current);

          try {
            await requestXpGrant(userRef.current.uid, userRef.current.fleetId, null, false, -1, "fuel_leak_tick", true);
            sessionXpAccumRef.current -= 1;
          } catch (err) {
            console.error("Error draining XP:", err);
          }
        }, 60000);
      }
    } else {
      // User returned to the tab — stop all penalties and restore XP path
      // immediately, but keep the alert visible until the user explicitly
      // chooses (shield back / watching class). Auto-hiding on return made
      // the "watching class" choice impossible to click.
      isDistractedRef.current = false;
      if (fuelLeakIntervalRef.current) {
        clearInterval(fuelLeakIntervalRef.current);
        fuelLeakIntervalRef.current = null;
      }
      lastXpUpdateTimeRef.current = Date.now() + clockOffsetRef.current;
    }
  }, [stationId, isSpectator]);

  const isHost = room ? ((room.hostId || room.creatorId) === user.uid || user.role === "admin") : false;
  const canControlRound = canControlStationRound(
    room,
    user.uid,
    user.role === "admin",
    isSpectator,
  );

  // Shared mirror for the XP loop: the challenge hook keeps this ref in sync.
  const challengeDataRef = useRef<Challenge | null>(null);

  // Chat subsystem (messages + typing + presence/distraction banners). It owns
  // its subscriptions, state and send action; the engine only forwards the API.
  const {
    messages,
    typingMap,
    newMessage,
    setNewMessage,
    activeAlerts,
    setActiveAlerts,
    handleSendMessage,
  } = useSessionChat(stationId, user, isHost, { userRef, roomSnapshotRef, isExitingRef }, isSpectator);

  // Challenge subsystem: live doc + completion + milestones. The engine's XP
  // loop calls notifyChallengeMilestones whenever XP is granted this tick.
  const {
    challengeData,
    creditFocusToActiveChallenges,
    notifyChallengeMilestones,
    duelPulse,
    answerDuelPulse,
    flushDuelPocketOnPresence,
  } = useSessionChallenge(stationId, room, { userRef, roomSnapshotRef, challengeDataRef, isWatchingClassRef });

  // Sync stateful refs
  useEffect(() => { isJoinedRef.current = isJoined; }, [isJoined]);
  useEffect(() => { isWatchingClassRef.current = isWatchingClass; }, [isWatchingClass]);
  // Duel pulses alert via system notification while the lesson tab is in
  // front — ask once, when watch mode starts (best-effort; sound + the
  // paused visible-window remain as fallback if permission is denied).
  useEffect(() => {
    if (isWatchingClass && "Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
  }, [isWatchingClass]);
  useEffect(() => { participantsCountRef.current = participantsData.length; }, [participantsData.length]);
  useEffect(() => { roomStatusRef.current = room?.timerStatus || null; }, [room?.timerStatus]);
  useEffect(() => { roomSnapshotRef.current = room; }, [room]);

  const isEditingNotesRef = useRef(isEditingNotes);
  useEffect(() => {
    isEditingNotesRef.current = isEditingNotes;
  }, [isEditingNotes]);

  const participantsDataRef = useRef<UserData[]>([]);
  useEffect(() => {
    participantsDataRef.current = participantsData;
  }, [participantsData]);

  const onExitRef = useRef(onExit);
  useEffect(() => {
    onExitRef.current = onExit;
  }, [onExit]);

  const safeUpdateRoom = useCallback(async (data: any) => {
    if (isSpectator) return;
    const startMs = performance.now();
    try {
      await updateDoc(roomRef, data);
      Debugger.logLatency(`updateRoom[${stationId}]`, startMs, true);
    } catch (e) {
      Debugger.logLatency(`updateRoom[${stationId}]`, startMs, false, e instanceof Error ? e.message : String(e));
      Debugger.logError("safeUpdateRoom", e);
      console.error("safeUpdateRoom failed:", e);
    }
  }, [stationId, isSpectator]);

  // Exit subsystem: mutex-guarded single exit path + confirm action. It clears
  // the engine's own intervals via shared refs; the engine forwards the API.
  const {
    performSafeExit,
    handleConfirmExit,
  } = useSessionExit(stationId, isSpectator, {
    userRef,
    roomSnapshotRef,
    isExitingRef,
    participantsCountRef,
    xpIntervalRef,
    fuelLeakIntervalRef,
    onExitRef,
    setIsExiting,
    setShowExitDialog,
    onDeliberateExit: () => flushDuelPocketOnPresence(),
  });

  // Presence subsystem: unload beacon, auto-join, kicked-on-other-client
  // bail-out, heartbeat and ghost sweep + host handover. It owns the presence
  // documents/refs; the engine passes the shared refs and exit callback.
  useSessionPresence(stationId, user, room, isSpectator, isJoined, {
    userRef,
    roomSnapshotRef,
    isJoinedRef,
    isExitingRef,
    authTokenRef,
    clockOffsetRef,
    activeHookInstances,
    setIsJoined,
    setHasJoinedStation,
    performSafeExit,
  });

  const toggleCall = useCallback(async () => {
    if (isSpectator) return;
    if (toggleCallLockRef.current) {
      console.warn("[toggleCall Shield] Blocked rapid toggle join/leave spam clicks.");
      return;
    }
    toggleCallLockRef.current = true;
    try {
      // Membership changes go through the server RPCs (row-locked union /
      // removal + host handover). Upserting the participants array from a
      // stale local snapshot used to wipe members who joined after that
      // snapshot — including ejecting the creator from their own station.
      if (isJoinedRef.current) {
        const res: any = await callRpc("leave_room", { p_room_id: stationId });
        if (res?.success) {
          setIsJoined(false);
          setHasJoinedStation(false);
        } else {
          console.warn("[toggleCall] leave_room refused:", res);
        }
      } else {
        try {
          await setParticipantPresence(stationId, userRef.current.uid, {
            joinedAt: Date.now() + clockOffsetRef.current,
          });
        } catch {
          // Best-effort presence doc; the heartbeat rewrites it.
        }
        const res: any = await callRpc("join_room", { p_room_id: stationId });
        if (res?.success && res.data?.success) {
          setIsJoined(true);
          setHasJoinedStation(true);
        } else {
          console.warn("[toggleCall] join_room refused:", res);
        }
      }
    } catch (e) {
      console.error("Failed toggleCall:", e);
    } finally {
      toggleCallLockRef.current = false;
    }
  }, [isSpectator, stationId]);

  // Main Room, Messaging and Typing Listeners
  useEffect(() => {
    if (!auth.currentUser) return;

    // Live Room subscription (typing + messages live in useSessionChat)
    if (unsubRoomRef.current) {
      unsubRoomRef.current();
      unsubRoomRef.current = null;
    }
    unsubRoomRef.current = safeOnSnapshot(
      roomRef,
      (docSnap) => {
        if (!docSnap.exists()) {
          // A single missing snapshot can be transient (cache/sync hiccups in
          // the adapter). Only treat the room as truly gone after repeated
          // consecutive missing snapshots; a real snapshot resets the count.
          missingRoomSnapshotsRef.current += 1;
          if (missingRoomSnapshotsRef.current >= 3) {
            console.log("[RoomSnapshot] Room missing repeatedly -> exiting", stationId);
            setTimeout(() => performSafeExit({ serverSyncOnly: true }), 0);
          }
          return;
        }
        missingRoomSnapshotsRef.current = 0;
        const data = docSnap.data() as Room;
        setRoom({ id: docSnap.id, ...data });

        if (data.sharedNotes !== undefined && !isEditingNotesRef.current) {
          setSharedNotes(data.sharedNotes);
        }

        // Timer Sync relative to database startTime
        if (isTimerRunning(data.timerStatus) && data.startTime) {
          const start = resolveStartTimeMs(data.startTime);
          if (start !== null) {
            const duration = (isFocusRound(data.timerStatus) ? data.timerDuration : data.breakDuration) * 60 * 1000;
            const remaining = computeRemainingSeconds(start, duration, Date.now() + clockOffsetRef.current);
            setTimeLeft(remaining);
          }
          // While the server timestamp is still pending, keep the current display untouched
        } else {
          setTimeLeft(data.timerDuration * 60);
        }
      },
      (e) => {
        // Suppress room error logs if exiting
        if (!isExitingRef.current) {
          handleFirestoreError(e, OperationType.GET, `rooms/${stationId}`);
        }
      },
      `rooms/${stationId}`
    );

    document.addEventListener("visibilitychange", handleVisibilityChangeVal);
    window.addEventListener("blur", handleVisibilityChangeVal);
    window.addEventListener("focus", handleVisibilityChangeVal);

    return () => {
      if (unsubRoomRef.current) {
        unsubRoomRef.current();
        unsubRoomRef.current = null;
      }
      document.removeEventListener("visibilitychange", handleVisibilityChangeVal);
      window.removeEventListener("blur", handleVisibilityChangeVal);
      window.removeEventListener("focus", handleVisibilityChangeVal);

      if (fuelLeakIntervalRef.current) {
        clearInterval(fuelLeakIntervalRef.current);
        fuelLeakIntervalRef.current = null;
      }

      // Safe delayed mount-unmount teardown protecting against StrictMode and quick navigates
      if (!isExitingRef.current && !isSpectator) {
        const myInstanceId = instanceIdRef.current;
        setTimeout(async () => {
          // Verify if another instance has taken over in the meantime before performing DB write.
          // The registration cleanup may have already deleted our entry
          // (500ms timer) — that still means WE are the last instance, so
          // membership removal must proceed. Only a *different* instance id
          // (a live remount) shields the cleanup.
          const registeredId = activeHookInstances.get(userRef.current.uid);
          if (registeredId === myInstanceId || registeredId === undefined) {
            activeHookInstances.delete(userRef.current.uid);
            try {
              // Server-side removal only: an arrayRemove upsert from a
              // stale snapshot here used to wipe members who joined after it.
              await callRpc("leave_room", { p_room_id: stationId });
              console.log("[Delayed Clean] Cleaned up room state successfully on total unmount.");
            } catch (e) {
              console.warn("Silent unmount cleanup error (expected if deleting room):", e);
            }
          } else {
            console.log("[Delayed Clean Shield] Bypassed stale unmount cleanup for", userRef.current.displayName);
          }
        }, 1200);
      }
    };
  }, [stationId, user.uid, isSpectator]);

  // Refetch the room once on join: the delta sweep can take up to 45s to
  // reflect our own join, leaving us invisible (0/5) in the station
  // meanwhile. getDoc on the bridge reads the server row fresh.
  useEffect(() => {
    if (!isJoined || isSpectator) return;
    let cancelled = false;
    getDoc(roomRef, { fresh: true })
      .then((snap) => {
        if (!cancelled && snap.exists()) {
          setRoom({ id: snap.id, ...snap.data() });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isJoined, isSpectator, stationId]);

  // Local optimized key tracking to prevent array comparison identity re-run storms
  const participantsKey = (room?.participants || []).join(",");

  // Live query for participant profile info
  const pendingFetchesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const list = room?.participants || [];
    console.log(`[STAGE1][${user.uid.slice(0, 8)}] room.participants = ${list.length} | uids = ${JSON.stringify(list)}`);
    if (list.length > 0 && auth.currentUser) {
      // Retain only those participants that are still actively inside the room list
      setParticipantsData((prev) => prev.filter((p) => list.includes(p.uid)));

      list.forEach((uid) => {
        const exists = participantsDataRef.current.some((p) => p.uid === uid);
        if (!exists && !pendingFetchesRef.current.has(uid)) {
          // Check session-level in-memory cache first
          if (profileCache[uid] && profileCache[uid].uid === uid && profileCache[uid].displayName) {
            const fetched = profileCache[uid];
            setParticipantsData((current) => {
              if (!current.some((x) => x.uid === uid) && (roomSnapshotRef.current?.participants || []).includes(uid)) {
                return [...current, fetched];
              }
              return current;
            });
            return;
          }

          pendingFetchesRef.current.add(uid);
          getDoc(doc(db, "profiles", uid))
            .then(async (docSnap) => {
              let fetched = docSnap.exists() ? (docSnap.data() as UserData) : null;
              // A profile can be incomplete (e.g. a partial write left it without a
              // displayName). Fall back to the authoritative users doc so real members
              // remain visible in the room even when their public profile is broken.
              if (!fetched || fetched.uid !== uid || !fetched.displayName) {
                const userSnap = await getDoc(doc(db, "users", uid));
                if (userSnap.exists()) {
                  const userData = userSnap.data() as UserData;
                  // Keep good profile fields but never let null/undefined values
                  // (e.g. a profile written with all-null fields) override the
                  // authoritative users doc.
                  const profileGood = fetched
                    ? Object.fromEntries(
                        Object.entries(fetched).filter(([, v]) => v != null && v !== ""),
                      )
                    : {};
                  fetched = { ...userData, ...profileGood };
                }
              }
              if (!fetched || fetched.uid !== uid) return; // Skip broken/empty profiles
              profileCache[uid] = fetched; // Cache the fetched profile
              setParticipantsData((current) => {
                if (!current.some((x) => x.uid === uid) && (roomSnapshotRef.current?.participants || []).includes(uid)) {
                  return [...current, fetched];
                }
                return current;
              });
            })
            .catch((e) => {
              console.warn(`[Participant Sync] Failed to fetch profile for ${uid}:`, e);
            })
            .finally(() => {
              pendingFetchesRef.current.delete(uid);
            });
        }
      });
    } else {
      setParticipantsData([]);
    }
  }, [participantsKey]);

  // Verify visibility state when focus round starts to handle pre-inactive participants independently
  useEffect(() => {
    if (isFocusRound(room?.timerStatus) && isJoined && !isSpectator) {
      const timer = setTimeout(() => {
        handleVisibilityChangeVal();
      }, 1500); // 1.5s stabilization delay
      return () => clearTimeout(timer);
    }
  }, [room?.timerStatus, isJoined, isSpectator, handleVisibilityChangeVal]);

  const startTimeVal = room?.startTime ? (resolveStartTimeMs(room.startTime) ?? 0) : 0;

  // Active worker ticking to obtain authentic remaining timer ticks
  useEffect(() => {
    if (room && isTimerRunning(room.timerStatus) && room.startTime) {
      const workerCode = `
        let intervalId;
        self.onmessage = function(e) {
          if (e.data === 'start') {
            intervalId = setInterval(() => self.postMessage('tick'), 1000);
          } else if (e.data === 'stop') {
            clearInterval(intervalId);
          }
        };
      `;
      const blob = new Blob([workerCode], { type: "application/javascript" });
      const workerUrl = URL.createObjectURL(blob);
      const worker = new Worker(workerUrl);

      worker.onmessage = () => {
        const r = roomSnapshotRef.current;
        if (!r || !r.startTime) return;

        // Securely handle pending Firestore server timestamps in latency-compensation phase
        const start = resolveStartTimeMs(r.startTime);
        if (start === null) {
          return; // تجاهل الـ tick، انتظر الـ startTime الحقيقي
        }

        const duration = (isFocusRound(r.timerStatus) ? r.timerDuration : r.breakDuration) * 60 * 1000;
        const remaining = computeRemainingSeconds(start, duration, Date.now() + clockOffsetRef.current);
        setTimeLeft(remaining);
      };

      worker.postMessage("start");

      return () => {
        worker.postMessage("stop");
        worker.terminate();
        URL.revokeObjectURL(workerUrl);
      };
    }
  }, [room?.timerStatus, startTimeVal, room?.timerDuration, room?.breakDuration]);

  // Distraction trigger Red Alert (alert only — no XP penalty; fuel leak handles draining)
  const triggerRedAlert = useCallback(async () => {
    if (isSpectator) return;
    setShowAlert(true);

    await addRoomMessage(stationId, {
      text: `☄️ نيزك ضرب المحطة! ${userRef.current.displayName} تشتت وفقد جزءاً من وقوده!`,
      userId: userRef.current.uid,
      userName: "نظام التنبيه",
      userPhoto: "",
      timestamp: serverTimestamp(),
      type: "text",
    });

    setTimeout(() => setShowAlert(false), 4000);
  }, [stationId, isSpectator]);

  // Manage Session Key to handle resets cleanly across re-syncs
  if (!isJoined) {
    focusSessionKeyRef.current = "";
  } else if (isFocusRound(room?.timerStatus) && room?.startTime) {
    const startMs = resolveStartTimeMs(room.startTime);
    if (startMs !== null) {
      const sessionKey = startMs.toString();
      if (sessionKey && focusSessionKeyRef.current !== sessionKey) {
        focusSessionKeyRef.current = sessionKey;
        lastXpUpdateTimeRef.current = null;
        sessionXpAccumRef.current = 0;
        afkFailCountRef.current = 0;
        afkTriggeredRef.current = new Set();
        afkScheduleRef.current = generateAfkSchedule((room?.timerDuration || 25) * 60);
      }
    }
  }

  // Shared focus-XP grant logic used by the 1s interval AND by the settle-up
  // that fires when a focus phase legitimately ends. Extracting it guarantees
  // the final partial minute is never lost when the timer flips to break.
  const grantPendingFocusXp = useCallback(
    async (allowPartial = false, afkActive = false) => {
      if (isSpectator) return;
      const now = Date.now() + clockOffsetRef.current;
      if (isDistractedRef.current || afkActive) {
        lastXpUpdateTimeRef.current = now;
        return;
      }

      const secondsSpent = Math.floor(
        (now - (lastXpUpdateTimeRef.current || now)) / 1000,
      );

      if (secondsSpent < 60) {
        // On a legit focus-phase end, credit the partial minute once we have
        // at least half a minute of real focus since the last grant.
        if (!allowPartial || secondsSpent < 30) return;
      }

      let elapsedMinutes = Math.floor(secondsSpent / 60);
      if (elapsedMinutes < 1 && allowPartial) elapsedMinutes = 1;

      // HARD MATHEMATICAL BOUNDARY: Reject anomalies that exceed realistic parameters
      // A single tick of our 1s loop should grant at most 5 minutes of accrued XP (safety catch-up)
      const boundedMinutes = Math.min(elapsedMinutes, 5);
      const prevLastXpUpdateTime = lastXpUpdateTimeRef.current;
      // The clock ref is advanced ONLY by the granted minutes, and only
      // after the server confirms the grant (see result handling below).
      // Advancing up-front ate minutes whenever xpToGrant was 0 (no room /
      // server-side minute not yet due) and forced a rollback-retry on the
      // blocked path; leaving it untouched lets the next tick / settle-up
      // re-derive the same elapsed minutes.

      let globalLastGrant =
        (userRef.current as any).lastFocusXpUpdate !== undefined
          ? (userRef.current as any).lastFocusXpUpdate
          : (userRef.current as any).lastXpUpdate || 0;

      if (globalLastGrant && typeof globalLastGrant.toDate === "function") {
        globalLastGrant = globalLastGrant.toDate().getTime();
      } else if (
        globalLastGrant &&
        typeof globalLastGrant === "object" &&
        "seconds" in globalLastGrant
      ) {
        globalLastGrant = globalLastGrant.seconds * 1000;
      } else if (typeof globalLastGrant !== "number") {
        globalLastGrant = Number(globalLastGrant) || 0;
      }

      const lastGrant = Math.max(
        lastXpGrantTimestampRef.current || 0,
        globalLastGrant,
      );
      const globalElapsedMinutes = Math.max(
        0,
        Math.floor((now - lastGrant + 5000) / 60000),
      );

      // No per-session xp cap: keep earning 1 XP per real focus minute as long
      // as the user keeps studying. globalElapsedMinutes still anti-farms.
      let xpToGrant = Math.min(boundedMinutes, globalElapsedMinutes);

      const currentRoom = roomSnapshotRef.current;
      if (xpToGrant > 0 && currentRoom) {
        const result = await requestXpGrant(
          userRef.current.uid,
          userRef.current.fleetId,
          currentRoom.isChallenge ? currentRoom.challengeId : null,
          challengeDataRef.current
            ? userRef.current.uid === challengeDataRef.current.challengerId
            : false,
          xpToGrant,
          `Focus Interval Loop (Minutes: ${xpToGrant})`,
          false, // Enforce Transaction lock!
        );

        if (result === -1) {
          // Blocked by the server cooldown: park the ref 55s in the past so
          // the next attempt happens in ~5s (when the 60s threshold is hit
          // again) instead of spamming the RPC every 1s tick. Minutes
          // beyond the parked 55s are dropped — the server's own anchor
          // decides what is actually due on the retry.
          lastXpUpdateTimeRef.current = now - 55000;
          return 0;
        } else if (result === 0) {
          // No grant (RPC failed/unavailable, not a cooldown verdict):
          // leave the ref untouched so the minutes stay due and the next
          // tick — or the phase-end settle-up — can retry them.
          return 0;
        } else {
          // Confirmed grant: advance the clock by exactly the granted
          // minutes. Any ungranted remainder (partial minute, minutes
          // beyond the per-tick bound, minutes the server derived as not
          // yet due) stays in the ref for the next tick / settle-up.
          lastXpUpdateTimeRef.current =
            (prevLastXpUpdateTime || now) + result * 60000;
          lastXpGrantTimestampRef.current = now;
          sessionXpAccumRef.current += result;
          // Credit the same minutes to the documented counters. They used to
          // only move on completed focus cycles, so they read ~0 for anyone
          // who leaves early — now they track every credited focus minute.
          const weekKey = getWeekStartISO();
          const isSameWeek = userRef.current.weekStart === weekKey;
          const creditedWeekMinutes =
            (isSameWeek ? userRef.current.weekFocusMinutes || 0 : 0) + result;
          const creditedTotalMinutes =
            (userRef.current.totalFocusMinutes || 0) + result;
          updateDoc(doc(db, "users", userRef.current.uid), {
            weekStart: weekKey,
            weekFocusMinutes: creditedWeekMinutes,
            totalFocusMinutes: creditedTotalMinutes,
          }).catch((e) => Debugger.logError("focus-minutes-write", e));
          // Mirror the weekly tally to the public profile — the black-hole
          // collective bar reads profiles, not the private users doc.
          if (!userRef.current.isGuest) {
            updateDoc(doc(db, "profiles", userRef.current.uid), {
              weekStart: weekKey,
              weekFocusMinutes: creditedWeekMinutes,
            }).catch((e) => Debugger.logError("focus-minutes-profile-mirror", e));
          }
          // Duel progress follows the same settled minutes (previously only
          // completed cycles credited duels, so leaving early read as 0).
          creditFocusToActiveChallenges(userRef.current.uid, result);
          return result;
        }
      }
      return 0;
    },
    [stationId, isSpectator],
  );

  // Interactive interval positive XP progression loop
  useEffect(() => {
    if (isSpectator) return;
    if (!isJoined || room?.timerStatus !== "focus") {
      if (xpIntervalRef.current) {
        clearInterval(xpIntervalRef.current);
        xpIntervalRef.current = null;
      }
      return;
    }

    if (lastXpUpdateTimeRef.current === null) {
      lastXpUpdateTimeRef.current = Date.now() + clockOffsetRef.current;
    }

    if (xpIntervalRef.current) {
      clearInterval(xpIntervalRef.current);
    }

    xpIntervalRef.current = setInterval(async () => {
      const now = Date.now() + clockOffsetRef.current;
      const xpGranted = await grantPendingFocusXp(false, showAFKCheckRef.current);

      // Challenge tracking milestones (only fire when XP was actually granted)
      if (xpGranted > 0) {
        notifyChallengeMilestones(xpGranted);
      }
    }, 1000);

    return () => {
      // Settle partial focus minutes before the round stops (manual stop,
      // break switch, or station exit) instead of silently dropping them.
      void grantPendingFocusXp(true);
      if (xpIntervalRef.current) {
        clearInterval(xpIntervalRef.current);
        xpIntervalRef.current = null;
      }
    };
  }, [isJoined, room?.timerStatus, isSpectator]);

  // AFK checking triggers (randomized schedule: up to 3 checks, none before
  // the first 10 minutes, with long random gaps between them)
  useEffect(() => {
    if (isSpectator) return;
    if (room?.timerStatus !== "focus" || timeLeft <= 0 || !isJoined) {
      setShowAFKCheck(false);
      setIsWatchingClass(false);
      return;
    }

    const durationSeconds = room.timerDuration * 60;
    const elapsed = durationSeconds - timeLeft;

    afkScheduleRef.current.forEach((at) => {
      if (Math.abs(elapsed - at) <= 2 && !afkTriggeredRef.current.has(at)) {
        afkTriggeredRef.current.add(at);
        if (!showAFKCheck) {
          setShowAFKCheck(true);
          setAfkTimeLeft(60);
          // Audible repeated alert so the user notices even if the short
          // notification blip / external mp3 fail silently.
          playAttentionAlert().catch(() => {});
        }
      }
    });
  }, [timeLeft, room?.timerStatus, room?.timerDuration, isJoined, showAFKCheck, isWatchingClass, isSpectator]);

  // Flash the tab title while the attention check is open so it is noticed
  // even when the tab is in the background.
  useEffect(() => {
    if (!showAFKCheck) return;
    const originalTitle = document.title;
    document.title = "⚠️ إثبات الانتباه — رد بسرعة!";
    return () => {
      document.title = originalTitle;
    };
  }, [showAFKCheck]);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (showAFKCheck) {
      interval = setInterval(() => {
        setAfkTimeLeft((prev) => {
          if (prev <= 1) {
            clearInterval(interval);
            setTimeout(() => handleAFKFailure(), 0);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
    // afkRetryTick: bumbling the tick on a first expiry recreates the interval
    // so the 15s grace countdown actually runs (previously it froze at 15
    // forever because the interval had cleared itself and this effect only
    // depended on showAFKCheck, which never changed).
  }, [showAFKCheck, afkRetryTick]);

  const handleAFKFailure = async () => {
    afkFailCountRef.current += 1;
    if (afkFailCountRef.current < 2) {
      setAfkTimeLeft(15);
      setAfkRetryTick((t) => t + 1);
      return;
    }
    setShowAFKCheck(false);
    await performSafeExit({
      customExitMessage: `💤 غادر ${user.displayName} المحطة بسبب عدم الاستجابة (AFK). تم حفظ نقاطه المسجلة حتى الآن.`
    });
  };

  // A successful answer closes the check: reset the failure streak so the
  // NEXT check starts with its full 15s grace instead of kicking instantly.
  const prevAFKOpenRef = useRef(false);
  useEffect(() => {
    if (prevAFKOpenRef.current && !showAFKCheck) afkFailCountRef.current = 0;
    prevAFKOpenRef.current = showAFKCheck;
  }, [showAFKCheck]);

  // 2. AUTHORITATIVE & SYNCHRONIZED TIMER TRANSITION
  useEffect(() => {
    if (timeLeft > 0) {
      isTransitioningRef.current = false;
    }

    if (timeLeft === 0 && room && isTimerRunning(room.timerStatus)) {
      if (!room.startTime) return;
      if (isSpectator) return; // Spectators have no mutation rights

      const startMs = resolveStartTimeMs(room.startTime);
      if (startMs === null) return;
      const durationMs = (isFocusRound(room.timerStatus) ? room.timerDuration : room.breakDuration) * 60 * 1000;
      const elapsed = (Date.now() + clockOffsetRef.current) - startMs;

      // Ensure 90% of the session time has objectively elapsed to guard against fast-forward timing glitches
      if (elapsed < durationMs - 15000) return;

      const isLegitEnd = elapsed <= durationMs + 2 * 60 * 1000;

      if (isTransitioningRef.current) return;
      isTransitioningRef.current = true;

      // Sound notification on legit end
      if (isLegitEnd) {
        if ("Notification" in window && Notification.permission === "granted" && document.visibilityState === "hidden") {
          new Notification("انتهى الوقت!", {
            body: isFocusRound(room.timerStatus)
              ? "انتهت جلسة التركيز، حان وقت الاستراحة"
              : "انتهت الاستراحة، حان وقت التركيز",
          });
        }
        try { playSound("timer"); } catch (e) {}
      }

          // CLIENT-SIDE PROGRESS REWARDS (Safe, independent, and strictly bounded)
          if (isFocusRound(room.timerStatus) && isLegitEnd) {
            const sessionStartVal = resolveStartTimeMs(room.startTime) ?? 0;
            const transitionLockKey = `processed_transition_${stationId}_${sessionStartVal}`;
            if (localStorage.getItem(transitionLockKey)) {
              console.log("[Collision Shield] Rewards already granted in another tab/instance for this session");
            } else {
              localStorage.setItem(transitionLockKey, "true");
              
              // SETTLE-UP: credit the final partial focus minute before the
              // timer flips to break. The 1s interval only grants full minutes,
              // so without this the tail of the session is silently lost.
              grantPendingFocusXp(true, false).catch(() => {});
              // Clean up old obsolete transition lock keys for this room to avoid filling storage
              try {
                for (let i = 0; i < localStorage.length; i++) {
                  const key = localStorage.key(i);
                  if (key && key.startsWith(`processed_transition_${stationId}_`) && key !== transitionLockKey) {
                    localStorage.removeItem(key);
                  }
                }
              } catch (e) {}

              const updates: any = {
                  totalFocusSessions: increment(1),
                  lastStudyDate: new Date().toISOString().split("T")[0],
                };

                // Weekly duel counters — auto-reset to the current Monday when the week flips.
                // Focus minutes are credited per-minute in grantPendingFocusXp
                // (the same minutes that earn XP), so a completed cycle only
                // bumps the session counters here — no double counting.
                const weekKey = getWeekStartISO();
                const sameWeek = userRef.current.weekStart === weekKey;
                updates.weekStart = weekKey;
                updates.weekSessions =
                  (sameWeek ? userRef.current.weekSessions || 0 : 0) + 1;

                updateDoc(doc(db, "users", userRef.current.uid), updates).catch(() => {});
                // The public-profile weekly mirror lives in grantPendingFocusXp
                // (per credited minute) — nothing to mirror here anymore.

                if (userRef.current.fleetId) {
                  updateDoc(doc(db, "fleets", userRef.current.fleetId), {
                    totalFocusHours: increment(room.timerDuration / 60),
                  }).catch((e) => Debugger.logError("fleet-focus-hours-write", e));
                }
            }
          }

      // AUTHORITATIVE WRITE ROUTING
      // The round follows a natural cycle: a completed focus segment moves to
      // break, and a completed break moves back to focus (or idle when the host
      // stops the round). The host (creator) is the primary authorized writer;
      // the alphabetical backup chain only heals the timer if the host's write
      // never lands.
      const nextStatus = isFocusRound(room.timerStatus) ? "break" : "idle";
      const focusToAdd = isFocusRound(room.timerStatus) ? room.timerDuration * 60 : 0;

      // Alphabetical participant listing to establish a backup execution chain
      const sortedParticipants = [...(room.participants || [])].sort();
      const myAlphabeticalRank = sortedParticipants.indexOf(userRef.current.uid);

      // Rule: Only Host is primary authorized writer.
      // If Host is absent, the next alphabetical participant (rank 0 or 1) steps up after 5 seconds to heal the timer stall.
      // Calculate isHost directly using roomSnapshotRef.current to avoid race conditions when room is initially null.
      const currentRoomForTransition = roomSnapshotRef.current;
      const currentIsHost = currentRoomForTransition
        ? ((currentRoomForTransition.hostId || currentRoomForTransition.creatorId) === userRef.current.uid || userRef.current.role === "admin")
        : false;

      const transitionDelay = currentIsHost 
        ? 0 
        : (myAlphabeticalRank === 0 ? 5000 : 8000 + Math.random() * 4000);

      // Snapshot the identity of the session we are about to transition OUT of.
      // If another client starts a brand-new round (timerStatus back to "focus"
      // with a fresh startTime) before this delayed write runs, the old session
      // must NOT be transitioned anymore — otherwise it would wipe the new round.
      const scheduledSessionStart = resolveStartTimeMs(room.startTime);

      setTimeout(async () => {
        try {
          // Re-fetch room instantly to verify no other client completed the transition first
          const snapCheck = await getDoc(roomRef);
          if (snapCheck.exists()) {
            const currentR = snapCheck.data() as Room;
            const sameSession =
              currentR.timerStatus === room.timerStatus &&
              // Only treat the room as still in our old session when its startTime
              // is unchanged (a new round always carries a fresh startTime).
              (scheduledSessionStart === null ||
                resolveStartTimeMs(currentR.startTime) === scheduledSessionStart);
            if (sameSession) {
              // Room is still in the old status! It's our job to transition.
              const updateData: any = {
                timerStatus: nextStatus,
                startTime: nextStatus === "break" ? serverTimestamp() : deleteField(),
              };
              if (focusToAdd > 0) {
                updateData.accumulatedFocusSeconds = (currentR.accumulatedFocusSeconds || 0) + focusToAdd;
              }
              await updateDoc(roomRef, updateData);
              console.log(`[Authoritative Transition] Processed transition successfully. New State: ${nextStatus}`);
            }
          }
        } catch (e) {
          console.error("Timer transition write failed safely:", e);
        } finally {
          isTransitioningRef.current = false;
        }
      }, transitionDelay);
    }
  }, [timeLeft, room?.timerStatus, stationId, isSpectator]);

  const saveNotes = useCallback(async () => {
    if (sharedNotes === roomSnapshotRef.current?.sharedNotes) {
      setIsEditingNotes(false);
      return;
    }
    try {
      await safeUpdateRoom({ sharedNotes });
      setIsEditingNotes(false);
    } catch (e) {
      console.error("Failed to save notes", e);
    }
  }, [safeUpdateRoom, sharedNotes]);

  // Private fields helper functions
  const incrementField = (amount: number) => increment(amount);

  return {
    room,
    timeLeft,
    participantsData,
    messages,
    typingMap,
    challengeData,
    activeAlerts,
    newMessage,
    setNewMessage,
    showExitDialog,
    setShowExitDialog,
    showStudyLinkModal,
    setShowStudyLinkModal,
    setActiveAlerts,
    isJoined,
    isExiting,
    isFocusMode,
    setIsFocusMode,
    sharedNotes,
    setSharedNotes,
    isEditingNotes,
    setIsEditingNotes,
    showAFKCheck,
    setShowAFKCheck,
    isWatchingClass,
    setIsWatchingClass,
    duelPulse,
    answerDuelPulse,
    flushDuelPocketOnPresence,
    afkTimeLeft,
    showFuelLeak,
    setShowFuelLeak,
    leakedXP,
    showAlert,
    setShowAlert,
    sessionXpAccumRef,
    studyLinkRef,
    safeUpdateRoom,
    performSafeExit,
    handleConfirmExit,
    toggleCall,
    triggerRedAlert,
    handleSendMessage,
    saveNotes,
    isHost,
    canControlRound,
    hasJoinedStation,
    setHasJoinedStation,
  };
}


