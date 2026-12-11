/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from "react";
import {
  BookOpen,
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  VolumeX,
  Volume2,
  ChevronDown,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { cn } from "../lib/utils";
import { useLanguage } from "../context/LanguageContext";
import { SURAHS, RECITERS } from '../shared';

class InterstellarSynthEngine {
  private ctx: AudioContext | null = null;
  public isPlaying: boolean = false;
  private timeoutId: any = null;
  private activeOscillators: { stop: () => void }[] = [];
  private step = 0;
  private mainGain: GainNode | null = null;
  private volumeValue = 0.6;

  constructor() {}

  setVolume(vol: number) {
    this.volumeValue = vol;
    if (this.mainGain && this.ctx) {
      this.mainGain.gain.setValueAtTime(vol * 0.15, this.ctx.currentTime);
    }
  }

  start(onPlayBeat?: (step: number) => void) {
    if (this.isPlaying) return;
    
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    try {
      this.ctx = new AudioContextClass();
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }

      this.isPlaying = true;
      this.step = 0;
      
      this.mainGain = this.ctx.createGain();
      this.mainGain.gain.setValueAtTime(this.volumeValue * 0.15, this.ctx.currentTime);
      
      const delay = this.ctx.createDelay(1.0);
      delay.delayTime.value = 0.45;
      
      const feedback = this.ctx.createGain();
      feedback.gain.value = 0.35;
      
      this.mainGain.connect(this.ctx.destination);
      this.mainGain.connect(delay);
      delay.connect(feedback);
      feedback.connect(delay);
      delay.connect(this.ctx.destination);

      const playLoop = () => {
        if (!this.isPlaying || !this.ctx) return;

        const tempo = 85; 
        const stepDuration = 60 / tempo; 
        const currentStep = this.step;

        const measure = Math.floor(currentStep / 8) % 4;
        const beatInMeasure = currentStep % 8;

        let highNote = 659.25; 
        if (measure === 0 || measure === 2) {
          highNote = (beatInMeasure % 2 === 0) ? 659.25 : 783.99; 
        } else {
          highNote = (beatInMeasure % 2 === 0) ? 659.25 : 698.46; 
        }

        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        const filter = this.ctx.createBiquadFilter();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(highNote, this.ctx.currentTime);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1500, this.ctx.currentTime);

        gain.gain.setValueAtTime(0, this.ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.06, this.ctx.currentTime + 0.1);
        gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + stepDuration * 1.6);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.mainGain);

        try {
          osc.start();
          osc.stop(this.ctx.currentTime + stepDuration * 1.8);
          this.activeOscillators.push({ stop: () => { try { osc.stop(); } catch(e){} } });
        } catch (e) {}

        if (beatInMeasure === 0) {
          let bassFreq = 110.0; 
          if (measure === 1) bassFreq = 82.41; 
          if (measure === 2) bassFreq = 87.31; 
          if (measure === 3) bassFreq = 130.81; 

          const sub = this.ctx.createOscillator();
          const subGain = this.ctx.createGain();
          const subFilter = this.ctx.createBiquadFilter();

          sub.type = 'sine';
          sub.frequency.setValueAtTime(bassFreq, this.ctx.currentTime);

          subFilter.type = 'lowpass';
          subFilter.frequency.setValueAtTime(250, this.ctx.currentTime);

          subGain.gain.setValueAtTime(0, this.ctx.currentTime);
          subGain.gain.linearRampToValueAtTime(0.18, this.ctx.currentTime + 0.5);
          subGain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + stepDuration * 7.5);

          sub.connect(subFilter);
          subFilter.connect(subGain);
          subGain.connect(this.mainGain);

          try {
            sub.start();
            sub.stop(this.ctx.currentTime + stepDuration * 8);
            this.activeOscillators.push({ stop: () => { try { sub.stop(); } catch(e){} } });
          } catch (e) {}

          const swell = this.ctx.createOscillator();
          const swellGain = this.ctx.createGain();
          
          swell.type = 'triangle';
          swell.frequency.setValueAtTime(bassFreq * 1.5, this.ctx.currentTime); 

          swellGain.gain.setValueAtTime(0, this.ctx.currentTime);
          swellGain.gain.linearRampToValueAtTime(0.03, this.ctx.currentTime + 1.2);
          swellGain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + stepDuration * 7.0);

          swell.connect(swellGain);
          swellGain.connect(this.mainGain);

          try {
            swell.start();
            swell.stop(this.ctx.currentTime + stepDuration * 8);
            this.activeOscillators.push({ stop: () => { try { swell.stop(); } catch(e){} } });
          } catch (e) {}
        }

        if (onPlayBeat) {
          onPlayBeat(currentStep);
        }

        this.step++;
        this.timeoutId = setTimeout(playLoop, stepDuration * 1000);
      };

      playLoop();
    } catch (err) {
      console.error("Synthesizer initialization failed", err);
    }
  }

  stop() {
    this.isPlaying = false;
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    this.activeOscillators.forEach(osc => {
      try {
        osc.stop();
      } catch (e) {}
    });
    this.activeOscillators = [];
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch (e) {}
      this.ctx = null;
    }
    this.mainGain = null;
  }
}

