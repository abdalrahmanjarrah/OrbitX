import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  CloudLightning,
  CloudRain,
  Flame,
  Pause,
  Play,
  Volume2,
  Waves,
  Wind,
  X,
} from "lucide-react";
import { useLanguage } from "../context/LanguageContext";

// Ambient focus sounds (rain / sea / fire / thunder / wind), generated
// procedurally with WebAudio filtered noise — no external audio files
// to host, license, or break. Each sound is a small node graph the
// mixer toggles independently under one master volume.

type StopFn = () => void;

interface SoundDef {
  id: string;
  ar: string;
  en: string;
  Icon: typeof CloudRain;
  build: (ctx: AudioContext, out: GainNode) => StopFn;
}

let cachedWhite: AudioBuffer | null = null;
let cachedBrown: AudioBuffer | null = null;

const noiseBuffer = (ctx: AudioContext, brown: boolean): AudioBuffer => {
  const cached = brown ? cachedBrown : cachedWhite;
  if (cached && cached.sampleRate === ctx.sampleRate) return cached;
  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else {
      d[i] = w;
    }
  }
  if (brown) cachedBrown = buf;
  else cachedWhite = buf;
  return buf;
};

const loopSource = (ctx: AudioContext, buf: AudioBuffer) => {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  return src;
};

const SOUNDS: SoundDef[] = [
  {
    id: "rain",
    ar: "مطر",
    en: "Rain",
    Icon: CloudRain,
    build: (ctx, out) => {
      const src = loopSource(ctx, noiseBuffer(ctx, false));
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 500;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 2400;
      const g = ctx.createGain();
      g.gain.value = 0.5;
      src.connect(hp).connect(lp).connect(g).connect(out);
      src.start();
      return () => {
        src.stop();
        src.disconnect();
      };
    },
  },
  {
    id: "sea",
    ar: "بحر",
    en: "Sea",
    Icon: Waves,
    build: (ctx, out) => {
      const src = loopSource(ctx, noiseBuffer(ctx, false));
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 450;
      const swell = ctx.createGain();
      swell.gain.value = 0.55;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.08;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.3;
      lfo.connect(lfoGain).connect(swell.gain);
      src.connect(lp).connect(swell).connect(out);
      src.start();
      lfo.start();
      return () => {
        src.stop();
        lfo.stop();
        src.disconnect();
        lfo.disconnect();
      };
    },
  },
  {
    id: "fire",
    ar: "نار",
    en: "Fireplace",
    Icon: Flame,
    build: (ctx, out) => {
      const brown = loopSource(ctx, noiseBuffer(ctx, true));
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 280;
      const g = ctx.createGain();
      g.gain.value = 0.8;
      brown.connect(lp).connect(g).connect(out);
      brown.start();

      const white = noiseBuffer(ctx, false);
      let alive = true;
      let timer: number | undefined;
      const crackle = () => {
        if (!alive) return;
        const burst = ctx.createBufferSource();
        burst.buffer = white;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 1200 + Math.random() * 2300;
        bp.Q.value = 1.2;
        const env = ctx.createGain();
        const t = ctx.currentTime;
        const peak = 0.15 + Math.random() * 0.4;
        env.gain.setValueAtTime(peak, t);
        env.gain.exponentialRampToValueAtTime(0.001, t + 0.03 + Math.random() * 0.05);
        burst.connect(bp).connect(env).connect(out);
        burst.start(t, Math.random() * 1.5, 0.12);
        timer = window.setTimeout(crackle, 60 + Math.random() * 280);
      };
      timer = window.setTimeout(crackle, 120);
      return () => {
        alive = false;
        window.clearTimeout(timer);
        brown.stop();
        brown.disconnect();
      };
    },
  },
  {
    id: "thunder",
    ar: "رعد",
    en: "Thunderstorm",
    Icon: CloudLightning,
    build: (ctx, out) => {
      const src = loopSource(ctx, noiseBuffer(ctx, true));
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 110;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(lp).connect(g).connect(out);
      src.start();

      let alive = true;
      let timer: number | undefined;
      const rumble = () => {
        if (!alive) return;
        const t = ctx.currentTime;
        const peak = 0.5 + Math.random() * 0.45;
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(0.12, t);
        g.gain.linearRampToValueAtTime(peak, t + 1.2);
        g.gain.exponentialRampToValueAtTime(0.15, t + 3.5);
        g.gain.linearRampToValueAtTime(0, t + 7);
        timer = window.setTimeout(rumble, 9000 + Math.random() * 17000);
      };
      timer = window.setTimeout(rumble, 1500);
      return () => {
        alive = false;
        window.clearTimeout(timer);
        src.stop();
        src.disconnect();
      };
    },
  },
  {
    id: "wind",
    ar: "رياح",
    en: "Wind",
    Icon: Wind,
    build: (ctx, out) => {
      const src = loopSource(ctx, noiseBuffer(ctx, false));
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 650;
      bp.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.value = 0.55;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.05;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 280;
      lfo.connect(lfoGain).connect(bp.frequency);
      src.connect(bp).connect(g).connect(out);
      src.start();
      lfo.start();
      return () => {
        src.stop();
        lfo.stop();
        src.disconnect();
        lfo.disconnect();
      };
    },
  },
];

export default function AmbientSounds() {
  const { isAr } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [activeIds, setActiveIds] = useState<string[]>([]);
  const [volume, setVolume] = useState(0.8);
  const ctxRef = useRef<AudioContext | null>(null);
  const masterRef = useRef<GainNode | null>(null);
  const stopsRef = useRef<Map<string, StopFn>>(new Map());

  const ensureCtx = (): AudioContext | null => {
    if (!ctxRef.current) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctxRef.current = new AC();
      const master = ctxRef.current.createGain();
      master.gain.value = volume;
      master.connect(ctxRef.current.destination);
      masterRef.current = master;
    }
    if (ctxRef.current.state === "suspended") void ctxRef.current.resume();
    return ctxRef.current;
  };

  useEffect(() => {
    masterRef.current?.gain.setTargetAtTime(volume, ctxRef.current?.currentTime ?? 0, 0.05);
  }, [volume]);

  useEffect(() => {
    const stops = stopsRef.current;
    return () => {
      stops.forEach((stop) => stop());
      stops.clear();
      void ctxRef.current?.close().catch(() => {});
    };
  }, []);

  const toggleSound = (def: SoundDef) => {
    const stops = stopsRef.current;
    if (stops.has(def.id)) {
      stops.get(def.id)?.();
      stops.delete(def.id);
      setActiveIds((prev) => prev.filter((id) => id !== def.id));
      return;
    }
    const ctx = ensureCtx();
    if (!ctx || !masterRef.current) return;
    const stop = def.build(ctx, masterRef.current);
    stops.set(def.id, stop);
    setActiveIds((prev) => [...prev, def.id]);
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
                    </span>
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
                  </div>
                );
              })}
            </div>

            <div className="px-4 pb-3 pt-1 flex items-center gap-3">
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
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
