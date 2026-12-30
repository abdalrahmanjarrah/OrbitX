import { useState, useEffect, useCallback, useRef, Suspense } from "react";
import { CheckCircle, Gift } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { getChestState, claimChest, CHEST_CONFIG } from "../lib/timeChests";
import { useLanguage } from "../context/LanguageContext";
import type { UserData } from "../shared";
import { cn } from "../lib/utils";
import { createPortal } from "react-dom";
import { showToast } from "../lib/cosmicUI";
import { TreasureChest3D } from "./TreasureChest3D";

function formatTime(ms: number): string {
  const totalSec = Math.ceil(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

interface TimeChestsProps {
  user: UserData;
}

export function TimeChests({ user }: TimeChestsProps) {
  const { isAr } = useLanguage();
  const [state, setState] = useState(() => getChestState(user));
  const [claiming, setClaiming] = useState<number | null>(null);
  // Claimed XP flies from this card up to the XP bar in the header.
  const [rewardFly, setRewardFly] = useState<{ xp: number; icon: string; fromX: number; fromY: number; toX: number; toY: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // If a claim fails transiently (e.g. offline) while the chest is still
  // ready, we schedule an automatic retry. Server refusals (already claimed /
  // not yet due) refresh the state instead of retrying.
  const [retryQueue, setRetryQueue] = useState<number[]>([]);
  const [retryIn, setRetryIn] = useState(0);
  // Lid-open animation plays first; the actual claim (and with it the next
  // chest's countdown) starts when the animation lands.
  const [opening, setOpening] = useState(false);
  const openingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (openingTimeoutRef.current) clearTimeout(openingTimeoutRef.current);
  }, []);

  useEffect(() => {
    const interval = setInterval(() => setState(getChestState(user)), 1000);
    return () => clearInterval(interval);
  }, [user]);

  const tryClaim = useCallback(async (i: number) => {
    const granted = await claimChest(i, user);
    if (granted > 0) {
      const cardRect = cardRef.current?.getBoundingClientRect();
      const barRect = document.getElementById("orbitx-xp-bar")?.getBoundingClientRect();
      setRewardFly({
        xp: CHEST_CONFIG[i].xp,
        icon: CHEST_CONFIG[i].icon,
        fromX: cardRect ? cardRect.left + cardRect.width / 2 : window.innerWidth / 2,
        fromY: cardRect ? cardRect.top + cardRect.height / 2 : window.innerHeight / 2,
        toX: barRect && barRect.width > 0 ? barRect.left + barRect.width / 2 : window.innerWidth - 70,
        toY: barRect && barRect.height > 0 ? barRect.top + barRect.height / 2 : 36,
      });
      setState(getChestState(user));
      setTimeout(() => setRewardFly(null), 1350);
      return true;
    }
    return false;
  }, [user]);

  const handleClaim = useCallback(async (i: number) => {
    if (claiming !== null) return;
    setClaiming(i);
    const ok = await tryClaim(i);
    if (!ok) {
      // The claim failed, but claimChest syncs the server's verdict locally:
      // if the chest is no longer ready (already claimed / not yet due),
      // there is nothing to retry — the next poll shows the true status.
      const fresh = getChestState(user);
      setState(fresh);
      if (fresh.statuses[i] === "ready") {
        // Still ready server-side: transient failure (offline/RPC hiccup).
        // Queue it and let the countdown below retry it automatically.
        setRetryQueue((q) => (q.includes(i) ? q : [...q, i]));
        setRetryIn(61);
        showToast(
          isAr
            ? "تم تأجيل الصندوق لحظة — سيفتح تلقائياً خلال دقيقة."
            : "Chest deferred — it will open automatically in about a minute.",
          "info",
        );
      }
    }
    setClaiming(null);
  }, [claiming, tryClaim, isAr]);

  const handleOpenChest = useCallback((i: number) => {
    if (claiming !== null || opening) return;
    setOpening(true);
    openingTimeoutRef.current = setTimeout(async () => {
      await handleClaim(i);
      setOpening(false);
    }, 900);
  }, [claiming, opening, handleClaim]);

  // Auto-retry countdown for throttled chests.
  useEffect(() => {
    if (retryQueue.length === 0) return;
    if (retryIn <= 0) {
      const current = retryQueue[0];
      setRetryIn(0);
      tryClaim(current).then((ok) => {
        const fresh = getChestState(user);
        setState(fresh);
        if (ok || fresh.statuses[current] !== "ready") {
          // Paid, or the server says this chest is settled/not due: stop retrying.
          setRetryQueue((q) => q.slice(1));
        } else {
          setRetryIn(61);
        }
      });
      return;
    }
    const timeout = setTimeout(() => setRetryIn((v) => v - 1), 1000);
    return () => clearTimeout(timeout);
  }, [retryQueue, retryIn, tryClaim]);

  const activeReadyIdx = state.statuses.findIndex((s) => s === "ready");
  const retrying = retryQueue.length > 0;

  return (
    <>
    <div ref={cardRef} className="relative rounded-3xl bg-gradient-to-br from-[#0e1025]/90 to-[#141833]/80 backdrop-blur-xl border border-white/5 p-5 overflow-hidden group hover:border-amber-500/30 transition-all">
      <div className="absolute inset-0 bg-gradient-to-tr from-amber-500/10 via-transparent to-fuchsia-500/5 opacity-0 group-hover:opacity-100 transition-opacity" />

      {/* 3D chest — shakes while a chest is ready; opening it starts the
          next chest's countdown (existing cycle logic in lib/timeChests). */}
      <div className={cn("relative h-[190px] mb-3", state.allClaimed && "opacity-60")}>
        <Suspense
          fallback={
            <div className="h-full flex items-center justify-center">
              <Gift size={28} className="text-amber-400 animate-pulse" />
            </div>
          }
        >
          <TreasureChest3D ready={activeReadyIdx >= 0} opening={opening} />
        </Suspense>
        {activeReadyIdx >= 0 && !opening && (
          <button
            type="button"
            aria-label={isAr ? "افتح الصندوق الجاهز" : "Open the ready chest"}
            onClick={() => handleOpenChest(activeReadyIdx)}
            className="absolute inset-0 cursor-pointer"
          />
        )}
      </div>

      <div className="relative text-center">
        {retrying ? (
          <span className="font-bold text-amber-400/90 flex items-center gap-1.5">
            <Gift size={13} className="animate-pulse" />
            {isAr
              ? `يفتح الصندوق المعلّق خلال ${retryIn} ث`
              : `Opening queued chest in ${retryIn}s`}
          </span>
        ) : state.allClaimed ? (
          <span className="font-bold text-emerald-400/80 flex items-center gap-1.5">
            <CheckCircle size={13} />
            {isAr ? "أكملت الدورة! تتجدد بعد 24 ساعة" : "Cycle complete! Resets in 24h"}
          </span>
        ) : (
          <span className="font-black font-mono text-xl text-amber-400 tracking-wider">
            {formatTime(activeReadyIdx >= 0 ? 0 : state.timeUntilNext)}
          </span>
        )}
      </div>

    </div>

    {createPortal(
    <AnimatePresence>
      {rewardFly && (
        <motion.div
          key="xp-fly-to-bar"
          initial={{ x: rewardFly.fromX - 36, y: rewardFly.fromY - 20, opacity: 1, scale: 1 }}
          animate={{ x: rewardFly.toX - 36, y: rewardFly.toY - 20, opacity: [1, 1, 0.85], scale: [1, 1.12, 0.45] }}
          exit={{ opacity: 0 }}
          transition={{ duration: 1.25, ease: "easeInOut" }}
          className="fixed left-0 top-0 z-[120] pointer-events-none"
        >
          <div className="flex items-center gap-1.5 bg-amber-500/25 border border-amber-500/50 rounded-full px-3 py-1.5 backdrop-blur-xl shadow-[0_0_30px_rgba(245,158,11,0.35)]">
            <span className="text-sm leading-none">{rewardFly.icon}</span>
            <span className="text-sm font-black text-amber-300 whitespace-nowrap">+{rewardFly.xp} XP</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
    )}
    </>
  );
}