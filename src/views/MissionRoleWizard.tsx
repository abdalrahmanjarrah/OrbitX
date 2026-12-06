import React, { useState, useEffect, useRef } from "react";
import { motion } from "motion/react";
import { Sparkles, Rocket, Trophy, X } from "lucide-react";
import { doc, updateDoc } from "firebase/firestore";
import { db } from "../firebase";
import { UserData } from "../shared";
import { playSound } from "../lib/sound";
import { useLanguage } from "../context/LanguageContext";

interface MissionRoleWizardProps {
  user: UserData;
  onComplete: (updatedData: Partial<UserData>) => void;
}

const WIZARD_TITLE_ID = "mission-role-wizard-title";
const SPECIALIZATION_ID = "mission-role-specialization";

export default function MissionRoleWizard({ user, onComplete }: MissionRoleWizardProps) {
  const { isAr } = useLanguage();
  const [specialization, setSpecialization] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const completedRef = useRef(false);
  const pressedOutsideRef = useRef(false);

  const isOutsideDialog = (e: PointerEvent, el: HTMLDialogElement) => {
    const r = el.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  const persistWizardDone = () => {
    // Skipping must persist too — otherwise the wizard reappears on the
    // next load because the server still has completedWizard unset.
    if (user?.uid && !(window as any).__firestoreQuotaExceeded) {
      updateDoc(doc(db, "users", user.uid), { completedWizard: true }).catch(
        () => {},
      );
    }
  };

  const closeWizard = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    persistWizardDone();
    onComplete({ completedWizard: true });
    dialogRef.current?.close();
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (!dialog.open) dialog.showModal();

    const handleClose = () => {
      if (completedRef.current) return;
      completedRef.current = true;
      persistWizardDone();
      onComplete({ completedWizard: true });
    };

    const handlePointerDown = (e: PointerEvent) => {
      pressedOutsideRef.current = isOutsideDialog(e, dialog);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutsideRef.current && isOutsideDialog(e, dialog)) dialog.close();
    };

    dialog.addEventListener("close", handleClose);
    dialog.addEventListener("pointerdown", handlePointerDown);
    dialog.addEventListener("pointerup", handlePointerUp);

    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", handlePointerDown);
      dialog.removeEventListener("pointerup", handlePointerUp);
      if (dialog.open) dialog.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    try {
      setIsSubmitting(true);
      playSound("levelup");

      const updatesUser = {
        missionRole: specialization.trim(),
        completedWizard: true,
      };

      if (typeof window !== "undefined" && !(window as any).__firestoreQuotaExceeded) {
        // Update both user and profiles collections to ensure perfect sync
        await updateDoc(doc(db, "users", user.uid), updatesUser);
        await updateDoc(doc(db, "profiles", user.uid), {
          missionRole: specialization.trim(),
          completedWizard: true,
        });
      } else {
        console.warn("[Quota Fallback] Intercepted Firestore update.");
      }

      completedRef.current = true;
      onComplete(updatesUser);
      dialogRef.current?.close();
    } catch (error) {
      console.error("Error setting mission role:", error);
      setErrorMsg(isAr ? "حدث خطأ، حاول مرة ثانية." : "Something went wrong, try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      id="mission-role-wizard"
      dir={isAr ? "rtl" : "ltr"}
      aria-labelledby={WIZARD_TITLE_ID}
      className="w-full max-w-md rounded-3xl border border-indigo-500/25 bg-[#0b0f19] p-6 shadow-2xl shadow-indigo-950/40"
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0, y: 20 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        className="relative rounded-2xl border border-indigo-500/25 bg-[#0b0f19]/95 p-6 md:p-8 overflow-hidden"
      >
        {/* Decorative elements */}
        <div className="absolute top-[-40px] right-[-40px] w-32 h-32 border border-indigo-500/10 rounded-full pointer-events-none" />
        <div className="absolute top-[-30px] right-[-30px] w-3 h-3 bg-indigo-400 rounded-full blur-[1px] pointer-events-none animate-ping" />

        {/* Close / skip control */}
        <button
          type="button"
          onClick={closeWizard}
          disabled={isSubmitting}
          aria-label={isAr ? "إغلاق" : "Close"}
          className="absolute top-4 start-4 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-indigo-500/20 bg-slate-950/60 text-gray-400 transition-colors hover:border-indigo-500/40 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Top Header */}
        <div className="relative z-10 flex flex-col items-center text-center mb-6">
          <div className="w-14 h-14 bg-indigo-500/10 border border-indigo-500/30 rounded-2xl flex items-center justify-center text-indigo-400 shadow-lg shadow-indigo-500/5 mb-4 animate-[bounce_3s_infinite]">
            <Rocket className="w-7 h-7" />
          </div>

          <span className="text-xs font-semibold text-indigo-400 tracking-widest uppercase mb-1">
            {isAr ? "دليل انضمام رواد الفضاء" : "ASTRONAUT INITIATION PROTOCOL"}
          </span>
          <h1 id={WIZARD_TITLE_ID} className="text-2xl font-black text-white font-sans tracking-tight">
            {isAr ? "ما هو تخصصك الفضائي؟" : "What is your cosmic specialization?"}
          </h1>
          <p className="text-sm text-gray-400 mt-2 leading-relaxed font-sans">
            {isAr
              ? "اكتب تخصصك أو شغفك لتمييز هويتك في هذه الرحلة المجريّة العظيمة."
              : "Tell us about your area of expertise or interest to personalize your space mission experience."}
          </p>
        </div>

        <form onSubmit={handleComplete} className="relative z-10 space-y-4">
          <div>
            <label
              htmlFor={SPECIALIZATION_ID}
              className="block text-xs font-bold text-gray-400 mb-2 font-sans flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
              {isAr ? "التخصص أو الهوية المهنية:" : "Cosmic discipline or role:"}
            </label>
            <input
              id={SPECIALIZATION_ID}
              type="text"
              required
              maxLength={40}
              value={specialization}
              onChange={(e) => setSpecialization(e.target.value)}
              placeholder={isAr ? "مثال: مبرمج كونيات، طبيب مجري، مصمم كواكب..." : "e.g., Space Programmer, Quantum Explorer, Planet Designer..."}
              autoFocus
              className="w-full bg-slate-950/60 border border-indigo-500/20 rounded-2xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all text-center font-medium"
            />
          </div>

          <p role="status" aria-live="polite" className="min-h-4 text-xs text-gray-400 text-center">
            {isSubmitting ? (isAr ? "جارٍ الإعداد..." : "Setting up...") : errorMsg}
          </p>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3.5 bg-gradient-to-r from-indigo-600 to-indigo-500 disabled:from-indigo-950/40 disabled:to-indigo-950/40 disabled:text-gray-500 disabled:cursor-not-allowed border disabled:border-indigo-500/5 text-white rounded-2xl font-black text-xs hover:from-indigo-500 hover:to-indigo-400 transition-all shadow-lg shadow-indigo-600/20 flex items-center justify-center gap-2 cursor-pointer mt-2"
          >
            {isSubmitting ? (
              <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <Trophy className="w-4 h-4" />
            )}
            {isAr ? "تأكيد الإقلاع والولوج 🚀" : "Confirm & Launch Protocol"}
          </button>
        </form>
      </motion.div>
    </dialog>
  );
}
