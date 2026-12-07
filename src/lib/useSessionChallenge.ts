import { useState, useEffect, useRef, useCallback } from "react";
import type { MutableRefObject } from "react";
import {
  doc,
  collection,
  query,
  where,
  increment,
  serverTimestamp,
} from "firebase/firestore";
import { auth, db, getDocs, updateDoc, addDoc, runTransaction } from "../firebase";
import { Debugger } from "../firebaseDebug";
import { Challenge, Room, UserData } from "../shared";
import { addRoomMessage } from "./stationRepo";
import { safeOnSnapshot } from "./safeSnapshot";

// Shared mutable refs owned by the engine orchestrator but read/written by the
// challenge subsystem (same objects, same identity — behavior is preserved).
export interface SessionChallengeShared {
  userRef: MutableRefObject<UserData>;
  roomSnapshotRef: MutableRefObject<Room | null>;
  challengeDataRef: MutableRefObject<Challenge | null>;
}

// Challenge subsystem: live challenge doc, transaction-safe completion with
// winner rewards, completed-session progress credit, and the in-session
// milestone announcements. The engine only forwards the API and fires
// notifyChallengeMilestones from its XP loop.
export function useSessionChallenge(
  stationId: string,
  room: Room | null,
  shared: SessionChallengeShared
) {
  const [challengeData, setChallengeData] = useState<Challenge | null>(null);
  const unsubChallengeRef = useRef<(() => void) | null>(null);
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep the shared mirror in sync for the engine's XP loop (same object the
  // engine already owns, so identity never changes).
  useEffect(() => {
    shared.challengeDataRef.current = challengeData;
  }, [challengeData, shared]);

  // Challenge live subscription
  useEffect(() => {
    if (room?.isChallenge && room?.challengeId && auth.currentUser) {
      if (unsubChallengeRef.current) {
        unsubChallengeRef.current();
        unsubChallengeRef.current = null;
      }
      if (expiryTimerRef.current) {
        clearTimeout(expiryTimerRef.current);
        expiryTimerRef.current = null;
      }
      unsubChallengeRef.current = safeOnSnapshot(doc(db, "challenges", room.challengeId), (docSnap) => {
        if (docSnap.exists()) {
          const c = { id: docSnap.id, ...docSnap.data() } as Challenge;
          setChallengeData(c);
          shared.challengeDataRef.current = c;
          if (expiryTimerRef.current) {
            clearTimeout(expiryTimerRef.current);
            expiryTimerRef.current = null;
          }
          if (c.status === "active") {
            checkChallengeCompletion(room.challengeId).catch(() => {});
            // Settle at expiry even if no snapshot/XP tick arrives after it.
            const startMs = c.startTime || c.createdAt || Date.now();
            const delayMs = startMs + (c.durationMinutes || 60) * 60000 - Date.now();
            expiryTimerRef.current = setTimeout(() => {
              expiryTimerRef.current = null;
              checkChallengeCompletion(room.challengeId).catch(() => {});
            }, Math.min(Math.max(delayMs, 0), 2147483647));
          }
        }
      }, undefined, `challenges/${room.challengeId}`);
    }
    return () => {
      if (expiryTimerRef.current) {
        clearTimeout(expiryTimerRef.current);
        expiryTimerRef.current = null;
      }
      if (unsubChallengeRef.current) {
        unsubChallengeRef.current();
        unsubChallengeRef.current = null;
      }
    };
  }, [room?.isChallenge, room?.challengeId]);

  // Credit focus minutes from ANY completed study session into the user's active challenges
  const creditFocusToActiveChallenges = async (userId: string, minutes: number) => {
    if (!userId || minutes <= 0) return;
    try {
      const q1 = query(
        collection(db, "challenges"),
        where("challengerId", "==", userId),
        where("status", "==", "active")
      );
      const q2 = query(
        collection(db, "challenges"),
        where("challengedId", "==", userId),
        where("status", "==", "active")
      );
      const [s1, s2] = await Promise.all([getDocs(q1), getDocs(q2)]);
      // The room's own challenge was already credited per-minute via grant_xp
      // (challengeId = current room) -- crediting it here too double-counts
      // the whole session. OTHER active challenges have no per-minute path
      // (grant_xp only receives the current room's id), so this bulk credit
      // remains their only progress from non-duel sessions.
      const roomChallengeId = shared.roomSnapshotRef.current?.challengeId;
      const seen = new Set<string>();
      for (const snap of [s1, s2]) {
        for (const d of snap.docs) {
          if (seen.has(d.id)) continue;
          seen.add(d.id);
          if (d.id === roomChallengeId) continue;
          const c = d.data();
          const field = c.challengerId === userId ? "progressPlayer1" : "progressPlayer2";
          await updateDoc(doc(db, "challenges", d.id), {
            [field]: increment(minutes),
          }).catch(() => {});
          checkChallengeCompletion(d.id).catch(() => {});
        }
      }
    } catch (e) {
      console.warn("Credit focus to active challenges:", e);
    }
  };

  const checkChallengeCompletion = async (cId: string, forceCompleteEarly = false) => {
    const startMs = performance.now();
    try {
      const cRef = doc(db, "challenges", cId);
      let rewardedUser = false;
      let winnerId = "";
      let challengerId = "";
      let challengedId = "";
      let challengerName = "";
      let challengedName = "";
      let p1 = 0;
      let p2 = 0;

      await runTransaction(db, async (transaction) => {
        // Firestore may retry this callback; reset outcome vars so a retry
        // that finds the challenge already completed cannot inherit a stale
        // winner/rewarded flag from the failed attempt.
        rewardedUser = false;
        winnerId = "";
        challengerId = "";
        challengedId = "";
        challengerName = "";
        challengedName = "";
        p1 = 0;
        p2 = 0;
        const snap = await transaction.get(cRef);
        if (!snap.exists()) return;
        const cData = snap.data() as Challenge;
        if (cData.status !== "active") return;

        challengerId = cData.challengerId;
        challengedId = cData.challengedId;
        challengerName = cData.challengerName;
        challengedName = cData.challengedName;
        p1 = cData.progressPlayer1 || 0;
        p2 = cData.progressPlayer2 || 0;

        const startTime = cData.startTime || cData.createdAt || Date.now();
        const isExpired = (Date.now() - startTime) >= (cData.durationMinutes || 60) * 60000;

        if (isExpired || forceCompleteEarly) {
          if (p1 > p2) {
            winnerId = challengerId;
          } else if (p2 > p1) {
            winnerId = challengedId;
          } else if (p1 > 0 || p2 > 0) {
            winnerId = "draw";
          } else {
            winnerId = "tie";
          }

          transaction.update(cRef, {
            status: "completed",
            winnerId,
            completedAt: Date.now()
          });
          rewardedUser = true;
        }
      });

      Debugger.logLatency(`challenge_completion_tx[${cId}]`, startMs, true);

      if (rewardedUser && winnerId) {
        if (winnerId !== "draw" && winnerId !== "tie" && winnerId !== "") {
          const { grantChallengeReward } = await import("../lib/xpSystem");
          const rewardGranted = await grantChallengeReward(cId, winnerId);

          // Only count/announce the win when the reward actually landed
          // (another caller may already have paid -> already_rewarded).
          if (rewardGranted) {
            // Make "challengeWins" real: one win per completed challenge for the winner.
            await updateDoc(doc(db, "users", winnerId), {
              challengeWins: increment(1),
            }).catch(() => {});

            await addDoc(collection(db, "users", winnerId, "notifications"), {
              type: "challenge_win",
              content: `🏆 مبروك! لقد فزت بتحدي التركيز ضد ${winnerId === challengerId ? challengedName : challengerName}! تم إضافة شارة "بطل المعركة" الأسبوعية، 50 عملة، و 100 XP!`,
              read: false,
              timestamp: serverTimestamp(),
            }).catch(() => {});

            const loserId = winnerId === challengerId ? challengedId : challengerId;
            addDoc(collection(db, "users", loserId, "notifications"), {
              type: "challenge_completed",
              content: `⚔️ انتهى النزال! فاز ${winnerId === challengerId ? challengerName : challengedName} بـ ${Math.max(p1, p2)} دقيقة مقابل ${Math.min(p1, p2)} دقيقة لك. حظاً أوفر المرة القادمة!`,
              read: false,
              timestamp: serverTimestamp(),
            }).catch(() => {});
          }
        } else {
          // Tie or Draw
          const msg = `🤝 انتهى النزال بالتعادل بين ${challengerName} و ${challengedName} بـ ${p1} دقيقة تركيز لكل منهما!`;
          addDoc(collection(db, "users", challengerId, "notifications"), {
            type: "challenge_completed",
            content: msg,
            read: false,
            timestamp: serverTimestamp(),
          }).catch(() => {});
          addDoc(collection(db, "users", challengedId, "notifications"), {
            type: "challenge_completed",
            content: msg,
            read: false,
            timestamp: serverTimestamp(),
          }).catch(() => {});
        }

        await addRoomMessage(stationId, {
          text: winnerId === "draw" || winnerId === "tie"
            ? `🤝 انتهى التحدي بالتعادل! كلا البطلين بذل روحه التركيزية بـ ${p1} دقيقة!`
            : `🏆 انتهى التحدي رسميًا! الفائز بلقب الصدارة هو ${winnerId === challengerId ? challengerName : challengedName} بـ ${Math.max(p1, p2)} دقيقة تركيز!`,
          userId: "system",
          userName: "نظام التحديات",
          userPhoto: "",
          timestamp: serverTimestamp(),
          type: "text",
        });
      }
    } catch (e) {
      Debugger.logLatency(`challenge_completion_tx[${cId}]`, startMs, false, e instanceof Error ? e.message : String(e));
      Debugger.logError("checkChallengeCompletion", e);
      console.error(`Failed to check challenge transactionally: ${e}`);
    }
  };

  // Milestone announcements driven by the engine's 1s XP loop. Fired only when
  // XP was actually granted this tick.
  const notifyChallengeMilestones = useCallback(
    async (xpGranted: number) => {
      const currentRoom = shared.roomSnapshotRef.current;
      if (!currentRoom?.isChallenge || !currentRoom.challengeId) return;
      checkChallengeCompletion(currentRoom.challengeId).catch(() => {});

      const c = shared.challengeDataRef.current;
      if (!c) return;
      const isMeP1 = shared.userRef.current.uid === c.challengerId;

      const oldMyProgress = isMeP1 ? (c.progressPlayer1 || 0) : (c.progressPlayer2 || 0);
      const oppProgress = isMeP1 ? (c.progressPlayer2 || 0) : (c.progressPlayer1 || 0);

      const myNewProgress = oldMyProgress + xpGranted;
      const oppName = isMeP1 ? c.challengedName : c.challengerName;
      const myName = isMeP1 ? c.challengerName : c.challengedName;

      // 1. Check if we reached a multiple of 10 minutes
      if (Math.floor(myNewProgress / 10) > Math.floor(oldMyProgress / 10) && myNewProgress >= 10) {
        addRoomMessage(stationId, {
          text: `⚔️ الخصم ${myName} يتقدّم بثبات! لقد حقق الآن ${myNewProgress} دقائق تركيز فعلي متراكم!`,
          userId: "system",
          userName: "نظام التحديات",
          userPhoto: "",
          timestamp: serverTimestamp(),
          type: "text",
        }).catch((e) => console.error("Failed to add milestone msg:", e));

        const oppId = isMeP1 ? c.challengedId : c.challengerId;
        addDoc(collection(db, "users", oppId, "notifications"), {
          type: "challenge_push",
          content: `⚔️ خصمك ${myName} يتقدّم بثبات! لقد حقق ${myNewProgress} دقيقة تركيز فعلي في النزال!`,
          read: false,
          timestamp: serverTimestamp(),
        }).catch(() => {});
      }

      // 2. Check if we just took the lead
      if (oldMyProgress <= oppProgress && myNewProgress > oppProgress && oppProgress > 0) {
        addRoomMessage(stationId, {
          text: `🔥 الصدارة تتغير! لقد انتزع ${myName} القيادة في نزال التركيز بـ ${myNewProgress} دقيقة مقابل ${oppProgress} دقيقة لـ ${oppName}!`,
          userId: "system",
          userName: "نظام التحديات",
          userPhoto: "",
          timestamp: serverTimestamp(),
          type: "text",
        }).catch((e) => console.error("Failed to add lead change msg:", e));

        const oppId = isMeP1 ? c.challengedId : c.challengerId;
        addDoc(collection(db, "users", oppId, "notifications"), {
          type: "challenge_push",
          content: `🔥 لقد انتزع ${myName} الصدارة في نزال التركيز بـ ${myNewProgress} دقيقة محققة!`,
          read: false,
          timestamp: serverTimestamp(),
        }).catch(() => {});
      }
    },
    [stationId, shared]
  );

  return {
    challengeData,
    setChallengeData,
    checkChallengeCompletion,
    creditFocusToActiveChallenges,
    notifyChallengeMilestones,
  };
}