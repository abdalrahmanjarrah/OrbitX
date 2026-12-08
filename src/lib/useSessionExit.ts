import { useCallback, useRef } from "react";
import type { MutableRefObject, Dispatch, SetStateAction } from "react";
import { arrayRemove, deleteField, serverTimestamp } from "firebase/firestore";
import { getDoc, updateDoc } from "../firebase";
import { Room, UserData } from "../shared";
import { setUserActivity } from "./userStatus";
import { roomDoc, addRoomMessage, deleteRoom } from "./stationRepo";
import { isFocusRound } from "./sessionCore";

// Shared context owned by the engine orchestrator but read/written by the exit
// subsystem (same objects, same identity — behavior is preserved).
export interface SessionExitShared {
  userRef: MutableRefObject<UserData>;
  roomSnapshotRef: MutableRefObject<Room | null>;
  isExitingRef: MutableRefObject<boolean>;
  participantsCountRef: MutableRefObject<number>;
  xpIntervalRef: MutableRefObject<NodeJS.Timeout | null>;
  fuelLeakIntervalRef: MutableRefObject<NodeJS.Timeout | null>;
  onExitRef: MutableRefObject<() => void>;
  setIsExiting: Dispatch<SetStateAction<boolean>>;
  setShowExitDialog: Dispatch<SetStateAction<boolean>>;
  // Fired only from the deliberate in-tab confirm-exit click (presence
  // proof) — NOT from AFK/emergency exits. Lets the engine flush held
  // duel-pulse minutes before the station unmounts.
  onDeliberateExit?: () => void;
}

export interface PerformSafeExitOptions {
  isPenalty?: boolean;
  penaltyReason?: string;
  penaltyAmount?: number;
  customExitMessage?: string;
  skipFirebaseUpdate?: boolean;
  // Sync membership/host cleanup to the server WITHOUT broadcasting an exit
  // message (for emergency exits where another client may have already
  // announced the departure). Membership must never be left stale.
  serverSyncOnly?: boolean;
}

