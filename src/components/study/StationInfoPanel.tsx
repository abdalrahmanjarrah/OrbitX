import React, { useEffect, useRef } from "react";
import { motion } from "motion/react";
import { Crown, Info, Link2, LogOut, MonitorPlay, Shield, Timer, Users, X, Zap } from "lucide-react";
import { cn } from "../../lib/utils";
import { useLanguage } from "../../context/LanguageContext";
import { Room, UserData } from "../../shared";

export interface StationInfoPanelProps {
  room: Room;
  participantsData: UserData[];
  currentUserId: string;
  onClose: () => void;
  onSelectUser: (id: string) => void;
  onCopyStationLink?: () => void;
}

const HOW_IT_WORKS = [
  {
    icon: Timer,
    ar: "النقاط: كل دقيقة تركيز كاملة = +1 XP يمنحها السيرفر (لا تُحسب من جهازك). الدقائق الجزئية تُسوّى عند نهاية الجولة أو خروجك",
    en: "XP: each completed focus minute earns +1 XP granted by the server (never counted on your device). Partial minutes settle when the round ends or you leave",
  },
  {
    icon: Users,
    ar: "الحضور: جهازك يرسل نبضة كل 20 ثانية. إذا توقفت دقيقتين كاملتين (أغلقت الموقع أو انقطع النت) تُزال من الأعضاء تلقائيًا — هذا هو «الحذف الشبحي»",
    en: "Presence: your device sends a heartbeat every 20s. If it stops for 2 full minutes (tab closed / connection lost) you are removed from members automatically — the “ghost” cleanup",
  },
  {
    icon: Zap,
    ar: "الجولة: القائد يبدأ التركيز والعدّاد ينقص عند الجميع. بنهايته تنتقل المحطة لاستراحة (بدون نقاط)، وبنهاية الاستراحة ترجع «جاهزة» والقائد يبدأ الجولة التالية. إذا غاب القائد يتولى الانتقال أول الأعضاء أبجديًا بعد ثوانٍ حتى لا تعلق المحطة",
    en: "Rounds: the host starts focus and the countdown runs for everyone. At zero the station moves to break (no XP), then back to ready for the host to start the next round. If the host is gone, the first member alphabetically heals the transition after a few seconds",
  },
  {
    icon: Shield,
    ar: "إثبات الانتباه: أثناء التركيز (بعد أول 10 دقائق) تظهر نوافذ تأكيد عشوائية — رد خلال 60 ثانية، وإلا مهلة أخيرة 15 ثانية، وبعدها تُخرَج تلقائيًا ونقاطك المسجلة محفوظة",
    en: "Attention checks: during focus (after the first 10 minutes) random confirmations appear — answer within 60s, or a final 15s grace, then you are exited with your earned XP kept",
  },
  {
    icon: MonitorPlay,
    ar: "«أُشاهد حصة»: نقاط تركيزك تستمر، والتبديل لتبويب الدرس ما يُحسب تشتتًا (لا خصم نقاط ولا تحذير). بنزالات أخرى تُحجز دقائقك حتى ترد على رمز النبض. نوافذ إثبات الانتباه قد تظهر كالمعتاد",
    en: "Watching a lesson: your focus XP keeps flowing and switching to the lesson tab isn't treated as distraction (no XP drain, no warning). Minutes in other duels are held until you answer a pulse code. Attention checks may still appear as usual",
  },
  {
    icon: LogOut,
    ar: "الخروج: نقاطك الممنوحة تبقى بحسابك، واسمك يُزال من الأعضاء فورًا. والقائد: إذا غادر أو غاب، تنتقل القيادة تلقائيًا لأول نائب/عضو متبقٍّ",
    en: "Leaving: earned XP stays in your account and your name is removed from members at once. Leadership: if the host leaves or vanishes, it passes automatically to the first remaining deputy/member",
  },
];

function memberInitials(name: string): string {
  return (name || "ر").trim().slice(0, 1);
}