const QURAN_POSITION_KEY = "orbitx_quran_position_v1";

interface SavedQuranPosition {
  reciterIndex: number;
  surahIndex: number;
  currentTime: number;
  volume?: number;
}

function formatQuranTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "0:00";
  const rounded = Math.floor(totalSeconds);
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function loadSavedQuranPosition(): SavedQuranPosition | null {
  try {
    const raw = localStorage.getItem(QURAN_POSITION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.reciterIndex !== "number" ||
      typeof parsed?.surahIndex !== "number" ||
      typeof parsed?.currentTime !== "number" ||
      parsed.reciterIndex < 0 ||
      parsed.reciterIndex >= RECITERS.length ||
      parsed.surahIndex < 0 ||
      parsed.surahIndex >= SURAHS.length
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export default function QuranPlayer() {
  const [savedPosition] = useState<SavedQuranPosition | null>(loadSavedQuranPosition);
  const [reciterIndex, setReciterIndex] = useState(savedPosition?.reciterIndex ?? 0);
  const [surahIndex, setSurahIndex] = useState(savedPosition?.surahIndex ?? 0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(savedPosition?.volume ?? 0.6);
  const [isOpen, setIsOpen] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [currentTimeUi, setCurrentTimeUi] = useState(0);
  const [durationUi, setDurationUi] = useState(0);
  const [reciterMenuOpen, setReciterMenuOpen] = useState(false);
  const [surahMenuOpen, setSurahMenuOpen] = useState(false);
  
  // Custom Space soundtrack integration
  const [audioMode, setAudioMode] = useState<"quran" | "interstellar">("quran");
  const [interstellarType, setInterstellarType] = useState<"original" | "synth">("original");
  const [synthStep, setSynthStep] = useState(0);
  
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playPromiseRef = useRef<Promise<void> | null>(null);
  const synthEngineRef = useRef<InterstellarSynthEngine | null>(null);
  const { isAr } = useLanguage();

  // Initialize synth engine lazily
  if (!synthEngineRef.current) {
    synthEngineRef.current = new InterstellarSynthEngine();
  }

  // Playback position persistence: closing/reloading the player must resume
  // where playback stopped, for the same reciter+surah.
  const wantPlayRef = useRef(false);
  const retryCountRef = useRef(0);
  const lastUiUpdateRef = useRef(0);
  const indexesRef = useRef({ reciterIndex, surahIndex });
  const volumeRef = useRef(volume);
  const lastSavedTimeRef = useRef(0);
  const restoredForKeyRef = useRef<string | null>(null);
  useEffect(() => {
    indexesRef.current = { reciterIndex, surahIndex };
  }, [reciterIndex, surahIndex]);
  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);
  const saveQuranPosition = (currentTime: number) => {
    try {
      const position: SavedQuranPosition = {
        reciterIndex: indexesRef.current.reciterIndex,
        surahIndex: indexesRef.current.surahIndex,
        currentTime,
        volume: volumeRef.current,
      };
      localStorage.setItem(QURAN_POSITION_KEY, JSON.stringify(position));
      lastSavedTimeRef.current = currentTime;
    } catch {}
  };

  // Handle volume changes
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
    }
    if (synthEngineRef.current) {
      synthEngineRef.current.setVolume(volume);
    }
  }, [volume]);

  // Handle reloading audio when mode or index changes
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.load();
    }
  }, [audioMode, surahIndex, reciterIndex]);

  // Clean up synth engine on unmount
  useEffect(() => {
    return () => {
      if (audioRef.current && audioRef.current.currentTime > 0) {
        saveQuranPosition(audioRef.current.currentTime);
      }
      if (synthEngineRef.current) {
        synthEngineRef.current.stop();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleModeChange = async (mode: "quran" | "interstellar") => {
    if (synthEngineRef.current) {
      synthEngineRef.current.stop();
    }
    if (audioRef.current) {
      if (playPromiseRef.current) {
        await playPromiseRef.current.catch(() => {});
      }
      audioRef.current.pause();
    }
    setIsPlaying(false);
    setAudioMode(mode);
  };

  const handleInterstellarTypeChange = async (type: "original" | "synth") => {
    if (synthEngineRef.current) {
      synthEngineRef.current.stop();
    }
    if (audioRef.current) {
      if (playPromiseRef.current) {
        await playPromiseRef.current.catch(() => {});
      }
      audioRef.current.pause();
    }
    setIsPlaying(false);
    setInterstellarType(type);
  };

  const togglePlay = async () => {
    if (audioMode === "interstellar" && interstellarType === "synth") {
      const engine = synthEngineRef.current;
      if (!engine) return;

      if (isPlaying) {
        engine.stop();
        setIsPlaying(false);
      } else {
        engine.stop(); // safety check
        engine.start((step) => {
          setSynthStep(step);
        });
        setIsPlaying(true);
      }
      return;
    }

    if (!audioRef.current) return;

    if (isPlaying) {
      wantPlayRef.current = false;
      if (playPromiseRef.current) {
        await playPromiseRef.current.catch(() => {});
      }
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      try {
        if (synthEngineRef.current) {
          synthEngineRef.current.stop();
        }
        setAudioError(null);
        wantPlayRef.current = true;
        playPromiseRef.current = audioRef.current.play();
        setIsPlaying(true);
        await playPromiseRef.current;
      } catch (e) {
        console.error("Audio play failed", e);
        setIsPlaying(false);
      } finally {
        playPromiseRef.current = null;
      }
    }
  };

  const handleSurahChange = async (index: number) => {
    setSurahIndex(index);
    setIsPlaying(false);
    setCurrentTimeUi(0);
    setDurationUi(0);
    wantPlayRef.current = false;
    retryCountRef.current = 0;
    setAudioError(null);
    setSurahMenuOpen(false);
    if (audioRef.current) {
      if (playPromiseRef.current) {
        await playPromiseRef.current.catch(() => {});
      }
      audioRef.current.pause();
      // The [audioMode, surahIndex, reciterIndex] effect loads the new src
      // after render; calling load() here raced it and aborted the load.
    }
  };

  const handleReciterChange = async (index: number) => {
    setReciterIndex(index);
    setIsPlaying(false);
    setCurrentTimeUi(0);
    setDurationUi(0);
    wantPlayRef.current = false;
    retryCountRef.current = 0;
    setAudioError(null);
    setReciterMenuOpen(false);
    if (audioRef.current) {
      if (playPromiseRef.current) {
        await playPromiseRef.current.catch(() => {});
      }
      audioRef.current.pause();
    }
  };

  const getAudioUrl = () => {
    if (audioMode === "interstellar") {
      return "https://archive.org/download/interstellar-theme/Interstellar%20-%20Main%2520Theme%20-%20Hans%2520Zimmer.mp3";
    }
    const surahNum = (surahIndex + 1).toString().padStart(3, "0");
    return `${RECITERS[reciterIndex].server}${surahNum}.mp3`;
  };

  return (
    <>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          "fixed bottom-24 ltr:left-6 rtl:right-6 z-40 w-12 h-12 rounded-full flex items-center justify-center transition-all shadow-xl",
          isOpen
            ? "bg-indigo-600 text-white shadow-indigo-900/50"
            : "bg-space-dark border border-white/10 hover:bg-white/5 shadow-black/50",
        )}
        title="القرآن الكريم"
      >
        <BookOpen
          size={20}
          className={cn(
            !isOpen &&
              "text-indigo-400 drop-shadow-[0_0_8px_rgba(99,102,241,0.6)]",
          )}
        />
        {isPlaying && !isOpen && (
          <div className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-indigo-500 animate-[pulse_1.5s_ease-in-out_infinite] shadow-[0_0_8px_rgba(99,102,241,0.8)] border-2 border-[#0a0b16]" />
        )}
      </button>

      <audio
        ref={audioRef}
        src={getAudioUrl()}
        preload="none"
        onPlaying={() => {
          retryCountRef.current = 0;
          setIsPlaying(true);
          setAudioError(null);
        }}
        onLoadedMetadata={() => {
          const audio = audioRef.current;
          if (!audio) return;
          if (Number.isFinite(audio.duration)) setDurationUi(audio.duration);
          const key = `${reciterIndex}:${surahIndex}`;
          if (restoredForKeyRef.current === key) return;
          restoredForKeyRef.current = key;
          const saved = loadSavedQuranPosition();
          if (
            saved &&
            saved.reciterIndex === reciterIndex &&
            saved.surahIndex === surahIndex &&
            saved.currentTime > 1 &&
            Number.isFinite(audio.duration) &&
            saved.currentTime < audio.duration - 1
          ) {
            audio.currentTime = saved.currentTime;
          }
        }}
        onTimeUpdate={() => {
          const audio = audioRef.current;
          if (!audio) return;
          if (Math.abs(audio.currentTime - lastSavedTimeRef.current) >= 2) {
            saveQuranPosition(audio.currentTime);
          }
          if (Math.abs(audio.currentTime - lastUiUpdateRef.current) >= 0.25) {
            lastUiUpdateRef.current = audio.currentTime;
            setCurrentTimeUi(audio.currentTime);
          }
        }}
        onPause={() => {
          const audio = audioRef.current;
          if (audio && audio.currentTime > 0) {
            saveQuranPosition(audio.currentTime);
          }
        }}
        onEnded={() => setIsPlaying(false)}
        onError={() => {
          setIsPlaying(false);
          // Code 1 (MEDIA_ERR_ABORTED) fires on every mid-load switch and is
          // harmless. Never strip src here: doing so permanently breaks
          // playback for that reciter/surah until the next selection change.
          // Network/decode errors from the free CDN are often transient:
          // while the user intends playback, reload and retry up to twice.
          const errCode = audioRef.current?.error?.code;
          if (errCode && errCode !== 1) {
            if (wantPlayRef.current && retryCountRef.current < 2) {
              retryCountRef.current += 1;
              setTimeout(() => {
                const audio = audioRef.current;
                if (audio && wantPlayRef.current) {
                  audio.load();
                  audio.play().catch(() => {});
                }
              }, 600);
              return;
            }
            wantPlayRef.current = false;
            setAudioError(
              isAr
                ? "تعذّر تحميل الصوت — جرّب قارئًا أو سورة أخرى"
                : "Could not load audio — try another reciter or surah",
            );
          }
        }}
      />
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, x: -20 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.9, x: -20 }}
            className="fixed bottom-[130px] ltr:left-6 rtl:right-6 z-50 w-72 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-150px)] overflow-y-auto custom-scrollbar bg-gradient-to-br from-[#0c0c16]/95 to-[#050510]/95 border border-white/10 rounded-2xl backdrop-blur-xl shadow-2xl shadow-indigo-900/40"
          >
            {/* Header */}
            <div className="px-3 py-2.5 border-b border-white/5 flex items-center justify-between bg-space-dark/80 shrink-0">
              <div className="flex items-center gap-2">
                <BookOpen
                  size={18}
                  className="text-indigo-400 drop-shadow-[0_0_10px_rgba(99,102,241,0.5)]"
                />
                <h3 className="font-bold text-right text-sm tracking-wide text-white">
                  القرآن الكريم 🕌
                </h3>
              </div>
              <button
                onClick={() => setIsOpen(false)}
                className="text-gray-400 hover:text-white transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3 space-y-3">
              <div className="space-y-2">
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setReciterMenuOpen((open) => !open);
                      setSurahMenuOpen(false);
                    }}
                    className="w-full bg-space-dark shadow-lg shadow-indigo-900/10 border border-white/10 rounded-xl px-3 py-2 text-right text-sm flex items-center justify-between gap-2 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/50 text-gray-200"
                    aria-haspopup="listbox"
                    aria-expanded={reciterMenuOpen}
                  >
                    <span className="truncate">{RECITERS[reciterIndex].name}</span>
                    <ChevronDown
                      size={14}
                      className={cn(
                        "text-gray-500 shrink-0 transition-transform",
                        reciterMenuOpen && "rotate-180",
                      )}
                    />
                  </button>
                  {reciterMenuOpen && (
                    <div
                      role="listbox"
                      className="mt-2 max-h-36 overflow-y-auto custom-scrollbar rounded-xl border border-white/10 bg-space-dark py-1 shadow-2xl"
                    >
                      {RECITERS.map((r, i) => (
                        <button
                          key={i}
                          type="button"
                          role="option"
                          aria-selected={i === reciterIndex}
                          onClick={() => handleReciterChange(i)}
                          className={cn(
                            "w-full text-right px-3 py-1.5 text-xs hover:bg-white/5 transition-colors",
                            i === reciterIndex
                              ? "text-indigo-300 font-bold"
                              : "text-gray-200",
                          )}
                        >
                          {r.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setSurahMenuOpen((open) => !open);
                      setReciterMenuOpen(false);
                    }}
                    className="w-full bg-space-dark shadow-lg shadow-indigo-900/10 border border-white/10 rounded-xl px-3 py-2 text-right text-sm flex items-center justify-between gap-2 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/50 text-gray-200"
                    aria-haspopup="listbox"
                    aria-expanded={surahMenuOpen}
                  >
                    <span className="truncate">
                      {SURAHS[surahIndex]} .{surahIndex + 1}
                    </span>
                    <ChevronDown
                      size={14}
                      className={cn(
                        "text-gray-500 shrink-0 transition-transform",
                        surahMenuOpen && "rotate-180",
                      )}
                    />
                  </button>
                  {surahMenuOpen && (
                    <div
                      role="listbox"
                      className="mt-2 max-h-36 overflow-y-auto custom-scrollbar rounded-xl border border-white/10 bg-space-dark py-1 shadow-2xl"
                    >
                      {SURAHS.map((s, i) => (
                        <button
                          key={i}
                          type="button"
                          role="option"
                          aria-selected={i === surahIndex}
                          onClick={() => handleSurahChange(i)}
                          className={cn(
                            "w-full text-right px-3 py-1.5 text-xs hover:bg-white/5 transition-colors",
                            i === surahIndex
                              ? "text-indigo-300 font-bold"
                              : "text-gray-200",
                          )}
                        >
                          {s} .{i + 1}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-center gap-5 py-2.5 bg-white/[0.02] rounded-2xl border border-white/5">
                <SkipBack
                  size={20}
                  className="text-gray-400 cursor-pointer hover:text-white transition-colors"
                  onClick={() => handleSurahChange(Math.max(0, surahIndex - 1))}
                />
                <button
                  onClick={togglePlay}
                  className="w-11 h-11 rounded-full bg-indigo-500 flex items-center justify-center cursor-pointer hover:bg-indigo-600 hover:scale-105 active:scale-95 transition-all shadow-lg shadow-indigo-500/30"
                >
                  {isPlaying ? (
                    <Pause size={24} fill="white" />
                  ) : (
                    <Play size={24} fill="white" className="ml-1" />
                  )}
                </button>
                <SkipForward
                  size={20}
                  className="text-gray-400 cursor-pointer hover:text-white transition-colors"
                  onClick={() =>
                    handleSurahChange(
                      Math.min(SURAHS.length - 1, surahIndex + 1),
                    )
                  }
                />
              </div>

              <div className="px-2 space-y-1">
                <input
                  type="range"
                  min="0"
                  max={durationUi || 0}
                  step="0.1"
                  value={currentTimeUi}
                  onChange={(e) => {
                    const nextTime = parseFloat(e.target.value);
                    if (audioRef.current && Number.isFinite(nextTime)) {
                      audioRef.current.currentTime = nextTime;
                      setCurrentTimeUi(nextTime);
                      saveQuranPosition(nextTime);
                    }
                  }}
                  className="w-full h-1.5 bg-white/10 rounded-full appearance-none cursor-pointer accent-indigo-400 hover:accent-indigo-300 transition-colors"
                  aria-label={isAr ? "تقدّم التلاوة" : "Playback progress"}
                />
                <div className="flex items-center justify-between text-[11px] text-gray-400 font-mono" dir="ltr">
                  <span>{formatQuranTime(currentTimeUi)}</span>
                  <span>{formatQuranTime(durationUi)}</span>
                </div>
              </div>

              {audioError && (
                <p className="text-center text-xs font-bold text-red-300 bg-red-950/50 border border-red-500/30 rounded-xl px-3 py-2">
                  {audioError}
                </p>
              )}

              <div className="space-y-1 px-2 pt-2 pb-1">
                <div className="flex items-center gap-3">
                  <VolumeX size={16} className="text-gray-500" />
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={volume}
                    onChange={(e) => setVolume(parseFloat(e.target.value))}
                    className="flex-1 h-1.5 bg-white/10 rounded-full appearance-none cursor-pointer accent-indigo-400 hover:accent-indigo-300 transition-colors"
                  />
                  <Volume2 size={16} className="text-gray-500" />
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
