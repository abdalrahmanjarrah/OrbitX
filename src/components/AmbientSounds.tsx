import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  CloudLightning,
  CloudRain,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Upload,
  Volume2,
  Waves,
  Wind,
  X,
} from "lucide-react";
import { useLanguage } from "../context/LanguageContext";
import { showToast } from "../lib/cosmicUI";

// Ambient focus sounds: real field recordings (Wikimedia Commons,
// streamed loops) each with a play toggle, plus per-sound custom
// uploads — your own recording survives reloads up to the browser
// storage limit (data URL ≤ 4 MB), bigger files play for this
// session only via object URL.

interface SoundDef {
  id: string;
  ar: string;
  en: string;
  Icon: typeof CloudRain;
  src: string;
}

const SOUNDS: SoundDef[] = [
  {
    id: "rain",
    ar: "مطر",
    en: "Rain",
    Icon: CloudRain,
    src: "https://upload.wikimedia.org/wikipedia/commons/4/41/Rain_against_the_window.ogg",
  },
  {
    id: "sea",
    ar: "بحر",
    en: "Sea",
    Icon: Waves,
    src: "https://upload.wikimedia.org/wikipedia/commons/8/84/Sea_waves.wav",
  },
  {
    id: "fire",
    ar: "نار",
    en: "Fireplace",
    Icon: Flame,
    src: "https://upload.wikimedia.org/wikipedia/commons/8/80/Bones_breaking_wood_fire_ice_crackling.ogg",
  },
  {
    id: "thunder",
    ar: "رعد",
    en: "Thunderstorm",
    Icon: CloudLightning,
    src: "https://upload.wikimedia.org/wikipedia/commons/2/27/Uetersen_Regen_und_Gewitter_01.ogg",
  },
  {
    id: "wind",
    ar: "رياح",
    en: "Wind",
    Icon: Wind,
    src: "https://upload.wikimedia.org/wikipedia/commons/0/0e/Gentle_breeze_and_birds_singing.ogg",
  },
];

const CUSTOM_KEY_PREFIX = "orbitx-ambient-custom-";
const CUSTOM_PERSIST_MAX_BYTES = 4 * 1024 * 1024;

const loadCustomSrc = (id: string): string | null => {
  try {
    return localStorage.getItem(CUSTOM_KEY_PREFIX + id);
  } catch {
    return null;
  }
};