export default function StationInfoPanel({
  room,
  participantsData,
  currentUserId,
  onClose,
  onSelectUser,
  onCopyStationLink,
}: StationInfoPanelProps) {
  const { isAr } = useLanguage();
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    closeButtonRef.current?.focus();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const hostId = room.hostId || room.creatorId;
  const creatorName =
    participantsData.find((p) => p.uid === room.creatorId)?.displayName ??
    (room as any).creatorName ??
    "—";
  const leaderName =
    participantsData.find((p) => p.uid === hostId)?.displayName ?? creatorName;
  const stationKind = room.isChallenge
    ? isAr
      ? "تحدي"
      : "Challenge"
    : room.isPrivate
      ? isAr
        ? "خاصة (بالدعوة)"
        : "Private (invite)"
      : isAr
        ? "عامة"
        : "Public";
  const statusText =
    room.timerStatus === "focus"
      ? isAr
        ? "التركيز مستمر"
        : "Focusing"
      : room.timerStatus === "break"
        ? isAr
          ? "استراحة"
          : "On break"
        : isAr
          ? "المحطة جاهزة"
          : "Ready";
  const members = participantsData
    .filter((p) => p && p.uid)
    .map((p) => ({ ...p, displayName: p.displayName || "رائد فضاء" }));

  return (
    <>
      <button
        type="button"
        aria-label={isAr ? "إغلاق معلومات المحطة" : "Close station info"}
        onClick={onClose}
        className="fixed inset-0 z-[75] bg-black/50 backdrop-blur-sm cursor-default"
      />
      <motion.aside
        role="dialog"
        aria-label={isAr ? "معلومات المحطة" : "Station info"}
        initial={{ opacity: 0, x: isAr ? 60 : -60 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: isAr ? 60 : -60 }}
        transition={{ type: "spring", damping: 28, stiffness: 260 }}
        className="fixed inset-y-0 start-0 z-[80] w-[min(22rem,92vw)] bg-[#0c0c16]/95 backdrop-blur-xl border-e border-white/10 shadow-2xl flex flex-col"
      >
        <div className="flex items-center justify-between gap-3 p-4 border-b border-white/5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Info size={18} className="text-indigo-400 shrink-0" />
            <h2 className="font-black text-white text-base truncate">
              {isAr ? "معلومات المحطة" : "Station info"}
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={isAr ? "إغلاق" : "Close"}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-gray-400 hover:text-white hover:bg-white/5 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-6">
          <section className="grid grid-cols-2 gap-2 text-center">
            <div className="rounded-2xl border border-white/5 bg-white/[0.02] px-3 py-3">
              <p className="text-[10px] font-bold text-gray-500">{isAr ? "النوع" : "Type"}</p>
              <p className="text-sm font-black text-white mt-1">{stationKind}</p>
            </div>
            <div className="rounded-2xl border border-white/5 bg-white/[0.02] px-3 py-3">
              <p className="text-[10px] font-bold text-gray-500">{isAr ? "الحالة" : "Status"}</p>
              <p className="text-sm font-black text-white mt-1">{statusText}</p>
            </div>
            <div className="rounded-2xl border border-white/5 bg-white/[0.02] px-3 py-3">
              <p className="text-[10px] font-bold text-gray-500">{isAr ? "المنشئ" : "Host"}</p>
              <p className="text-sm font-black text-white mt-1 truncate">{creatorName}</p>
            </div>
            <div className="rounded-2xl border border-white/5 bg-white/[0.02] px-3 py-3">
              <p className="text-[10px] font-bold text-gray-500">{isAr ? "الأعضاء" : "Members"}</p>
              <p className="text-sm font-black text-white mt-1">
                {(room.participants || []).length}/{room.maxParticipants || 5}
              </p>
            </div>
          </section>

          <div className="flex items-center gap-2 rounded-2xl border border-amber-400/20 bg-amber-400/5 px-3 py-2.5">
            <Crown size={16} className="text-yellow-400 shrink-0" />
            <span className="text-xs text-gray-300">
              {isAr ? "القائد الحالي: " : "Current host: "}
              <span className="font-black text-white">{leaderName}</span>
              {hostId === currentUserId && (
                <span className="text-amber-300 font-bold">
                  {" "}
                  ({isAr ? "أنت" : "you"})
                </span>
              )}
            </span>
          </div>

          {onCopyStationLink && (
            <button
              type="button"
              onClick={onCopyStationLink}
              className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-200 text-sm font-black transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <Link2 size={16} />
              {isAr ? "نسخ رابط المحطة" : "Copy station link"}
            </button>
          )}

          <section>
            <h3 className="flex items-center gap-2 text-sm font-black text-white mb-3">
              <Users size={16} className="text-indigo-400" />
              {isAr ? "كيف بيشتغل النظام؟" : "How does it work?"}
            </h3>
            <ul className="space-y-2">
              {HOW_IT_WORKS.map((row) => (
                <li
                  key={row.ar}
                  className="flex items-start gap-3 rounded-2xl border border-white/5 bg-white/[0.02] px-3 py-2.5"
                >
                  <row.icon size={16} className="text-indigo-300 shrink-0 mt-0.5" />
                  <span className="text-xs leading-relaxed text-gray-300">
                    {isAr ? row.ar : row.en}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h3 className="flex items-center gap-2 text-sm font-black text-white mb-3">
              <Users size={16} className="text-indigo-400" />
              {isAr ? "الأعضاء" : "Members"}
            </h3>
            {members.length === 0 ? (
              <p className="text-xs text-gray-500">
                {isAr ? "لا أعضاء ظاهرين بعد." : "No members visible yet."}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {members.map((member) => (
                  <li key={member.uid}>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSelectUser(member.uid);
                      }}
                      className="w-full min-h-[44px] flex items-center gap-3 rounded-2xl px-3 py-2 text-start hover:bg-white/5 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {member.photoURL ? (
                        <img
                          src={member.photoURL}
                          alt=""
                          className="w-9 h-9 rounded-full object-cover border border-white/10 shrink-0"
                        />
                      ) : (
                        <span className="w-9 h-9 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 flex items-center justify-center text-sm font-black shrink-0">
                          {memberInitials(member.displayName)}
                        </span>
                      )}
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-bold text-white truncate">
                          {member.displayName}
                        </span>
                        <span className="block text-[11px] text-gray-500">
                          {member.uid === currentUserId
                            ? isAr
                              ? "أنت"
                              : "You"
                            : member.uid === hostId
                              ? isAr
                                ? "القائد"
                                : "Host"
                              : isAr
                                ? "عضو بالمحطة"
                                : "Station member"}
                        </span>
                      </span>
                      {member.uid === hostId && (
                        <Crown size={16} className="text-yellow-400 shrink-0" />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </motion.aside>
    </>
  );
}