// Exit subsystem: the single, mutex-guarded path out of a station. Clears all
// engine intervals, broadcasts the departure, hands the host role over (or
// deletes the room when it empties), and always calls onExit via a hard-fallback
// timeout so the dashboard is reached even under network failures.
export function useSessionExit(
  stationId: string,
  isSpectator: boolean,
  shared: SessionExitShared
) {
  const roomRef = roomDoc(stationId);
  // Latest station this hook instance serves (updated every render): a stale
  // exit finishing late must never fire onExit into a freshly entered station.
  const latestStationIdRef = useRef(stationId);
  latestStationIdRef.current = stationId;
  const onExitFiredRef = useRef(false);

  // 1. COMPREHENSIVE SINGLE EXIT EXECUTION GUARANTEE
  const performSafeExit = useCallback(async (options: PerformSafeExitOptions = {}) => {
    if (shared.isExitingRef.current) return;
    shared.isExitingRef.current = true;
    shared.setIsExiting(true);
    shared.setShowExitDialog(false);
    onExitFiredRef.current = false;
    const capturedStationId = stationId;
    // Single-caller guard: hard-timeout fallback, spectator path and finally
    // all funnel here, so onExit fires at most once per exit — and never when
    // the user has already moved on to another station.
    const fireOnExitOnce = () => {
      if (onExitFiredRef.current) return;
      onExitFiredRef.current = true;
      if (capturedStationId !== latestStationIdRef.current) return;
      shared.setIsExiting(false);
      shared.isExitingRef.current = false;
      shared.onExitRef.current();
    };

    console.log("[Exit Engine] Mutex engaged. Clearing intervals & loops.");

    // Hard fallback timeout to guarantee exit under any network/Firestore conditions
    const hardTimeoutId = setTimeout(() => {
      console.warn("[Exit Engine] Hard fallback timeout triggered. Forcing exit callback.");
      fireOnExitOnce();
    }, 3800);

    try {
      // Clean up all timers and intervals locally first to block any trailing ticks
      if (shared.xpIntervalRef.current) {
        clearInterval(shared.xpIntervalRef.current);
        shared.xpIntervalRef.current = null;
      }
      if (shared.fuelLeakIntervalRef.current) {
        clearInterval(shared.fuelLeakIntervalRef.current);
        shared.fuelLeakIntervalRef.current = null;
      }

      if (isSpectator) {
        console.log("[Exit Engine] Spectator clean local exit.");
        clearTimeout(hardTimeoutId);
        fireOnExitOnce();
        return;
      }

      if (options.isPenalty && options.penaltyReason) {
        // Exit XP penalty removed by product decision — leaving a station is
        // always free. Ghost cleanup + leader takeover already keep rounds safe.
        console.log("[Exit Engine] Exit penalty is disabled by design:", options.penaltyReason);
      }

      if (!options.skipFirebaseUpdate) {
        try {
          // Broadcast exit message if there's someone to read it
          // (skipped for serverSyncOnly emergency exits to avoid duplicates)
          if (!options.serverSyncOnly && shared.participantsCountRef.current > 1) {
            await addRoomMessage(stationId, {
              text: options.customExitMessage || (options.isPenalty 
                ? `🚀 غادر المحرك (${shared.userRef.current.displayName}) المحطة والتايمر يعمل بوضع الدراسة.`
                : `🚀 غادر المحرك (${shared.userRef.current.displayName}) المحطة.`),
              userId: "system",
              userName: "نظام التنبيه",
              userPhoto: "",
              timestamp: serverTimestamp(),
              type: "text",
            });
          }

          // Get snapshot of current room to update host or delete empty room correctly
          const roomSnap = await getDoc(roomRef);
          if (roomSnap.exists()) {
            const rData = roomSnap.data() as Room;
            const rem = (rData.participants || []).filter((p: string) => p !== shared.userRef.current.uid);
            
            const updates: any = {
              participants: arrayRemove(shared.userRef.current.uid),
              emptyAt: rem.length === 0 ? serverTimestamp() : deleteField(),
            };
            
            const currentHostId = rData.hostId || rData.creatorId;
            if (currentHostId === shared.userRef.current.uid && rem.length > 0) {
              updates.hostId = rem[0];
            }
            if (rem.length === 0) {
              updates.timerStatus = "idle";
            }
            
            await updateDoc(roomRef, updates);

            // Delete room after 5 minutes if it remains empty
            if (rem.length === 0) {
              setTimeout(async () => {
                try {
                  const checkSnap = await getDoc(roomRef);
                  if (checkSnap.exists() && (!(checkSnap.data() as any).participants || (checkSnap.data() as any).participants.length === 0)) {
                    await deleteRoom(stationId);
                  }
                } catch (e) {}
              }, 300000);
            }
          }
        } catch (err) {
          console.warn("[Exit Engine] Firebase exit update bypassed / failed:", err);
        }
      }

      // Set user back to main dashboard activity
      try {
        await setUserActivity(shared.userRef.current.uid, "في لوحة التحكم");
      } catch (e) {}

      console.log("[Exit Engine] Cleanup complete inside try block.");
    } catch (e) {
      console.error("[Exit Engine] Fatal error during clean exit. Forcing exit anyway.", e);
    } finally {
      clearTimeout(hardTimeoutId);
      fireOnExitOnce();
      // If the guard skipped the callback (stale station), still release the
      // local exiting latch so this instance is not stuck "exiting" forever.
      shared.setIsExiting(false);
      shared.isExitingRef.current = false;
    }
  }, [stationId, isSpectator]);

  const handleConfirmExit = useCallback(async () => {
    shared.onDeliberateExit?.();
    let isPenalty = false;
    let penaltyAmount = -10;
    if (isFocusRound(shared.roomSnapshotRef.current?.timerStatus)) {
      isPenalty = true;
    }
    await performSafeExit({
      isPenalty,
      penaltyReason: "self_exit_penalty",
      penaltyAmount
    });
  }, [performSafeExit]);

  return {
    performSafeExit,
    handleConfirmExit,
  };
}