export default function AmbientSounds() {
  const { isAr } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [activeIds, setActiveIds] = useState<string[]>([]);
  const [volume, setVolume] = useState(0.8);
  const [customSrcs, setCustomSrcs] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const s of SOUNDS) {
      const saved = loadCustomSrc(s.id);
      if (saved) out[s.id] = saved;
    }
    return out;
  });
  const audioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSoundRef = useRef<string | null>(null);

  const effectiveSrc = (def: SoundDef) => customSrcs[def.id] || def.src;

  useEffect(() => {
    audioRefs.current.forEach((el) => {
      el.volume = volume;
    });
  }, [volume]);

  useEffect(() => {
    const audios = audioRefs.current;
    return () => {
      audios.forEach((el) => {
        el.pause();
        el.removeAttribute("src");
        el.load();
      });
    };
  }, []);

  const toggleSound = async (def: SoundDef) => {
    const el = audioRefs.current.get(def.id);
    if (!el) return;
    if (activeIds.includes(def.id)) {
      el.pause();
      setActiveIds((prev) => prev.filter((id) => id !== def.id));
      return;
    }
    const src = effectiveSrc(def);
    if (el.dataset.src !== src) {
      el.src = src;
      el.dataset.src = src;
    }
    el.volume = volume;
    try {
      await el.play();
      setActiveIds((prev) => [...prev, def.id]);
    } catch {
      showToast(isAr ? "تعذّر تشغيل الصوت." : "Couldn't play the sound.", "error");
    }
  };

  const handleCustomFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const soundId = pendingSoundRef.current;
    e.target.value = "";
    if (!file || !soundId) return;
    if (!file.type.startsWith("audio/")) {
      showToast(isAr ? "الرجاء اختيار ملف صوتي." : "Please choose an audio file.", "warning");
      return;
    }
    const applySrc = (src: string) => {
      setCustomSrcs((prev) => ({ ...prev, [soundId]: src }));
      const el = audioRefs.current.get(soundId);
      if (el && activeIds.includes(soundId)) {
        el.src = src;
        el.dataset.src = src;
        void el.play().catch(() => {});
      }
    };
    if (file.size <= CUSTOM_PERSIST_MAX_BYTES) {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || "");
        try {
          localStorage.setItem(CUSTOM_KEY_PREFIX + soundId, dataUrl);
        } catch {
          // Storage full/blocked: still usable this session via the map.
        }
        applySrc(dataUrl);
      };
      reader.readAsDataURL(file);
    } else {
      applySrc(URL.createObjectURL(file));
      showToast(
        isAr
          ? "الملف كبير — سيعمل هذه الجلسة فقط ولن يُحفظ."
          : "Large file — plays this session only, won't be saved.",
        "info",
      );
    }
  };

  const resetCustom = (def: SoundDef) => {
    try {
      localStorage.removeItem(CUSTOM_KEY_PREFIX + def.id);
    } catch {}
    setCustomSrcs((prev) => {
      const next = { ...prev };
      delete next[def.id];
      return next;
    });
    const el = audioRefs.current.get(def.id);
    if (el && activeIds.includes(def.id)) {
      el.src = def.src;
      el.dataset.src = def.src;
      void el.play().catch(() => {});
    }
  };

  const pickCustom = (id: string) => {
    pendingSoundRef.current = id;
    fileInputRef.current?.click();
  };

  const anyActive = activeIds.length > 0;

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        title={isAr ? "أصوات طبيعية" : "Ambient sounds"}
        aria-label={isAr ? "أصوات طبيعية" : "Ambient sounds"}
        aria-expanded={isOpen}
        className={
          "fixed bottom-40 ltr:left-6 rtl:right-6 z-40 w-12 h-12 rounded-full flex items-center justify-center transition-all shadow-xl " +
          (isOpen
            ? "bg-teal-600 text-white shadow-teal-900/50"
            : "bg-space-dark border border-white/10 hover:bg-white/5 shadow-black/50")
        }
      >
        <Waves
          size={20}
          className={isOpen ? "" : "text-teal-400 drop-shadow-[0_0_8px_rgba(45,212,191,0.6)]"}
        />
        {anyActive && !isOpen && (
          <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-teal-400 animate-[pulse_1.5s_ease-in-out_infinite] shadow-[0_0_8px_rgba(45,212,191,0.8)] border-2 border-[#0a0b16]" />
        )}
      </button>

      {/* Hidden loop players, one per sound */}
      {SOUNDS.map((def) => (
        <audio
          key={def.id}
          ref={(el) => {
            if (el) audioRefs.current.set(def.id, el);
            else audioRefs.current.delete(def.id);
          }}
          loop
          preload="none"
        />
      ))}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={handleCustomFile}
        aria-hidden="true"
        tabIndex={-1}
      />

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, x: -20 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.9, x: -20 }}
            className="fixed bottom-[13.5rem] ltr:left-6 rtl:right-6 z-50 w-72 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-230px)] overflow-y-auto custom-scrollbar bg-gradient-to-br from-[#0c0c16]/95 to-[#050510]/95 border border-white/10 rounded-2xl backdrop-blur-xl shadow-2xl shadow-teal-900/40"
            role="dialog"
            aria-label={isAr ? "أصوات طبيعية" : "Ambient sounds"}
          >
            <div className="px-3 py-2.5 border-b border-white/5 flex items-center justify-between bg-space-dark/80 sticky top-0">
              <div className="flex items-center gap-2">
                <Waves size={18} className="text-teal-400" />
                <h3 className="font-bold text-sm text-white">
                  {isAr ? "أصوات طبيعية" : "Ambient sounds"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label={isAr ? "إغلاق" : "Close"}
                className="text-gray-400 hover:text-white transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3 space-y-1.5">
              {SOUNDS.map((def) => {
                const active = activeIds.includes(def.id);
                const hasCustom = !!customSrcs[def.id];
                return (
                  <div
                    key={def.id}
                    className={
                      "flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-colors " +
                      (active
                        ? "border-teal-400/30 bg-teal-400/10"
                        : "border-white/5 bg-white/[0.02]")
                    }
                  >
                    <span className="flex items-center gap-2 text-sm font-bold text-gray-200">
                      <def.Icon size={16} className={active ? "text-teal-300" : "text-gray-400"} />
                      {isAr ? def.ar : def.en}
                      {hasCustom && (
                        <span className="text-[9px] font-black bg-teal-500/20 text-teal-300 border border-teal-400/30 rounded-full px-1.5 py-0.5">
                          {isAr ? "صوتك" : "Yours"}
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {hasCustom && (
                        <button
                          type="button"
                          onClick={() => resetCustom(def)}
                          title={isAr ? "استرجاع الصوت الافتراضي" : "Restore default sound"}
                          aria-label={isAr ? "استرجاع الصوت الافتراضي" : "Restore default sound"}
                          className="w-9 h-9 rounded-full flex items-center justify-center text-gray-400 hover:text-white hover:bg-white/10 border border-white/10 transition-all active:scale-95"
                        >
                          <RotateCcw size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => pickCustom(def.id)}
                        title={isAr ? "اختر ملفك الصوتي لهذا الصوت" : "Choose your own file for this sound"}
                        aria-label={isAr ? "اختر ملفك الصوتي" : "Choose your audio file"}
                        className="w-9 h-9 rounded-full flex items-center justify-center text-gray-400 hover:text-teal-300 hover:bg-teal-400/10 border border-white/10 transition-all active:scale-95"
                      >
                        <Upload size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSound(def)}
                        aria-label={active ? (isAr ? "إيقاف" : "Stop") : isAr ? "تشغيل" : "Play"}
                        aria-pressed={active}
                        className={
                          "w-9 h-9 rounded-full flex items-center justify-center transition-all active:scale-95 shrink-0 " +
                          (active
                            ? "bg-teal-500 text-white shadow-lg shadow-teal-500/30"
                            : "bg-white/5 text-gray-300 hover:bg-white/10 border border-white/10")
                        }
                      >
                        {active ? <Pause size={15} /> : <Play size={15} className="ml-0.5 rtl:mr-0.5" />}
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="px-4 pb-1 pt-1 flex items-center gap-3">
              <Volume2 size={16} className="text-gray-500 shrink-0" />
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={volume}
                onChange={(e) => setVolume(parseFloat(e.target.value))}
                className="flex-1 h-1.5 bg-white/10 rounded-full appearance-none cursor-pointer accent-teal-400"
                aria-label={isAr ? "مستوى الصوت" : "Volume"}
              />
            </div>
            <p className="px-4 pb-3 pt-1 text-[9px] text-gray-600">
              {isAr
                ? "التسجيلات الافتراضية من Wikimedia Commons — أو ارفع ملفك الصوتي بنفسك من زر الرفع."
                : "Default recordings from Wikimedia Commons — or upload your own file with the upload button."}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
