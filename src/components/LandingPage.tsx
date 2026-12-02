import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence, useInView } from "motion/react";
import {
  Play,
  Shield,
  Globe,
  Award,
  Target,
  Zap,
  Activity,
  Rocket,
  Clock,
  Volume2,
  VolumeX,
  X,
  Users,
  AlertTriangle,
  Atom,
  Flame,
  BookOpen,
  CheckCircle2,
  ShieldAlert,
  Swords,
  Calendar,
  MessageSquare,
  Timer,
  ChevronDown,
  Trophy,
  HelpCircle,
  Eye,
  Palette,
  Menu,
} from "lucide-react";
import StarBackground from "./StarBackground";
import GalaxyHero from "./GalaxyHero";
import InteractiveSecretGlobe from "./InteractiveSecretGlobe";
import { useLanguage } from "../context/LanguageContext";
import { useTheme } from "../context/ThemeContext";

function cn(...classes: any[]) {
  return classes.filter(Boolean).join(" ");
}

// ── Magnetic Button Effect ────────────────────────────────────
function MagneticButton({ children, className = "", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const ref = useRef<HTMLButtonElement>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const onMouseMove = (e: React.MouseEvent) => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    setOffset({ x: (e.clientX - rect.left - rect.width / 2) * 0.15, y: (e.clientY - rect.top - rect.height / 2) * 0.15 });
  };
  return (
    <button ref={ref} className={className} onMouseMove={onMouseMove} onMouseLeave={() => setOffset({ x: 0, y: 0 })} style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }} {...props}>
      {children}
    </button>
  );
}

// ── Custom Cursor ─────────────────────────────────────────────
function CustomCursor() {
  const dotRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dot = dotRef.current, ring = ringRef.current;
    if (!dot || !ring) return;
    let mx = 0, my = 0, rx = 0, ry = 0;
    const onMove = (e: MouseEvent) => { mx = e.clientX; my = e.clientY; dot.style.transform = `translate(${mx - 4}px, ${my - 4}px)`; };
    const anim = () => { rx += (mx - rx) * 0.15; ry += (my - ry) * 0.15; ring.style.transform = `translate(${rx - 18}px, ${ry - 18}px)`; requestAnimationFrame(anim); };
    const raf = requestAnimationFrame(anim);
    const enter = () => ring.classList.add("hovering");
    const leave = () => ring.classList.remove("hovering");
    document.addEventListener("mousemove", onMove);
    document.querySelectorAll("a, button, [role='button']").forEach(el => { el.addEventListener("mouseenter", enter); el.addEventListener("mouseleave", leave); });
    return () => { document.removeEventListener("mousemove", onMove); cancelAnimationFrame(raf); };
  }, []);
  return (
    <>
      <div ref={dotRef} className="cursor-dot" aria-hidden="true" />
      <div ref={ringRef} className="cursor-ring" aria-hidden="true" />
    </>
  );
}

// Optimized CountUp Component using easing for zero frame drops with cleanup
function CountUp({ target, suffix = "" }: { target: number; suffix?: string }) {
  const [count, setCount] = useState(0);
  const ref = useRef(null);
  const isInView = useInView(ref, { once: true, margin: "-100px" });

  useEffect(() => {
    if (isInView) {
      let active = true;
      const dur = 2000;
      let startTimestamp: number;
      const step = (ts: number) => {
        if (!active) return;
        if (!startTimestamp) startTimestamp = ts;
        const p = Math.min((ts - startTimestamp) / dur, 1);
        const ease = 1 - Math.pow(1 - p, 4); // Quartic ease out
        setCount(Math.floor(ease * target));
        if (p < 1) {
          requestAnimationFrame(step);
        }
      };
      requestAnimationFrame(step);
      return () => {
        active = false;
      };
    }
  }, [isInView, target]);

  return (
    <span ref={ref} className="font-mono">
      {count.toLocaleString()}
      {suffix}
    </span>
  );
}

// ---------------------------------------------------------------
// Shared visual block: consistent section headers
// ---------------------------------------------------------------
function SectionHead({
  kicker,
  kickerColor = "text-lx-brand",
  barColor = "bg-lx-brand/50",
  title,
  highlight,
  sub,
}: {
  kicker: string;
  kickerColor?: string;
  barColor?: string;
  title: string;
  highlight?: string;
  sub: string;
}) {
  const { isAr } = useLanguage();
  return (
    <div
      className="max-w-3xl mx-auto text-center mb-14 md:mb-16"
      dir={isAr ? "rtl" : "ltr"}
    >
      <div
        className={`inline-flex items-center gap-2 font-mono text-xs ${kickerColor} tracking-[0.2em] mb-5 uppercase`}
      >
        <span className={`w-6 h-px ${barColor}`} />
        {kicker}
        <span className={`w-6 h-px ${barColor}`} />
      </div>
      <h2 className="text-[clamp(28px,4.4vw,46px)] font-black leading-tight mb-5 text-lx-text">
        {title}
        {highlight && (
          <>
            <br />
            <span className="lx-gradient-text">
              {highlight}
            </span>
          </>
        )}
      </h2>
      <p className="text-lx-muted text-sm md:text-base leading-relaxed">
        {sub}
      </p>
    </div>
  );
}

