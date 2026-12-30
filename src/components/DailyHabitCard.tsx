import React, { useEffect, useRef, useState } from "react";
import { Flame, Gift } from "lucide-react";
import { cn } from "../lib/utils";
import { showToast } from "../lib/cosmicUI";
import { claimDailyReward } from "../lib/streak";
import { callRpc } from "../supabaseAdapter";
import type { UserData } from "../shared";

export function DailyHabitCard({ user, bare = false }: { user: UserData; bare?: boolean }) {
  const [info, setInfo] = useState<{
    streak: number;
    rewardDue: boolean;
  } | null>(null);
  const [claiming, setClaiming] = useState(false);
  const mountedRef = useRef(true);

  const streak = info?.streak ?? user.streak ?? 0;
  // Hidden until the server verdict arrives; shown only when it says due.
  const rewardDue = info?.rewardDue ?? false;

  useEffect(() => {
    let mounted = true;
    // The server is the only source of truth: no client-side streak write
    // that a stale cache could repeat on every refresh.
    const refresh = () =>
      callRpc("get_daily_status", {})
        .then((res: any) => {
          if (!mounted || !res?.success || !res.data) return;
          setInfo({
            streak: Number(res.data.streak) || 0,
            rewardDue: !res.data.claimedToday,
          });
        })
        .catch(() => {});
    refresh();
    return () => {
      mounted = false;
    };
  }, [user.uid]);

  const handleClaim = async () => {
    if (claiming || !user.uid) return;
    setClaiming(true);
    const ok = await claimDailyReward(user);
    setClaiming(false);
    if (ok) {
      // Re-read the server verdict, don't just trust the click.
      callRpc("get_daily_status", {})
        .then((res: any) => {
          if (!mountedRef.current || !res?.data) return;
          setInfo({
            streak: Number(res.data.streak) || 0,
            rewardDue: !res.data.claimedToday,
          });
        })
        .catch(() => setInfo((s) => (s ? { ...s, rewardDue: false } : s)));
      showToast("🎁 مكافأة اليوم: +15 XP وصلت لحسابك!", "success");
    } else {
      callRpc("get_daily_status", {}).then((res: any) => {
        if (mountedRef.current && res?.data) {
          setInfo({
            streak: Number(res.data.streak) || 0,
            rewardDue: !res.data.claimedToday,
          });
        }
      }).catch(() => {});
      showToast("ما انصرفت المكافأة — جرب بعد شوية", "error");
    }
  };

  return (
    <div className={bare
      ? "flex flex-col justify-center relative group"
      : "flex flex-col justify-center px-6 py-4 rounded-3xl bg-space-dark/60 backdrop-blur-md border border-white/5 relative overflow-hidden group min-w-[12.5rem]"}>
      <div className="absolute inset-0 bg-gradient-to-tr from-orange-500/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />
      <span className="text-gray-400 text-xs font-bold uppercase tracking-widest mb-1 flex items-center gap-2">
        <Flame size={12} className="text-orange-400" /> سلسلة الأيام
      </span>
      <div className="text-3xl font-black text-white">
        {streak}
        <span className="text-xs font-semibold text-gray-500 mr-1">
          {streak === 1 ? "يوم" : "أيام متتالية"}
        </span>
      </div>
      <p className="text-sm text-gray-400 leading-relaxed mt-1.5">
        كل يوم تركّز = +1 في السلسلة. فاتك يوم؟ ترجع من الأول.
      </p>
      {rewardDue ? (
        <button
          onClick={handleClaim}
          disabled={claiming}
          className={cn(
            "mt-3 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-black transition-all",
            "bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-[#101223]",
            "shadow-[0_0_20px_rgba(245,158,11,0.35)] disabled:opacity-50 disabled:cursor-not-allowed",
          )}
        >
          <Gift size={14} />
          {claiming ? "..." : "استلم مكافأة اليوم +15 XP"}
        </button>
      ) : (
        <div className="mt-3 text-[11px] font-bold text-emerald-400/90 flex items-center gap-1.5">
          <Gift size={12} /> استلمت مكافأة اليوم ✓
        </div>
      )}
    </div>
  );
}
