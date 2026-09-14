import { onSnapshot } from "firebase/firestore";
import { auth } from "../firebase";
import { Debugger } from "../firebaseDebug";

// Custom onSnapshot wrapper to prevent unauthenticated read crashes and track active listener counts
export function safeOnSnapshot(
  queryRef: any,
  onNext: (snapshot: any) => void,
  onError?: (error: any) => void,
  pathLabel: string = "unspecified_snapshot"
) {
  if (!auth.currentUser) {
    // Return empty unsubscribe if not authenticated to prevent permission errors
    return () => {};
  }
  let isFirstLoad = true;
  const timerStart = performance.now();
  if (Debugger && Debugger.shouldAllowNewListener && !Debugger.shouldAllowNewListener(pathLabel)) {
    return () => {};
  }
  Debugger.trackListenerStart(pathLabel);

  const unsub = onSnapshot(
    queryRef,
    (snap) => {
      // Record first snapshot RTT latency metric
      if (timerStart > 0 && isFirstLoad) {
        Debugger.logLatency(`snapshot_load[${pathLabel}]`, timerStart, true);
        isFirstLoad = false;
      }
      Debugger.trackOnSnapshotTrigger(pathLabel, (snap as any).docs ? (snap as any).docs.length : 1);
      onNext(snap);
    },
    (e: any) => {
      if (!auth.currentUser) {
        // Ignore errors after signing out or during unmount
        return;
      }
      if (isFirstLoad) {
        Debugger.logLatency(`snapshot_load[${pathLabel}]`, timerStart, false, e?.message || String(e));
        isFirstLoad = false;
      }
      Debugger.logError(`safeOnSnapshot_listener[${pathLabel}]`, e);
      if (onError) {
        onError(e);
      } else {
        console.warn(`[Diagnostics] Intercepted safeOnSnapshot error on ${pathLabel}:`, e);
      }
    }
  );

  return () => {
    unsub();
    Debugger.trackListenerStop(pathLabel);
  };
}