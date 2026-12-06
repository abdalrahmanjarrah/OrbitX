import { useState, useEffect, useRef, useCallback } from "react";
import type { MutableRefObject } from "react";
import { serverTimestamp } from "firebase/firestore";
import { auth, handleFirestoreError, OperationType } from "../firebase";
import { showToast } from "./cosmicUI";
import { Message, Room, UserData } from "../shared";
import { classifyStationMessage, isFocusRound } from "./sessionCore";
import { addRoomMessage, typingCollection, latestMessagesQuery } from "./stationRepo";
import { safeOnSnapshot } from "./safeSnapshot";

// Shared mutable refs owned by the engine orchestrator but read/written by the
// chat subsystem (same objects, same identity — behavior is preserved).
export interface SessionChatShared {
  userRef: MutableRefObject<UserData>;
  roomSnapshotRef: MutableRefObject<Room | null>;
  isExitingRef: MutableRefObject<boolean>;
}

export type StationAlert = { id: string; text: string; type: "distraction" | "presence" };

// Chat subsystem: live messages + typing indicators + presence/distraction
// alert banners. Completely self-contained: the engine only receives the
// resulting state and the send-message action.
export function useSessionChat(
  stationId: string,
  user: UserData,
  isHost: boolean,
  shared: SessionChatShared,
  isSpectator = false
) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [typingMap, setTypingMap] = useState<Record<string, { name: string; time: number }>>({});
  const [newMessage, setNewMessage] = useState("");
  const [activeAlerts, setActiveAlerts] = useState<StationAlert[]>([]);

  const unsubTypingRef = useRef<(() => void) | null>(null);
  const unsubMessagesRef = useRef<(() => void) | null>(null);
  const lastMessageTime = useRef<number>(0);

  // The engine recreates the shared wrapper object on every render. The refs
  // inside it are the stable identities, so subscriptions depend on those
  // instead of the wrapper — otherwise every render tears down and re-creates
  // both listeners (each snapshot then triggers another render, forever).
  const { userRef, roomSnapshotRef, isExitingRef } = shared;

  // Alert auto-dismiss timers: each alert removes itself after a few seconds
  // so joined/left banners never pile up on top of each other.
  const alertDismissTimersRef = useRef<Map<string, NodeJS.Timeout>>(new Map());

  useEffect(() => {
    if (!auth.currentUser) return;

    // Spectators never open the chat: skip both subscriptions entirely so
    // station messages are not even loaded for them.
    if (isSpectator) {
      setMessages([]);
      setTypingMap({});
      setActiveAlerts([]);
      return;
    }

    // Clear previous station's chat immediately on switch: without this,
    // the old messages stay on screen until the new station's first
    // snapshot arrives, looking like the old chat leaked into the new room.
    setMessages([]);
    setTypingMap({});
    setActiveAlerts([]);

    // Live Typing subscription
    if (unsubTypingRef.current) {
      unsubTypingRef.current();
      unsubTypingRef.current = null;
    }
    unsubTypingRef.current = safeOnSnapshot(
      typingCollection(stationId),
      (snap) => {
        const newMap: Record<string, { name: string; time: number }> = {};
        snap.docs.forEach((d: any) => {
          if (d.id !== userRef.current.uid) {
            newMap[d.id] = d.data() as { name: string; time: number };
          }
        });
        setTypingMap(newMap);
      },
      undefined,
      `rooms/${stationId}/typing`
    );

    const typingInterval = setInterval(() => {
      setTypingMap((m) => {
        let changed = false;
        const next = { ...m };
        const now = Date.now();
        for (const k in next) {
          if (now - next[k].time > 12000) {
            delete next[k];
            changed = true;
          }
        }
        return changed ? next : m;
      });
    }, 2000);

    // Messages Subscription
    const messagesQuery = latestMessagesQuery(stationId);
    let initialLoadMsgs = true;
    if (unsubMessagesRef.current) {
      unsubMessagesRef.current();
      unsubMessagesRef.current = null;
    }
    unsubMessagesRef.current = safeOnSnapshot(
      messagesQuery,
      (snapshot) => {
        let msgs = snapshot.docs.map(
          (doc: any) => ({ id: doc.id, ...doc.data() }) as Message
        );
        msgs = msgs.reverse();
        setMessages(msgs);

        snapshot.docChanges().forEach((change: any) => {
          if (change.type === "added" && !initialLoadMsgs) {
            const msg = change.doc.data();
            const kind = classifyStationMessage(msg);
            if (kind) {
              const id = change.doc.id;
              // Cap concurrent banners so the alert strip never floods:
              // keep only the newest 3, dropping the oldest.
              setActiveAlerts((prev) => {
                const deduped = prev.filter((a) => a.id !== id);
                const next = [...deduped, { id, text: msg.text, type: kind }];
                return next.slice(-3);
              });
              // Auto-dismiss: distraction warnings linger a bit longer.
              const lifetime = kind === "distraction" ? 8000 : 5000;
              const existingTimer = alertDismissTimersRef.current.get(id);
              if (existingTimer) clearTimeout(existingTimer);
              const timer = setTimeout(() => {
                setActiveAlerts((prev) => prev.filter((a) => a.id !== id));
                alertDismissTimersRef.current.delete(id);
              }, lifetime);
              alertDismissTimersRef.current.set(id, timer);
            }
          }
        });
        initialLoadMsgs = false;
      },
      (e) => {
        if (!isExitingRef.current) {
          handleFirestoreError(e, OperationType.GET, `rooms/${stationId}/messages`);
        }
      },
      `rooms/${stationId}/messages`
    );

    return () => {
      if (unsubTypingRef.current) {
        unsubTypingRef.current();
        unsubTypingRef.current = null;
      }
      if (unsubMessagesRef.current) {
        unsubMessagesRef.current();
        unsubMessagesRef.current = null;
      }
      clearInterval(typingInterval);

      alertDismissTimersRef.current.forEach((timer) => clearTimeout(timer));
      alertDismissTimersRef.current.clear();
    };
  }, [stationId, user.uid, userRef, roomSnapshotRef, isExitingRef, isSpectator]);

  const handleSendMessage = useCallback(async (customText?: string) => {
    const textToSend = typeof customText === "string" ? customText : newMessage;
    if (!textToSend.trim()) return false;
    if (textToSend.length > 500) {
      showToast("الرسالة طويلة جداً! الحد الأقصى هو 500 حرف.", "warning");
      return false;
    }
    if (roomSnapshotRef.current?.isChatLocked && !isHost) {
      showToast("الدردشة مغلقة من قبل المشرف.", "warning");
      return false;
    }

    if (isFocusRound(roomSnapshotRef.current?.timerStatus)) {
      const now = Date.now();
      if (now - lastMessageTime.current < 5 * 60 * 1000) {
        const remainingMinutes = Math.ceil((5 * 60 * 1000 - (now - lastMessageTime.current)) / 60000);
        showToast(`التايمر يعمل بوضع الدراسة! يمكنك إرسال رسالة واحدة فقط كل 5 دقائق. يرجى الانتظار ${remainingMinutes} دقيقة.`, "warning");
        return false;
      }
      lastMessageTime.current = now;
    }

    if (typeof window !== "undefined" && (window as any).__firestoreQuotaExceeded) {
      // Robust client fallback: simulate adding the message locally so the room interface doesn't freeze
      const simulatedMsg = {
        id: "offline_" + Math.random().toString(36).substring(7),
        text: textToSend,
        userId: userRef.current.uid,
        userName: userRef.current.displayName,
        userPhoto: userRef.current.photoURL,
        timestamp: { toDate: () => new Date() }, // Mock Firestore timestamp object
        type: "text" as const,
        simulated: true,
      };
      setMessages((prev) => [...prev, simulatedMsg] as any);
      if (typeof customText !== "string") {
        setNewMessage("");
      }
      return true;
    }

    try {
      await addRoomMessage(stationId, {
        text: textToSend,
        userId: userRef.current.uid,
        userName: userRef.current.displayName,
        userPhoto: userRef.current.photoURL,
        timestamp: serverTimestamp(),
        type: "text",
      });
      if (typeof customText !== "string") {
        setNewMessage("");
      }
      return true;
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, `rooms/${stationId}/messages`);
      // Fallback locally even if write failed dynamically mid-flight
      const simulatedMsg = {
        id: "offline_err_" + Math.random().toString(36).substring(7),
        text: textToSend,
        userId: userRef.current.uid,
        userName: userRef.current.displayName,
        userPhoto: userRef.current.photoURL,
        timestamp: { toDate: () => new Date() },
        type: "text" as const,
        simulated: true,
      };
      setMessages((prev) => [...prev, simulatedMsg] as any);
      if (typeof customText !== "string") {
        setNewMessage("");
      }
      return true;
    }
  }, [stationId, isHost, newMessage, userRef, roomSnapshotRef]);

  return {
    messages,
    typingMap,
    newMessage,
    setNewMessage,
    activeAlerts,
    setActiveAlerts,
    handleSendMessage,
  };
}