export default function LandingPage({
  onLogin,
  onGuest,
  inviterName,
}: {
  onLogin: () => void;
  onGuest?: () => void;
  inviterName?: string;
}) {
  const { lang, isAr, t, toggleLanguage } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isSoundOn, setIsSoundOn] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loginModalRef = useRef<HTMLDivElement>(null);

  // Spacecraft engine ambient — looped WAV source
  const toggleAmbientSound = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isSoundOn) {
      audio.pause();
      setIsSoundOn(false);
    } else {
      if (!audio.getAttribute("src")) {
        audio.src = `${import.meta.env.BASE_URL}sounds/spaceship.wav`;
      }
      audio.currentTime = 0;
      audio.play().catch(() => {
        setIsSoundOn(false);
      });
      setIsSoundOn(true);
    }
  };

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  // Login modal: trap focus, close on Escape, and restore focus on exit.
  useEffect(() => {
    if (!showLoginModal) return;

    const modal = loginModalRef.current;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    modal?.querySelector<HTMLElement>(focusableSelector)?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setShowLoginModal(false);
        return;
      }
      if (event.key !== "Tab" || !modal) return;

      const focusables = Array.from(
        modal.querySelectorAll<HTMLElement>(focusableSelector),
      ).filter((element) => element.offsetParent !== null);
      if (focusables.length === 0) return;

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [showLoginModal]);

  // -------------------------------------------------------------
  // SIMULATOR STATE ENGINE (Live interactive cockpit)
  // -------------------------------------------------------------
  const [simActive, setSimActive] = useState(false);
  const [simTime, setSimTime] = useState(1500); // 25:00
  const [simXp, setSimXp] = useState(350);
  const [floatingXps, setFloatingXps] = useState<{ id: number; y: number }[]>(
    [],
  );
  const [simAlertActive, setSimAlertActive] = useState(false);
  const [simAlertCountdown, setSimAlertCountdown] = useState(15);
  const [selectedSimStation, setSelectedSimStation] = useState("neptune");
  const [simSuccess, setSimSuccess] = useState(false);

  // The cockpit demo compresses time: one real second = one focus minute,
  // matching the "DEMO · 1s = 1min" label. Each tick therefore removes 60
  // timer-seconds. Real engine rule: +1 XP per focus minute, −1 XP per away minute.
  useEffect(() => {
    let timerId: any = null;
    if (simActive && simTime > 0 && !simAlertActive) {
      timerId = setInterval(() => {
        setSimTime((prev) => {
          if (prev <= 60) {
            setSimActive(false);
            setSimSuccess(true);
            return 0;
          }
          return prev - 60;
        });

        // +1 XP per simulated focus minute.
        const newId = Date.now();
        setSimXp((prev) => prev + 1);
        setFloatingXps((prev) => [...prev, { id: newId, y: 0 }]);
        setTimeout(() => {
          setFloatingXps((prev) => prev.filter((x) => x.id !== newId));
        }, 1200);
      }, 1000);
    }
    return () => {
      if (timerId) clearInterval(timerId);
    };
  }, [simActive, simTime, simAlertActive]);

  // Presence alert: while away, 1 XP leaks per simulated minute.
  useEffect(() => {
    let alertTimer: any = null;
    if (simAlertActive) {
      alertTimer = setInterval(() => {
        setSimXp((curr) => Math.max(0, curr - 1));
        setSimAlertCountdown((prev) => {
          if (prev <= 1) {
            setSimAlertActive(false);
            setSimActive(false);
            return 15;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (alertTimer) clearInterval(alertTimer);
    };
  }, [simAlertActive]);

  const toggleSim = () => {
    if (simSuccess) {
      setSimSuccess(false);
      setSimTime(1500);
      setSimXp(350);
    }
    setSimActive(!simActive);
    setSimAlertActive(false);
  };

  const triggerMockDistraction = () => {
    if (!simActive) {
      setSimActive(true);
    }
    setSimAlertCountdown(15);
    setSimAlertActive(true);
  };

  const cancelMockDistraction = () => {
    setSimAlertActive(false);
    setSimAlertCountdown(15);
  };

  const formatSimTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const remaining = secs % 60;
    return `${mins.toString().padStart(2, "0")}:${remaining.toString().padStart(2, "0")}`;
  };

  // -------------------------------------------------------------
  // Content data (bilingual)
  // -------------------------------------------------------------
  const navLinks = [
    { label: isAr ? "الميزات" : "Features", href: "#features" },
    { label: isAr ? "كيف نعمل" : "How it works", href: "#how-it-works" },
    { label: isAr ? "درع الحماية" : "Protection", href: "#anti-cheat" },
    { label: isAr ? "الأسئلة" : "FAQ", href: "#faq" },
  ];

  const pillars = [
    {
      icon: Shield,
      color: "text-lx-rose",
      border: "border-lx-rose/25",
      bg: "bg-lx-rose/10",
      title: isAr ? "إنفاذ حقيقي، لا وعود" : "Real enforcement, not promises",
      desc: isAr
        ? "رادار حضور لحظي يتحقق أنك أمام شاشتك، يوقف تسريب XP عند الغياب، ويحمي لوحة الصدارة من التلاعب."
        : "A live presence radar verifies you're present, stops XP leakage when you leave, and protects the leaderboard from cheating.",
    },
    {
      icon: Users,
      color: "text-lx-cyan",
      border: "border-lx-cyan/25",
      bg: "bg-lx-cyan/10",
      title: isAr ? "مجتمع فضائي حي" : "A live cosmic community",
      desc: isAr
        ? "غرف دراسة مشتركة، نزالات تركيز 1v1، أساطيل متحالفة، ولوحة صدارة تتحدث لحظياً."
        : "Shared study rooms, 1v1 focus duels, allied fleets, and a leaderboard that updates live.",
    },
    {
      icon: Trophy,
      color: "text-lx-gold",
      border: "border-lx-gold/25",
      bg: "bg-lx-gold/10",
      title: isAr ? "تحفيز عميق يقودك" : "Deep gamification drives you",
      desc: isAr
        ? "100 مستوى، 6 رتب، شارات نادرة، وتحدي الثقب الأسود الأسبوعي — تقدمك محسوب من تركيزك الحقيقي."
        : "100 levels, 6 ranks, rare badges, and the weekly Black Hole challenge — progress counted from real focus.",
    },
  ];

  const features = [
    {
      icon: Timer,
      color: "text-lx-brand",
      title: isAr ? "محطات التركيز" : "Focus Stations",
      desc: isAr
        ? "محطات تركيز مباشرة بموضوعك الخاص، خالية من أي إعلان، مع عدّاد ثابت يلتقط حضورك لحظة بلحظة."
        : "Live focus stations with your own topic, completely ad-free, with a steady timer tracking your presence in real time.",
    },
    {
      icon: Swords,
      color: "text-lx-brand-2",
      title: isAr ? "نزالات التركيز 1v1" : "1v1 Focus Duels",
      desc: isAr
        ? "تحدٍ مباشر مع صديق: من يصمد أطول؟ الفائز يحصد وسام Battle Champion ويرتفع رصيده."
        : "A direct duel with a friend: who endures longest? The winner earns the Battle Champion badge.",
    },
    {
      icon: Calendar,
      color: "text-lx-cyan",
      title: isAr ? "الجدول الأسبوعي" : "Weekly Schedule",
      desc: isAr
        ? "خطّط أسبوعك بالكامل: دروس، مراجعات، امتحانات ومشاريع، مع مؤشر سلسلة المواظبة اليومية."
        : "Plan your whole week: study, review, exams and projects, with a daily streak tracker.",
    },
    {
      icon: Rocket,
      color: "text-lx-gold",
      title: isAr ? "الثقب الأسود الأسبوعي" : "Weekly Black Hole",
      desc: isAr
        ? "تحدٍ جماعي: كل الرواد يجمعون ساعات تركيز لاختراق هدف الأسبوع وسحب الجائزة السرية."
        : "A collective challenge: all astronauts pool focus hours to crack the weekly target and claim the secret bounty.",
    },
    {
      icon: Users,
      color: "text-lx-cyan",
      title: isAr ? "الأساطيل" : "Fleets",
      desc: isAr
        ? "تحالفات من حتى 10 رواد: سجلّ مشترك، ساعات جماعية، ورحلة تعاون تكسر وحدة الكسل."
        : "Alliances of up to 10 astronauts: shared records, collective hours, and teamwork that breaks procrastination.",
    },
    {
      icon: MessageSquare,
      color: "text-lx-brand",
      title: isAr ? "المجتمع والمناقشات" : "Community & Discussions",
      desc: isAr
        ? "ابحث عن رفاقك، تابع مستوياتهم، شارك في المناقشات، وتنافس على قائمة أفضل 50 رائداً."
        : "Find friends, follow their levels, join discussions, and compete for the Top 50 leaderboard.",
    },
    {
      icon: BookOpen,
      color: "text-lx-brand-2",
      title: isAr ? "الوعي والقرآن" : "Awareness & Quran",
      desc: isAr
        ? "أرشيف رؤوس أقلام سلوكية على كرة أرضية تفاعلية، ومشغّل قرآن كامل: 114 سورة و8 قرّاء."
        : "Behavioral insights on an interactive globe, plus a full Quran audio player: 114 surahs and 8 reciters.",
    },
    {
      icon: Award,
      color: "text-lx-brand",
      title: isAr ? "الهوية والشارات" : "Identity & Badges",
      desc: isAr
        ? "جواز رائد فضائي، مستويات تتدرج معك، شارات من الندرة إلى الأسطورية، ولوحة إنجازات شهرية."
        : "An astronaut passport, progressive levels, badges from common to legendary, and a monthly heatmap.",
    },
  ];

  const steps = [
    {
      icon: Rocket,
      title: isAr ? "أنشئ حسابك الفضائي" : "Create your space account",
      desc: isAr
        ? "سجّل الدخول بثانية عبر Google، اختر تخصصك وهدفك اليومي، واحصل على المستوى الأول."
        : "Sign in with Google in seconds, pick your specialty and daily goal, and earn your first level.",
    },
    {
      icon: Timer,
      title: isAr ? "انطلق بجلسة تركيز" : "Launch a focus session",
      desc: isAr
        ? "ادخل محطة أو غرفة دراسة حية وابدأ العدّاد. الـ XP يتصاعد مع كل دقيقة انضباط."
        : "Enter a station or live study room and start the timer. XP rises with every disciplined minute.",
    },
    {
      icon: Users,
      title: isAr ? "اربط مجتمعك" : "Connect your community",
      desc: isAr
        ? "تحدّى الأصدقاء، انضم لأسطول، وشارك في تحديات الأسبوع. المنافسة ترفع سقفك."
        : "Duel friends, join a fleet, and join weekly challenges. Competition raises your ceiling.",
    },
    {
      icon: Award,
      title: isAr ? "ارتقِ مستوى بمستوى" : "Climb level after level",
      desc: isAr
        ? "مع كل XP تفتح مستويات جديدة وشارات ومقتنيات — حتى تصبح أسطورة OrbitX."
        : "Every XP unlocks new levels, badges and items — until you become an OrbitX Legend.",
    },
  ];

  const shieldPoints = [
    {
      title: isAr ? "رادار الحضور اللحظي" : "Live presence radar",
      desc: isAr
        ? "ينبهك فور مغادرتك للتبويب أو قفل الشاشة، ويبدأ عدّاد عودة حتى لا تخسر دقائق تركيزك."
        : "Alerts you the moment you leave the tab or lock the screen, with a return countdown to protect your focus minutes.",
    },
    {
      title: isAr ? "تسريب وقود واقعي" : "Real fuel leak",
      desc: isAr
        ? "كل دقيقة غياب داخل جولة شغّالة تخصم 1 XP من رصيد الجلسة (إلا لو كان عندك درع). الخروج من المحطة نفسه مجاني تماماً."
        : "Every minute away during a running round leaks 1 XP from the session (unless you hold a shield). Leaving the station itself is completely free.",
    },
    {
      title: isAr ? "فحص AFK عشوائي" : "Random AFK check",
      desc: isAr
        ? "أسئلة حضور مفاجئة تتأكد أنك فعلاً أمام الشاشة، وتحفظ نزاهة لوحة الصدارة."
        : "Surprise presence checks confirm you're really at the screen and keep the leaderboard honest.",
    },
    {
      title: isAr ? "طرد الأشباح وتسليم القيادة" : "Ghost cleanup & host handover",
      desc: isAr
        ? "لو اختفى القائد فعلاً، ينظّف النظام المحطة ويسلّم القيادة تلقائياً حتى لا تتوقف الجولة."
        : "If the host truly disappears, the system cleans the room and hands over leadership automatically so the round never stalls.",
    },
  ];

  const faqs = [
    {
      q: isAr ? "هل يجب أن أبقى أمام الشاشة طوال الجلسة؟" : "Do I have to stay in front of the screen the whole session?",
      a: isAr
        ? "نعم — وهذا جوهر النظام. رادار الحضور يتحقق من وجودك، وأثناء غيابك عن الشاشة داخل جولة شغّالة يبدأ تسريب 1 XP لكل دقيقة. الخروج من المحطة مجاني، لكن دقائق الغياب لا تُحتسب."
        : "Yes — that's the core of the system. The presence radar verifies you're there, and while you're away from the screen during a running round, XP leaks at 1 per minute. Leaving the station is free, but away minutes never count.",
    },
    {
      q: isAr ? "كيف أتقدم في المستويات والشارات؟" : "How do I progress in levels and badges?",
      a: isAr
        ? "كل دقيقة تركيز تجلب لك XP. النظام فيه 100 مستوى و6 رتب من «متدرب فضائي» حتى «أسطورة OrbitX»، وأول ترقية تحتاج 500 XP. الشارات تُمنح عند إنجازات محددة مثل الفوز بنزال أو الوصول لـ 1000 XP."
        : "Every focus minute grants XP. The system has 100 levels and 6 ranks from Space Trainee to OrbitX Legend, with the first promotion at 500 XP. Badges unlock on milestones like winning a duel or reaching 1000 XP.",
    },
    {
      q: isAr ? "هل التطبيق متوفر بالعربية والإنجليزية؟" : "Is the app available in Arabic and English?",
      a: isAr
        ? "نعم، واجهة التطبيق ثنائية اللغة بالكامل مع تبديل فوري من زر اللغة أعلى الصفحة ودعم RTL وLTR. ملاحظة صريحة: مشهد المجرة التفاعلي في أعلى الصفحة مأخوذ من مكتبة خارجية ويدعم عدة لغات لكن ليس العربية حالياً؛ بقية الصفحة والتطبيق تتبعان لغتك المختارة."
        : "Yes, the app interface is fully bilingual with instant switching from the language button and full RTL/LTR support. One honest note: the interactive galaxy scene at the top comes from a third-party library that supports several languages, but not Arabic yet; the rest of the page and the app follow your selected language.",
    },
    {
      q: isAr ? "هل توجد إعلانات داخل المنصة؟" : "Are there ads inside the platform?",
      a: isAr
        ? "لا. بيئة التركيز خالية تماماً من الإعلانات والمشتتات. تركيزك هو الوقود الوحيد الذي يهمنا."
        : "No. The focus environment is completely free of ads and distractions. Your focus is the only fuel that matters.",
    },
    {
      q: isAr ? "هل يعمل OrbitX على الموبايل؟" : "Does OrbitX work on mobile?",
      a: isAr
        ? "نعم، التطبيق متجاوب بالكامل وهو PWA — يمكنك تثبيته على شاشتك الرئيسية والعمل منه كتطبيق أصلي."
        : "Yes, the app is fully responsive and a PWA — install it to your home screen and use it like a native app.",
    },
  ];

  const stats = [
    {
      icon: Target,
      color: "text-lx-brand",
      bg: "bg-lx-brand/10 border-lx-brand/20",
      value: 100,
      suffix: "",
      label: isAr ? "مستوى حتى الأسطورة" : "Levels to legend",
    },
    {
      icon: BookOpen,
      color: "text-lx-cyan",
      bg: "bg-lx-cyan/10 border-lx-cyan/20",
      value: 114,
      suffix: "",
      label: isAr ? "سورة قرآنية كاملة" : "Full Quran surahs",
    },
    {
      icon: Volume2,
      color: "text-lx-brand-2",
      bg: "bg-lx-brand-2/10 border-lx-brand-2/20",
      value: 8,
      suffix: "",
      label: isAr ? "قرّاء مختارون" : "Selected reciters",
    },
    {
      icon: Shield,
      color: "text-lx-green",
      bg: "bg-lx-green/10 border-lx-green/20",
      value: 0,
      suffix: "",
      label: isAr ? "إعلانات داخل المنصة" : "Ads inside the platform",
    },
  ];

  const simStations = [
    {
      id: "neptune",
      duration: 1500, // 25:00
      label: isAr ? "🌌 سديم نبتون الهادئ (Cosmic Lofi)" : "🌌 Quiet Neptune Nebula (Cosmic Lofi)",
      desc: isAr ? "ترددات كونية هادئة لعمق التركيز" : "Calm cosmic frequencies for deep focus",
    },
    {
      id: "makkah",
      duration: 1800, // 30:00
      label: isAr ? "🕌 رحاب مكة المكرمة (قراءة خاشعة)" : "🕌 Makkah Sanctuary (Gentle Recitation)",
      desc: isAr ? "تلاوات قرآنية عذبة ترتقي بروحك" : "Gentle Quran recitations that elevate you",
    },
  ];

  const selectedStationLabel =
    simStations.find((station) => station.id === selectedSimStation)?.label ?? "";

  return (
    <div
      className="orbitx-cursor min-h-screen bg-lx-bg text-lx-text font-sans selection:bg-lx-brand/40 overflow-x-hidden relative"
      dir={isAr ? "rtl" : "ltr"}
    >
      <CustomCursor />
      <a href="#main-content" className="lx-skip-link">
        {isAr ? "تجاوز إلى المحتوى" : "Skip to content"}
      </a>
      {/* Star Field Background Rendering Layer */}
      <StarBackground />

      <style>{`
        @keyframes subtle-float {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-10px) rotate(1deg); }
        }
        @keyframes cosmic-pulse {
          0%, 100% { opacity: 0.3; transform: scale(1); }
          50% { opacity: 0.6; transform: scale(1.08); }
        }
        @keyframes warning-breathe {
          0%, 100% { background-color: rgba(239, 68, 68, 0.05); border-color: rgba(239, 68, 68, 0.2); }
          50% { background-color: rgba(239, 68, 68, 0.15); border-color: rgba(239, 68, 68, 0.5); }
        }
        @keyframes aura-rotate {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .animate-subtle-float { animation: subtle-float 8s ease-in-out infinite; }
        .animate-cosmic-pulse { animation: cosmic-pulse 5s ease-in-out infinite; }
        .animate-warning-breathe { animation: warning-breathe 2s ease-in-out infinite; }
        .custom-scrollbar::-webkit-scrollbar { width: 5px; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(99, 102, 241, 0.3); border-radius: 9px; }
      `}</style>

      {/* Navigation Header */}
      <header className="fixed top-0 left-0 right-0 z-50 backdrop-blur-xl bg-lx-bg/80 border-b border-lx-border transition-all select-none">
        <div className="max-w-7xl mx-auto px-5 md:px-6 py-3.5 flex items-center justify-between gap-4">
          {/* Logo Brand with animated ring */}
          <a href="#" className="flex items-center gap-3 shrink-0" dir="ltr" aria-label="OrbitX home">
            <div className="relative flex items-center justify-center w-9 h-9">
              <div className="absolute inset-0 border-[1.5px] border-lx-brand/40 rounded-full" />
              <div className="absolute inset-0 border-[1.5px] border-transparent border-t-lx-brand border-l-lx-brand-2 rounded-full animate-[spin_4s_linear_infinite]" />
              <div className="absolute inset-1 border-[1.5px] border-transparent border-b-lx-cyan border-r-lx-brand rounded-full animate-[spin_2.5s_linear_infinite_reverse]" />
              <div className="w-2 h-2 bg-white rounded-full shadow-[0_0_12px_rgba(255,255,255,1)] z-10" />
            </div>
            <div className="font-display font-black tracking-[0.2em] text-[19px] text-white">
              ORBIT
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-lx-brand to-lx-cyan">
                X
              </span>
            </div>
          </a>

          {/* Nav links */}
          <nav
            aria-label={isAr ? "التنقل الرئيسي" : "Main navigation"}
            className="hidden lg:flex items-center gap-8"
          >
            {navLinks.map((link, idx) => (
              <a
                key={idx}
                href={link.href}
                className="text-xs font-bold text-lx-muted hover:text-lx-text transition-colors tracking-wide"
              >
                {link.label}
              </a>
            ))}
          </nav>

          {/* Access Button and Volume Trigger */}
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              onClick={toggleTheme}
              aria-label={isAr ? "تبديل الثيم" : "Switch theme"}
              className="p-2.5 rounded-xl border bg-white/[0.04] border-lx-border text-lx-muted hover:text-lx-brand hover:border-lx-border-strong transition-all flex items-center justify-center"
              title={theme === "default" ? (isAr ? "التبديل للثيم الثاني" : "Switch theme") : (isAr ? "التبديل للثيم الأساسي" : "Switch theme")}
            >
              <Palette className="w-4 h-4" />
            </button>

            <button
              onClick={toggleLanguage}
              aria-label={isAr ? "Switch to English" : "التحويل للعربية"}
              className="p-2.5 rounded-xl border bg-white/[0.04] border-lx-border text-lx-muted hover:text-lx-text hover:border-lx-border-strong transition-all flex items-center justify-center gap-1.5"
              title={isAr ? "Switch to English" : "التحويل للعربية"}
            >
              <Globe className="w-4 h-4" />
              <span className="text-[10px] font-mono font-bold leading-none hidden sm:inline">
                {lang === "ar" ? "EN" : "AR"}
              </span>
            </button>

            <button
              onClick={toggleAmbientSound}
              aria-pressed={isSoundOn}
              aria-label={isAr ? "مولد الترددات الكونية" : "Cosmic ambient sound"}
              className={cn(
                "p-2.5 rounded-xl border transition-all",
                isSoundOn
                  ? "bg-lx-brand/10 border-lx-brand/40 text-lx-brand shadow-[0_0_18px_rgba(129,140,248,0.18)]"
                  : "bg-white/[0.04] border-lx-border text-lx-muted hover:text-lx-text hover:border-lx-border-strong",
              )}
              title={isAr ? "مولد الترددات الكونية" : "Cosmic Frequency Soundwave"}
            >
              {isSoundOn ? (
                <Volume2 className="w-4 h-4" />
              ) : (
                <VolumeX className="w-4 h-4" />
              )}
            </button>
            <audio
              ref={audioRef}
              loop
              preload="none"
              className="hidden"
            />

            <button
              onClick={() => setShowLoginModal(true)}
              className="hidden sm:flex relative group bg-white hover:bg-white/90 text-black font-black px-5 py-2.5 rounded-xl text-xs tracking-wide transition-all shadow-[0_0_30px_rgba(255,255,255,0.12)] items-center gap-2 font-sans"
            >
              <Rocket className="w-4 h-4 stroke-[2.5]" />
              <span>{t("common.login", "تسجيل دخول")}</span>
            </button>

            <button
              onClick={() => setMobileNavOpen((open) => !open)}
              aria-label={
                mobileNavOpen
                  ? isAr ? "إغلاق القائمة" : "Close menu"
                  : isAr ? "فتح القائمة" : "Open menu"
              }
              aria-expanded={mobileNavOpen}
              aria-controls="mobile-nav-panel"
              className="lg:hidden p-2.5 rounded-xl border bg-white/[0.04] border-lx-border text-lx-muted hover:text-lx-text transition-all"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile navigation panel */}
      <AnimatePresence>
        {mobileNavOpen && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-x-0 top-[65px] z-40 lg:hidden px-4 pt-3"
          >
            <div className="mx-auto max-w-7xl lx-card rounded-2xl p-3" dir={isAr ? "rtl" : "ltr"}>
              <nav id="mobile-nav-panel" aria-label={isAr ? "قائمة التنقل" : "Mobile navigation"} className="grid gap-1">
                {navLinks.map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileNavOpen(false)}
                    className="rounded-xl px-4 py-3 text-sm font-bold text-lx-muted hover:text-lx-text hover:bg-white/[0.05] transition-colors"
                  >
                    {link.label}
                  </a>
                ))}
                <button
                  onClick={() => {
                    setMobileNavOpen(false);
                    setShowLoginModal(true);
                  }}
                  className="mt-1 flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-black text-black transition-colors hover:bg-white/90"
                >
                  <Rocket className="w-4 h-4" />
                  {t("common.login", "تسجيل دخول")}
                </button>
              </nav>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Invite welcome banner (shown when arriving through a friend's link) */}
      {inviterName && (
        <div className="fixed top-20 left-0 right-0 z-[60] flex justify-center px-4">
          <div className="w-full max-w-3xl bg-gradient-to-r from-lx-brand/85 via-lx-brand-2/85 to-lx-brand/85 backdrop-blur-md border border-lx-border-strong text-lx-text text-xs md:text-sm py-3 px-4 text-center font-semibold shadow-lg rounded-2xl">
            🚀 <strong>{inviterName}</strong>{" "}
            {isAr
              ? "دعاك إلى مجرة OrbitX — أنشئ حسابك، تبارزا في نزالات التركيز، ويحصل صاحب الدعوة على 100 XP."
              : "invited you to OrbitX — create your account, duel in focus battles, and your inviter earns 100 XP."}
          </div>
        </div>
      )}

      <main id="main-content" tabIndex={-1} className="focus:outline-none">
      {/* =============================================================
          HERO — Interactive Milky Way Galaxy (lazy-loaded)
         ============================================================= */}
      <GalaxyHero
        className="w-full"
        height="100vh"
      />

      {/* =============================================================
          HERO MESSAGE — value proposition below the galaxy
         ============================================================= */}
      <section className="relative flex items-center justify-center p-6 pt-20 pb-24 z-10 border-t border-lx-border bg-lx-bg">
        <div className="absolute inset-0 lx-grid-glow opacity-40 pointer-events-none" />
        <div className="relative z-10 max-w-5xl mx-auto flex flex-col items-center text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-lx-border bg-white/[0.03] px-4 py-1.5 text-[10px] font-mono uppercase tracking-[0.18em] text-lx-muted mb-8">
            <span className="w-1.5 h-1.5 rounded-full bg-lx-green animate-pulse" />
            {isAr ? "نظام تشغيل التركيز العميق" : "The deep-focus operating system"}
          </div>
          <h1 className="text-[clamp(36px,6.5vw,80px)] font-black leading-[1.12] tracking-tight mb-8">
            <span className="block text-lx-text mb-3">
              {isAr ? "ليست مجرّد منصة دراسة..." : "Not Just Another Focus App..."}
            </span>
            <span className="block lx-gradient-text">
              {isAr ? "نظام تشغيل متكامل للتركيز العميق." : "An Immersive OS for Deep Focus."}
            </span>
          </h1>

          <p
            className="text-base md:text-xl text-lx-muted max-w-4xl leading-relaxed mb-12"
            dir={isAr ? "rtl" : "ltr"}
          >
            {isAr
              ? "OrbitX يحوّل ساعات التزامك الفعلي إلى وقود يحرّك مجرتك: غرف دراسة حية، نزالات تركيز، أساطيل متحالفة، مستويات وشارات، ورادار حضور يمنع التشتت — كل ذلك في بيئة خالية تماماً من الإعلانات."
              : "OrbitX turns your real commitment hours into celestial fuel: live study rooms, focus duels, allied fleets, levels and badges, plus a presence radar that blocks distraction — all inside an ad-free environment."}
          </p>

          <div className="flex flex-col sm:flex-row items-center gap-4 justify-center w-full sm:w-auto relative z-10">
            <button
              onClick={() => setShowLoginModal(true)}
              className="group relative w-full sm:w-auto overflow-hidden bg-gradient-to-r from-lx-brand via-lx-brand-2 to-lx-cyan rounded-2xl px-12 py-4.5 text-sm font-black text-white shadow-[0_0_50px_rgba(129,140,248,0.35)] hover:shadow-[0_0_70px_rgba(129,140,248,0.5)] transition-all hover:scale-[1.02]"
            >
              <div className="absolute inset-0 bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity" />
              <span className="relative z-10 flex items-center justify-center gap-3">
                <Rocket className="w-5 h-5 group-hover:translate-x-1 group-hover:-translate-y-1 transition-transform" />
                {isAr ? "أطلق المركبة وابدأ الآن" : "Ignite Engine & Focus Now"}
              </span>
            </button>

            <button
              onClick={() =>
                document.getElementById("features")?.scrollIntoView({ behavior: "smooth" })
              }
              className="w-full sm:w-auto bg-white/[0.04] backdrop-blur-xl border border-lx-border hover:border-lx-border-strong rounded-2xl px-10 py-4.5 text-sm font-bold text-lx-muted hover:text-lx-text transition-all flex items-center justify-center gap-2"
            >
              <ChevronDown className="w-4 h-4 text-lx-cyan" />
              <span>{isAr ? "استكشف الميزات" : "Explore features"}</span>
            </button>
          </div>

          {onGuest && (
            <button
              onClick={onGuest}
              className="mt-6 text-lx-muted hover:text-lx-text transition-colors text-sm font-medium flex items-center gap-2 group"
            >
              <Eye className="w-4 h-4 text-lx-brand group-hover:scale-110 transition-transform" />
              {isAr ? "جرّب كمشاهد بدون حساب" : "Try as a guest — no account needed"}
            </button>
          )}

          <div className="mt-14 text-[10px] md:text-xs font-mono tracking-[0.18em] text-lx-muted/80 uppercase flex items-center gap-4 flex-wrap justify-center">
            <span>🛡️ {isAr ? "بدون إعلانات" : "NO ADS"}</span>
            <span className="w-1 h-1 bg-lx-border-strong rounded-full" />
            <span>🌌 {isAr ? "مجتمع لحظي" : "REALTIME MULTIPLAYER"}</span>
            <span className="w-1 h-1 bg-lx-border-strong rounded-full" />
            <span>🛸 {isAr ? "رادار حضور" : "PRESENCE RADAR"}</span>
          </div>
        </div>
      </section>

      {/* =============================================================
          STATS STRIP
         ============================================================= */}
      <section className="py-16 px-6 relative z-10 bg-lx-bg-soft border-t border-lx-border">
        <div className="max-w-6xl mx-auto">
          <div className="lx-card grid grid-cols-2 lg:grid-cols-4 gap-8 md:gap-6 rounded-[2rem] p-8 md:p-12 text-center">
            {stats.map((s, i) => (
              <div key={i} className="flex flex-col items-center justify-center">
                <div className={`w-12 h-12 rounded-2xl border ${s.bg} flex items-center justify-center ${s.color} mb-4`}>
                  <s.icon className="w-5 h-5" />
                </div>
                <div className="text-4xl font-mono font-black text-lx-text leading-none tracking-tight">
                  <CountUp target={s.value} suffix={s.suffix} />
                </div>
                <span className="text-[10px] text-lx-muted font-mono tracking-[0.16em] mt-2 block uppercase">
                  {s.label}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-5 text-center text-[11px] font-mono text-lx-muted/80" dir={isAr ? "rtl" : "ltr"}>
            {isAr
              ? "أرقام حقيقية من داخل المنصة — بدون أرقام تسويقية."
              : "Real numbers from inside the platform — no marketing figures."}
          </p>
        </div>
      </section>

      {/* =============================================================
          WHAT IS ORBITX (3 pillars)
         ============================================================= */}
      <section className="py-20 md:py-28 px-6 relative z-10 bg-lx-bg">
        <div className="max-w-7xl mx-auto">
          <SectionHead
            kicker={isAr ? "ما هو OrbitX؟" : "What is OrbitX?"}
            title={isAr ? "نظام تشغيل يحوّل ساعاتك" : "An operating system that converts your hours"}
            highlight={isAr ? "إلى إنتاج حقيقي محسوس." : "into real, tangible output."}
            sub={isAr
              ? "بثلاثة أركان تعمل معاً، يتحول التشتت إلى انضباط، والانضباط إلى إنجاز."
              : "Three pillars working together turn distraction into discipline, and discipline into achievement."}
          />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {pillars.map((p, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-80px" }}
                transition={{ duration: 0.6, delay: i * 0.1 }}
                className="lx-card lx-card-hover rounded-3xl p-8 text-center"
              >
                <div className={`w-14 h-14 mx-auto rounded-2xl ${p.bg} border ${p.border} flex items-center justify-center ${p.color} mb-5`}>
                  <p.icon className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-black text-lx-text mb-2">{p.title}</h3>
                <p className="text-sm text-lx-muted leading-relaxed">{p.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* =============================================================
          FEATURES
         ============================================================= */}
      <section id="features" className="py-20 md:py-28 px-6 relative z-10 bg-lx-bg-soft border-t border-lx-border">
        <div className="max-w-7xl mx-auto">
          <SectionHead
            kicker={isAr ? "الميزات" : "Features"}
            title={isAr ? "كل ما تحتاجه بيئة تركيز" : "Everything a focus environment needs"}
            highlight={isAr ? "في منصة واحدة." : "in one platform."}
            sub={isAr
              ? "ثماني وحدات متكاملة تغطي التركيز والتحفيز والمجتمع — تعمل مع بعض بانسجام."
              : "Eight integrated modules covering focus, motivation and community — working together in harmony."}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {features.map((f, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.55, delay: (i % 4) * 0.06 }}
                className="group lx-card lx-card-hover rounded-3xl p-6"
              >
                <div className={`w-12 h-12 rounded-2xl bg-white/[0.04] border border-lx-border flex items-center justify-center ${f.color} mb-5`}>
                  <f.icon className="w-5 h-5" />
                </div>
                <h3 className="text-base font-black text-lx-text mb-2">{f.title}</h3>
                <p className="text-sm text-lx-muted leading-relaxed">{f.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* =============================================================
          HOW IT WORKS
         ============================================================= */}
      <section id="how-it-works" className="py-20 md:py-28 px-6 relative z-10 bg-lx-bg border-t border-lx-border">
        <div className="max-w-6xl mx-auto">
          <SectionHead
            kicker={isAr ? "كيف نعمل" : "How it works"}
            title={isAr ? "من إنشاء الحساب" : "From signing up"}
            highlight={isAr ? "إلى أسطورة OrbitX" : "to OrbitX Legend"}
            sub={isAr
              ? "أربع خطوات واضحة تبدأ بها رحلتك في مدار OrbitX."
              : "Four clear steps begin your journey in OrbitX's orbit."}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {steps.map((s, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.55, delay: i * 0.1 }}
                className="relative lx-card lx-card-hover rounded-3xl p-6"
              >
                <div className="text-[11px] font-mono text-lx-brand tracking-[0.18em] mb-4">STEP_0{i + 1}</div>
                <div className="w-12 h-12 rounded-2xl bg-lx-brand/10 border border-lx-brand/20 flex items-center justify-center text-lx-brand mb-5">
                  <s.icon className="w-5 h-5" />
                </div>
                <h3 className="text-base font-black text-lx-text mb-2">{s.title}</h3>
                <p className="text-sm text-lx-muted leading-relaxed">{s.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* =============================================================
          ANTI-CHEAT SHIELD
         ============================================================= */}
      <section id="anti-cheat" className="py-20 md:py-28 px-6 relative z-10 bg-lx-bg-soft border-t border-lx-border scroll-mt-20">
        <div className="max-w-6xl mx-auto">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
            <div className="lg:col-span-6" dir={isAr ? "rtl" : "ltr"}>
              <div className="inline-flex items-center gap-2 font-mono text-xs text-lx-rose tracking-[0.2em] mb-4 uppercase">
                <span className="w-6 h-px bg-lx-rose/50" />
                {isAr ? "درع الحماية من التشتت" : "Anti-Distraction Shield"}
              </div>
              <h3 className="text-[clamp(28px,4vw,44px)] font-black leading-tight mb-6 text-lx-text">
                {isAr ? "إنفاذ حقيقي لوجودك" : "Real enforcement of your presence"}
                <br />
                <span className="text-transparent bg-clip-text bg-gradient-to-l from-lx-rose to-lx-gold">
                  {isAr ? "لا تايمر زائف ولا تحايل." : "No fake timers, no cheating."}
                </span>
              </h3>
              <p className="text-lx-muted text-sm leading-relaxed mb-8">
                {isAr
                  ? "في OrbitX لا يوجد تايمر تتركه وتذهب. النظام يتحقق من حضورك لحظياً، ويحسب فقط الدقائق التي كنت فيها فعلاً أمام الشاشة:"
                  : "In OrbitX there is no timer you can walk away from. The system verifies your presence in real time and counts only the minutes you actually spent at the screen:"}
              </p>
              <div className="space-y-5">
                {shieldPoints.map((sh, index) => (
                  <div key={index} className="flex gap-4">
                    <div className="w-6 h-6 rounded-full bg-lx-rose/10 border border-lx-rose/30 flex items-center justify-center shrink-0 text-xs text-lx-rose mt-1 font-bold">
                      ✓
                    </div>
                    <div>
                      <h4 className="text-xs font-black text-lx-text">{sh.title}</h4>
                      <p className="text-[11px] text-lx-muted leading-relaxed mt-0.5">{sh.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6 lx-card rounded-[2rem] p-6 md:p-8 relative overflow-hidden flex flex-col justify-between border-lx-rose/25 min-h-[400px]">
              <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-lx-rose to-transparent animate-pulse" />
              <div className="flex items-center justify-between border-b border-lx-rose/15 pb-4 mb-5" dir="ltr">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5 text-lx-rose" />
                  <span className="font-mono text-[10px] text-lx-rose font-bold tracking-widest uppercase">
                    FOCUS_INTEGRITY_SHIELD
                  </span>
                </div>
                <span className="text-[10px] text-lx-muted font-mono">STATUS: ARMED</span>
              </div>

              <div className="space-y-3" dir="ltr">
                {[
                  { label: "LIVE PRESENCE RADAR", value: "LIVE", color: "text-lx-green", status: "STABLE" },
                  { label: "FUEL LEAK WHILE AWAY", value: "−1 XP/min", color: "text-lx-rose animate-pulse", status: "ARMED" },
                  { label: "RANDOM AFK CHECK", value: "3x", color: "text-lx-brand", status: "ARMED" },
                  { label: "GHOST / HOST HANDOVER", value: "AUTO", color: "text-lx-cyan", status: "ARMED" },
                ].map((guard, idx) => (
                  <div key={idx} className="bg-black/30 border border-lx-border p-3.5 rounded-xl flex items-center justify-between gap-3">
                    <span className={cn("px-2 py-0.5 rounded border border-lx-border inline-block font-mono text-[10px] uppercase shrink-0", guard.color)}>
                      {guard.status}
                    </span>
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-[11px] text-lx-muted font-mono font-bold shrink-0">{guard.value}</span>
                      <span className="text-[11px] text-lx-text font-bold truncate">{guard.label}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-6 text-center bg-lx-rose/10 border border-lx-rose/20 rounded-xl p-3 text-[10px] text-lx-rose font-mono tracking-wide uppercase">
                {isAr ? "⚠️ تسريب 1 XP لكل دقيقة غياب · الخروج من المحطة مجاني" : "⚠️ 1 XP LEAK PER MINUTE AWAY · LEAVING IS FREE"}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =============================================================
          INTERACTIVE SIMULATOR
         ============================================================= */}
      <section id="simulator" className="py-20 md:py-28 px-6 relative z-10 bg-lx-bg-soft border-t border-lx-border scroll-mt-20">
        <div className="max-w-7xl mx-auto">
          <SectionHead
            kicker={isAr ? "جربها الآن" : "Try it live"}
            title={isAr ? "جرّب كبينة القيادة 🛸" : "Test the cockpit 🛸"}
            sub={isAr
              ? "محاكاة حية ومضغوطة لوحدة التحكم: كل ثانية هنا تمثل دقيقة تركيز. شغّل المحرك لتربح 1 XP، أو فعّل الإنذار وشوف كيف يتسرب الوقود."
              : "A live, compressed control unit: each second here is one focus minute. Start the engine to earn 1 XP, or trigger the alert to watch the fuel leak."}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
            {/* Control Pad */}
            <div className="lg:col-span-4 flex flex-col gap-5 justify-between lx-card p-6 md:p-7 rounded-[2rem] text-start">
              <div>
                <h3 className="text-lg font-black text-lx-text mb-2">{isAr ? "لوحة تفعيل المدارات" : "Orbit activation panel"}</h3>
                <p className="text-xs text-lx-muted leading-relaxed mb-6">
                  {isAr ? "اختر المحطة التي تريد الطفو بداخلها. كل محطة لها مدة وترددات عزل خاصة." : "Pick the station you want to float inside. Each station has its own duration and isolation frequencies."}
                </p>
                <div className="space-y-2.5 dropdown-list">
                  {simStations.map((station) => (
                    <button
                      key={station.id}
                      onClick={() => {
                        setSelectedSimStation(station.id);
                        setSimTime(station.duration);
                        setSimSuccess(false);
                      }}
                      className={cn(
                        "w-full text-start p-4 rounded-xl border text-xs font-bold transition-all flex flex-col gap-1",
                        selectedSimStation === station.id
                          ? "bg-lx-brand/10 border-lx-brand/40 text-lx-text shadow-[0_0_18px_rgba(129,140,248,0.12)]"
                          : "bg-black/30 border-lx-border text-lx-muted hover:text-lx-text hover:border-lx-border-strong",
                      )}
                    >
                      <span>{station.label}</span>
                      <span className="text-[10px] text-lx-muted font-normal">{station.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="border border-lx-brand/15 bg-lx-brand/10 p-4 rounded-2xl relative overflow-hidden">
                <div className="absolute top-0 bottom-0 start-0 w-1 bg-lx-brand" />
                <h4 className="text-xs font-bold text-lx-brand flex items-center gap-1.5 mb-1.5">
                  <Activity size={13} />
                  <span>{isAr ? "بروتوكول تحصيل الـ XP" : "XP accumulation protocol"}</span>
                </h4>
                <p className="text-[11px] text-lx-muted leading-relaxed">
                  {isAr ? "كل دقيقة تركيز حقيقية = 1 XP. تغيب عن الشاشة؟ يتسرب 1 XP لكل دقيقة غياب والجلسة شغّالة." : "Every real focus minute = 1 XP. Away from the screen during a running session? 1 XP leaks per minute away."}
                </p>
              </div>
            </div>

            {/* Interactive Cabin Dashboard */}
            <div className="lg:col-span-8 lx-card rounded-[2rem] p-6 md:p-8 relative overflow-hidden flex flex-col justify-between">
              <div className="absolute inset-0 pointer-events-none opacity-[0.07] bg-[linear-gradient(rgba(129,140,248,0.6)_1px,transparent_1px)] bg-[size:100%_4px]" />
              {simAlertActive && (
                <div className="absolute inset-0 bg-lx-rose/10 z-0 animate-warning-breathe pointer-events-none" />
              )}

              <div className="flex items-center justify-between gap-3 border-b border-lx-border pb-4 mb-6 relative z-10">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-lx-cyan/10 border border-lx-cyan/20 flex items-center justify-center text-lx-cyan shrink-0">
                    <Atom className="w-5 h-5 animate-[spin_6s_linear_infinite]" />
                  </div>
                  <div className="text-start min-w-0">
                    <span className="text-[11px] font-mono text-lx-cyan font-bold tracking-widest block uppercase">
                      ACTIVE SIMULATED SECTOR
                    </span>
                    <span className="text-sm font-black text-lx-text truncate block">
                      {isAr ? "محطة:" : "Station:"} {selectedStationLabel}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="w-2 h-2 rounded-full bg-lx-green animate-pulse" />
                  <span className="text-[10px] text-lx-muted font-mono">DEMO · 1s = 1min</span>
                </div>
              </div>

              <div className="relative z-10 my-auto text-center py-6">
                <div className="absolute top-0 left-1/2 -translate-x-1/2 h-20 w-40 pointer-events-none">
                  {floatingXps.map((fx) => (
                    <motion.div
                      key={fx.id}
                      initial={{ opacity: 1, y: 15 }}
                      animate={{ opacity: 0, y: -45 }}
                      transition={{ duration: 1.2, ease: "easeOut" }}
                      className="absolute left-1/2 -translate-x-1/2 text-lx-green text-xs font-mono font-black whitespace-nowrap"
                    >
                      +1 XP ⚡
                    </motion.div>
                  ))}
                </div>

                <div className="text-[clamp(45px,6vw,70px)] font-mono font-black tracking-tight leading-none text-transparent bg-clip-text bg-gradient-to-b from-white via-lx-brand to-lx-brand-2 mb-2">
                  {formatSimTime(simTime)}
                </div>
                <div className="text-[10px] text-lx-muted font-mono tracking-widest uppercase mb-8">
                  {isAr ? "عدّاد التركيز · مضغوط للعرض" : "FOCUS CHRONOMETER · COMPRESSED DEMO"}
                </div>

                <div className="inline-flex items-center gap-5 bg-black/30 border border-lx-border p-4 rounded-2xl mb-8">
                  <div className="text-start">
                    <div className="text-[10px] text-lx-muted font-mono leading-none mb-1">
                      {isAr ? "رصيد تجريبي · DEMO XP" : "DEMO XP BALANCE"}
                    </div>
                    <div className="text-lg font-black font-mono text-lx-green">{simXp} XP</div>
                  </div>
                  <div className="w-px h-8 bg-lx-border" />
                  <div className="text-start">
                    <div className="text-[10px] text-lx-muted font-mono leading-none mb-1">FUEL LEAK</div>
                    <div className={cn("text-sm font-bold font-mono", simAlertActive ? "text-lx-rose" : "text-lx-text")}>
                      −1 XP / MIN
                    </div>
                  </div>
                </div>

                <AnimatePresence>
                  {simAlertActive && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95, y: 10 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95, y: 10 }}
                      role="alert"
                      aria-live="assertive"
                      className="max-w-md mx-auto p-4 border border-lx-rose/30 bg-lx-rose/10 rounded-xl text-start mb-8"
                    >
                      <div className="flex items-start gap-3">
                        <AlertTriangle className="w-5 h-5 text-lx-rose shrink-0 mt-0.5 animate-bounce" />
                        <div>
                          <h4 className="text-xs font-black text-lx-rose">
                            {isAr ? "خرق الحضور! غادرت الكبينة 🚨" : "Presence breach! You left the cockpit 🚨"}
                          </h4>
                          <p className="text-[11px] text-lx-muted leading-relaxed mt-1">
                            {isAr ? "الوقود يتسرب 1 XP لكل دقيقة غياب. عد خلال" : "Fuel leaks 1 XP per minute away. Return within"}{" "}
                            <b className="text-lx-text font-mono text-xs">
                              {simAlertCountdown}{isAr ? "ث" : "s"}
                            </b>{" "}
                            {isAr ? "قبل أن تتوقف الجلسة." : "before the session stops."}
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 flex gap-2 justify-end">
                        <button
                          onClick={cancelMockDistraction}
                          className="bg-lx-rose hover:bg-lx-rose/85 text-white font-bold text-[10px] px-3.5 py-1.5 rounded-lg transition-colors"
                        >
                          {isAr ? "تأكيد الحضور (إلغاء الإنذار)" : "Confirm presence (cancel alert)"}
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {simSuccess && (
                  <div role="status" aria-live="polite" className="max-w-md mx-auto p-4 border border-lx-green/30 bg-lx-green/10 rounded-xl text-center mb-8">
                    <h4 className="text-xs font-black text-lx-green">
                      {isAr ? "انتهت الرحلة المدارية بنجاح! 🎉" : "Orbital journey completed! 🎉"}
                    </h4>
                    <p className="text-[11px] text-lx-muted mt-1">
                      {isAr ? "اكتملت الجلسة وحصدت XP. مستعد للمزيد؟" : "Session completed and XP earned. Ready for more?"}
                    </p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-lx-border pt-5 relative z-10 select-none">
                <button
                  onClick={toggleSim}
                  className={cn(
                    "flex-1 min-w-[150px] font-black rounded-xl py-3.5 text-xs transition-all flex items-center justify-center gap-2",
                    simActive
                      ? "bg-lx-rose hover:bg-lx-rose/85 text-white"
                      : "bg-gradient-to-r from-lx-brand to-lx-brand-2 text-white hover:brightness-110",
                  )}
                >
                  <Rocket className="w-4 h-4" />
                  <span>
                    {simActive
                      ? isAr ? "إيقاف الجلسة" : "Stop simulation"
                      : isAr ? "إطلاق جلسة المحاكاة" : "Launch simulation"}
                  </span>
                </button>

                <button
                  onClick={triggerMockDistraction}
                  disabled={simAlertActive}
                  className="bg-black/30 hover:bg-white/5 border border-lx-border hover:border-lx-rose/40 text-xs font-bold font-sans text-lx-muted hover:text-lx-rose rounded-xl px-5 py-3.5 transition-all flex items-center justify-center gap-2 disabled:opacity-30 disabled:pointer-events-none"
                >
                  <ShieldAlert className="w-4 h-4 text-lx-rose animate-pulse" />
                  <span>{isAr ? "محاكاة إنذار التشتت" : "Simulate distraction alert"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =============================================================
          BLACK HOLE
         ============================================================= */}
      <section className="py-20 md:py-28 px-6 relative z-10 overflow-hidden bg-lx-bg border-t border-lx-border">
        <div className="absolute inset-0 z-0 pointer-events-none w-full h-full flex items-center justify-center">
          <div className="absolute w-[600px] h-[600px] rounded-full border border-lx-rose/10 bg-gradient-to-tr from-lx-rose/10 via-transparent to-lx-brand/10 filter blur-[80px] animate-cosmic-pulse" />
          <div className="absolute w-[420px] h-[420px] rounded-full border-[10px] border-lx-gold/10 border-t-lx-gold/50 border-b-lx-brand/40" style={{ filter: "blur(18px)", animation: "aura-rotate 16s linear infinite" }} />
          <div className="absolute w-[440px] h-[440px] rounded-full border-[2px] border-dashed border-lx-rose/20" style={{ filter: "blur(4px)", animation: "aura-rotate 28s linear infinite reverse" }} />
          <div className="absolute w-44 h-44 rounded-full bg-black shadow-[0_0_120px_rgba(251,113,133,0.3),0_0_40px_rgba(0,0,0,1)] z-10" />
        </div>

        <div className="relative z-10 max-w-3xl mx-auto text-center py-10 px-4">
          <div className="inline-flex items-center gap-2 bg-lx-rose/10 border border-lx-rose/30 rounded-full px-4 py-1.5 text-[10px] text-lx-rose font-bold tracking-widest mb-8">
            <Flame className="w-3.5 h-3.5 text-lx-rose animate-bounce" />
            {isAr ? "بروتوكول التركيز الجماعي الأسبوعي" : "Weekly Collective Focus Protocol"}
          </div>

          <h3 className="text-[clamp(32px,5vw,60px)] font-black leading-tight mb-8 text-lx-text">
            {isAr ? "تحدي الثقب الأسود" : "The Black Hole Challenge"}
            <br />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-lx-rose via-lx-gold to-lx-brand">
              {isAr ? "ساعات جماعية وجوائز أسبوعية!" : "Pooled hours & weekly bounties!"}
            </span>
          </h3>

          <p className="text-lx-muted text-sm md:text-base leading-relaxed mb-12 max-w-2xl mx-auto" dir={isAr ? "rtl" : "ltr"}>
            {isAr
              ? "يتعاون كل الرواد لجمع ساعات تركيز خارقة واختراق هدف الأسبوع قبل نهايته. إنجزتم المهمة؟ تُفتح جائزة سرية فريدة يستحقها الجميع."
              : "All astronauts collaborate to pool super focus hours and crack the weekly target before it ends. Completed the mission? A unique secret bounty unlocks for everyone."}
          </p>

          <button
            onClick={() => setShowLoginModal(true)}
            className="group relative overflow-hidden bg-lx-rose/10 hover:bg-lx-rose/15 border border-lx-rose/50 rounded-2xl px-12 py-4.5 text-xs font-black text-lx-rose shadow-[0_0_35px_rgba(251,113,133,0.18)] hover:shadow-[0_0_55px_rgba(251,113,133,0.32)] transition-all"
          >
            <span className="relative z-10">{isAr ? "انضم للتحدي الآن" : "Join the challenge now"}</span>
          </button>
        </div>
      </section>

      {/* =============================================================
          AWARENESS / MINDSET
         ============================================================= */}
      <section id="awareness" className="py-20 md:py-28 px-6 relative z-10 bg-lx-bg-soft border-t border-lx-border scroll-mt-20">
        <div className="max-w-7xl mx-auto">
          <div className="mb-12" dir={isAr ? "rtl" : "ltr"}>
            <div className="inline-flex items-center gap-2 font-mono text-xs text-lx-brand-2 tracking-[0.2em] mb-4 uppercase">
              <span className="w-6 h-px bg-lx-brand-2/50" />
              {isAr ? "الوعي وبناء العقلية" : "Awareness & Mindset"}
            </div>
            <h3 className="text-[clamp(28px,4vw,42px)] font-black leading-tight text-lx-text">
              {isAr ? "التركيز ليس ميكانيكياً فقط" : "Focus is not purely mechanical"}
              <br />
              <span className="text-transparent bg-clip-text bg-gradient-to-l from-lx-brand-2 via-lx-brand to-lx-cyan">
                {isAr ? "بل وعي سلوكي يُبنى." : "It is a built behavioral craft."}
              </span>
            </h3>
            <p className="text-lx-muted text-sm max-w-2xl mt-4 leading-relaxed">
              {isAr
                ? "أرشيف الوعي يعرض خمس رؤوس أقلام سلوكية على كرة أرضية تفاعلية، بالإضافة إلى مشغّل قرآن كامل بـ 114 سورة و8 قرّاء — لتغذية العقل والروح معاً."
                : "The awareness archive presents five behavioral insights on an interactive globe, plus a full Quran player with 114 surahs and 8 reciters — feeding both mind and soul."}
            </p>
          </div>
          <InteractiveSecretGlobe />
        </div>
      </section>

      {/* =============================================================
          FAQ
         ============================================================= */}
      <section id="faq" className="py-20 md:py-28 px-6 relative z-10 bg-lx-bg border-t border-lx-border scroll-mt-20">
        <div className="max-w-4xl mx-auto">
          <SectionHead
            kicker={isAr ? "الأسئلة الشائعة" : "FAQ"}
            title={isAr ? "أسئلة يطرحها كل رائد" : "Questions every astronaut asks"}
            highlight={isAr ? "قبل الإقلاع" : "before liftoff"}
            sub={isAr
              ? "أجوبة صريحة مباشرة عن أهم ما يخطر ببالك قبل أن تبدأ."
              : "Honest, direct answers to the most important things on your mind before starting."}
          />
          <div className="space-y-3">
            {faqs.map((item, i) => (
              <details
                key={i}
                className="group lx-card rounded-2xl overflow-hidden"
              >
                <summary className="flex items-center justify-between gap-4 cursor-pointer list-none p-5 md:p-6 text-sm md:text-base font-bold text-lx-text hover:bg-white/[0.03] transition-colors">
                  {item.q}
                  <span aria-hidden="true" className="text-lx-brand shrink-0 transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="px-5 md:px-6 pb-5 md:pb-6 text-sm text-lx-muted leading-relaxed">
                  {item.a}
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* =============================================================
          FINAL CTA
         ============================================================= */}
      <section className="py-20 md:py-28 px-6 relative z-10 bg-lx-bg-soft border-t border-lx-border overflow-hidden">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute left-1/2 -translate-x-1/2 top-0 w-[700px] h-[400px] bg-lx-brand/10 rounded-full blur-[120px]" />
        </div>
        <div className="relative z-10 max-w-3xl mx-auto text-center">
          <div className="inline-flex items-center gap-2 font-mono text-xs text-lx-cyan tracking-[0.2em] mb-6 uppercase">
            <span className="w-6 h-px bg-lx-cyan/50" />
            LAUNCH_WINDOW_OPEN
            <span className="w-6 h-px bg-lx-cyan/50" />
          </div>
          <h2 className="text-[clamp(30px,5vw,54px)] font-black leading-tight mb-6 text-lx-text">
            {isAr ? "جاهز تنطلق في المدار؟" : "Ready to launch into orbit?"}
            <br />
            <span className="lx-gradient-text">
              {isAr ? "مركبتك بانتظار قائدها." : "Your ship awaits its captain."}
            </span>
          </h2>
          <p className="text-lx-muted text-sm md:text-base max-w-xl mx-auto mb-10 leading-relaxed">
            {isAr
              ? "انضم الآن وابدأ أول جلسة تركيز لك. كل دقيقة تركيز حقيقية تُترجم إلى XP يرفع مستواك ورتبتك بين المستكشفين."
              : "Join now and start your first focus session. Every real focus minute becomes XP that raises your level and rank among explorers."}
          </p>
          <button
            onClick={() => setShowLoginModal(true)}
            className="group relative inline-flex items-center gap-3 overflow-hidden bg-gradient-to-r from-lx-brand via-lx-brand-2 to-lx-cyan rounded-2xl px-14 py-5 text-sm font-black text-white shadow-[0_0_50px_rgba(129,140,248,0.35)] hover:shadow-[0_0_70px_rgba(129,140,248,0.5)] transition-all hover:scale-[1.02]"
          >
            <div className="absolute inset-0 bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity" />
            <Rocket className="w-5 h-5 relative z-10 group-hover:-translate-y-1 transition-transform" />
            <span className="relative z-10">{isAr ? "أنشئ حسابك وابدأ الآن" : "Create your account & start now"}</span>
          </button>
        </div>
      </section>
      </main>

      {/* =============================================================
          FOOTER
         ============================================================= */}
      <footer className="bg-lx-bg border-t border-lx-border pt-16 pb-10 px-6 relative z-10 text-start">
        <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-12 mb-14" dir={isAr ? "rtl" : "ltr"}>
          <div className="md:col-span-5">
            <div className={cn("flex items-center gap-3 mb-6", isAr ? "" : "flex-row-reverse")}>
              <div className="relative flex items-center justify-center w-8 h-8">
                <div className="absolute inset-0 border-2 border-lx-brand rounded-full" />
                <div className="absolute w-2.5 h-2.5 bg-lx-brand rounded-full" />
              </div>
              <div className="font-display font-black tracking-[0.2em] text-[18px] text-white">
                ORBIT<span className="text-lx-brand">X</span>
              </div>
            </div>
            <p className="text-xs text-lx-muted leading-relaxed max-w-sm mb-6">
              {isAr
                ? "«OrbitX ليس مجرد مؤقت. إنه نظام تشغيل للتركيز.»"
                : "\"OrbitX isn't a timer. It's an operating system for focus.\""}
            </p>
            <p className="text-xs text-lx-muted/80">
              {isAr
                ? "نظام تشغيل حشد التركيز وإدارة الأداء البشري دون تشتيت. صُمم للطلاب والباحثين وصنّاع المعرفة."
                : "A focus mobilization and human performance management system without distractions. Built for students, researchers, and knowledge builders."}
            </p>
          </div>

          <div className="md:col-span-3">
            <h4 className="text-xs font-black text-lx-text font-sans tracking-wide uppercase mb-5">
              {isAr ? "وحدات النظام" : "System Modules"}
            </h4>
            <ul className="space-y-3 text-[11px] text-lx-muted">
              <li><a href="#features" className="hover:text-lx-brand transition-colors">{isAr ? "الميزات" : "Features"}</a></li>
              <li><a href="#how-it-works" className="hover:text-lx-brand transition-colors">{isAr ? "كيف نعمل" : "How It Works"}</a></li>
              <li><a href="#anti-cheat" className="hover:text-lx-brand transition-colors">{isAr ? "درع الحماية" : "Protection Shield"}</a></li>
            </ul>
          </div>

          <div className="md:col-span-4">
            <h4 className="text-xs font-black text-lx-text font-sans tracking-wide uppercase mb-5">
              {isAr ? "مركز الإرشاد الكوني" : "Cosmic Command Support"}
            </h4>
            <p className="text-[11px] text-lx-muted leading-relaxed mb-4">
              {isAr
                ? "للاستشارات أو الإبلاغ عن اختلالات، تواصل مع القيادة:"
                : "For questions, troubleshooting, or anomalies, contact base camp:"}
            </p>
            <div className="bg-black/30 border border-lx-border p-4 rounded-xl text-left font-mono text-[10px]" dir="ltr">
              <span className="text-lx-brand block font-bold mb-1">PROPRIETARY OS TERMINAL</span>
              <span className="text-lx-muted">{isAr ? "البريد:" : "Email:"} abdalrahmanjarrah1@gmail.com</span>
              <span className="text-lx-muted/80 block mt-1">{isAr ? "المصمم:" : "Creator:"} abdalrahman nabeel Al jarrah</span>
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto pt-8 border-t border-lx-border flex flex-col sm:flex-row items-center justify-between gap-4 text-[10px] text-lx-muted font-mono" dir={isAr ? "rtl" : "ltr"}>
          <div>
            {isAr
              ? "بروتوكول الفضاء أوربت إكس © 2026. تصميم وتطوير"
              : "ORBITX SPACE PROTOCOL © 2026. Developed and Crafted by"}{" "}
            <span className="text-lx-brand font-bold font-sans">abdalrahman nabeel Al jarrah</span>.
          </div>
          <div className="flex items-center gap-1.5" dir="ltr">
            <span>{isAr ? "بريد الدعم:" : "Ground Support Email:"}</span>
            <a href="mailto:abdalrahmanjarrah1@gmail.com" className="text-lx-cyan hover:underline">
              abdalrahmanjarrah1@gmail.com
            </a>
          </div>
        </div>
      </footer>

      {/* Futuristic Cosmic Login Modal */}
      <AnimatePresence>
        {showLoginModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowLoginModal(false)}
              className="absolute inset-0 bg-lx-bg/90 backdrop-blur-xl"
            />
            <motion.div
              ref={loginModalRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="login-modal-title"
              initial={{ scale: 0.9, opacity: 0, y: 30 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 30 }}
              transition={{ type: "spring", damping: 25, stiffness: 180 }}
              className="relative lx-card rounded-[2rem] p-6 md:p-9 w-full max-w-lg border-lx-brand/30 shadow-[0_0_100px_rgba(129,140,248,0.2)] overflow-hidden text-start"
              dir={isAr ? "rtl" : "ltr"}
            >
              <div className="absolute -top-20 -left-20 w-44 h-44 bg-lx-brand/10 rounded-full blur-3xl pointer-events-none" />
              <div className="absolute -bottom-20 -right-20 w-44 h-44 bg-lx-brand-2/10 rounded-full blur-3xl pointer-events-none" />

              <div className="flex items-center justify-between mb-7 pb-4 border-b border-lx-border relative z-10">
                <div className={cn("flex items-center gap-3", isAr ? "" : "flex-row-reverse")}>
                  <div className="w-10 h-10 rounded-xl bg-lx-brand/10 border border-lx-brand/20 flex items-center justify-center text-lx-brand">
                    <Rocket className="w-5 h-5" />
                  </div>
                  <div className="text-start">
                    <h2 id="login-modal-title" className="text-xl font-black text-lx-text font-sans">
                      {isAr ? "بصمة العبور للـ OrbitX" : "OrbitX Transit Signature"}
                    </h2>
                    <p className="text-[11px] text-lx-muted font-mono tracking-wider mt-0.5">
                      LAUNCH_CONTROL_GATEWAY
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowLoginModal(false)}
                  aria-label={isAr ? "إغلاق" : "Close"}
                  className="p-2 border border-lx-border bg-white/5 hover:bg-white/10 text-lx-muted hover:text-lx-text rounded-xl transition-all"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className={cn("relative border border-lx-border bg-black/30 rounded-2xl p-5 flex items-center gap-4 mb-6 overflow-hidden group", isAr ? "" : "flex-row-reverse")}>
                <motion.div
                  animate={{ y: [0, 80, 0] }}
                  transition={{ repeat: Infinity, duration: 4, ease: "easeInOut" }}
                  className="absolute left-0 right-0 h-[1.5px] bg-lx-brand/30 pointer-events-none"
                />
                <div className="w-14 h-14 rounded-2xl border border-lx-brand/30 bg-lx-brand/10 flex items-center justify-center overflow-hidden shrink-0">
                  <Rocket className="w-7 h-7 text-lx-brand animate-pulse" />
                </div>
                <div className="flex-1 text-start">
                  <div className="text-[10px] text-lx-brand font-mono tracking-widest leading-none mb-1 uppercase">PILOT REGISTER STATUS</div>
                  <div className="text-sm font-bold text-lx-text">{isAr ? "رائد فضاء مستكشف" : "Exploring Astronaut"}</div>
                  <div className="text-xs text-lx-muted mt-1">{isAr ? "المدار: بانتظار الترشيح الشخصي" : "Orbit: Awaiting deployment status"}</div>
                </div>
              </div>

              <div className="space-y-3 mb-8 text-xs text-lx-muted bg-black/30 p-5 rounded-2xl border border-lx-border font-sans leading-relaxed text-start">
                <div className="font-black text-lx-text text-sm mb-2">{isAr ? "رحلتك الإنجازية اليوم تشمل:" : "Your achievement journey today includes:"}</div>
                <div className="flex items-start gap-3">
                  <span className="text-lx-brand">🌌</span>
                  <span><strong className="text-lx-text">{isAr ? "غرف دراسة حية" : "Live Study Rooms"}</strong> {isAr ? "بلا تشتت أو مقاطعات إعلانية." : "without distractions or advertisement loops."}</span>
                </div>
                <div className="flex items-start gap-3">
                  <span className="text-lx-brand">⚡</span>
                  <span>{isAr ? "كسب نقاط الخبرة (XP) وترقية الشارات الفضائية." : "Earning XP and upgrading custom space badges."}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowLoginModal(false);
                  onLogin();
                }}
                className="relative w-full group overflow-hidden bg-gradient-to-r from-lx-brand via-lx-brand-2 to-lx-cyan rounded-2xl py-4 text-[16px] font-black text-white shadow-[0_0_35px_rgba(129,140,248,0.3)] hover:shadow-[0_0_55px_rgba(129,140,248,0.45)] transition-all hover:scale-[1.01] flex items-center justify-center gap-3 z-10"
              >
                <div className="absolute inset-0 bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity" />
                <svg className="w-5 h-5 fill-white shrink-0" viewBox="0 0 24 24">
                  <path d="M12.24 10.285V13.4h6.86c-.277 1.56-1.602 4.585-6.86 4.585-4.54 0-8.24-3.765-8.24-8.4s3.7-8.4 8.24-8.4c2.58 0 4.307 1.095 5.298 2.045l2.465-2.37C18.435 1.21 15.62 0 12.24 0 5.58 0 0 5.37 0 12s5.58 12 12.24 12c6.96 0 11.57-4.89 11.57-11.79 0-.795-.085-1.4-.195-1.925H12.24z" />
                </svg>
                <span>{isAr ? "التحليق الفوري الآمن باستخدام Google" : "Fly securely using Google"}</span>
              </button>

              <div className="text-center text-[10px] text-lx-muted/80 font-mono tracking-wide mt-5 uppercase">
                SECURITY CLEARED BY ORBITX SPACE COMMAND PROTOCOL
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
