import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence, MotionConfig, useInView } from "motion/react";
import {
  Play,
  Shield,
  Globe,
  Award,
  Target,
  Zap,
  Rocket,
  Clock,
  Volume2,
  VolumeX,
  X,
  Users,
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
import { isSoftwareOnlyRendering } from "../lib/graphicsTier";
import { callRpc } from "../supabaseAdapter";
import GalaxyHero from "./GalaxyHero";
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
    // Touch devices and reduced-motion users keep the native cursor entirely.
    if (window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const dot = dotRef.current, ring = ringRef.current;
    if (!dot || !ring) return;
    let mx = 0, my = 0, rx = 0, ry = 0;
    const onMove = (e: MouseEvent) => { mx = e.clientX; my = e.clientY; dot.style.transform = `translate(${mx - 4}px, ${my - 4}px)`; };
    const anim = () => { rx += (mx - rx) * 0.15; ry += (my - ry) * 0.15; ring.style.transform = `translate(${rx - 18}px, ${ry - 18}px)`; raf = requestAnimationFrame(anim); };
    let raf = requestAnimationFrame(anim);
    const enter = () => ring.classList.add("hovering");
    const leave = () => ring.classList.remove("hovering");
    const hoverTargets = document.querySelectorAll("a, button, [role='button']");
    document.addEventListener("mousemove", onMove);
    hoverTargets.forEach(el => { el.addEventListener("mouseenter", enter); el.addEventListener("mouseleave", leave); });
    return () => {
      document.removeEventListener("mousemove", onMove);
      hoverTargets.forEach(el => { el.removeEventListener("mouseenter", enter); el.removeEventListener("mouseleave", leave); });
      cancelAnimationFrame(raf);
    };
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
    if (!isInView) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCount(target);
      return;
    }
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
    // rAF can stall entirely (background tab / battery saver) — guarantee
    // the final number lands shortly after the animation window.
    const fallback = setTimeout(() => {
      if (active) setCount(target);
    }, dur + 400);
    return () => {
      active = false;
      clearTimeout(fallback);
    };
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
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isSoundOn, setIsSoundOn] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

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


  // -------------------------------------------------------------
  // Content data (bilingual)
  // -------------------------------------------------------------
  const navLinks = [
    { label: isAr ? "الميزات" : "Features", href: "#features" },
    { label: isAr ? "غرف الدراسة" : "Study rooms", href: "#study-rooms" },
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
      title: isAr ? "القرآن الكريم" : "The Holy Quran",
      desc: isAr
        ? "مشغّل قرآن كامل داخل المنصة: 114 سورة و8 قرّاء."
        : "A full Quran audio player inside the platform: 114 surahs and 8 reciters.",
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
    {
      q: isAr ? "هل OrbitX مجاني؟" : "Is OrbitX free?",
      a: isAr
        ? "نعم، مجاني بالكامل وبدون إعلانات أو أي اشتراكات مدفوعة."
        : "Yes. OrbitX is completely free with no ads or paid subscriptions.",
    },
    {
      q: isAr ? "هل أقدر أدرس مع أصدقائي بنفس الغرفة؟" : "Can I study with friends in the same room?",
      a: isAr
        ? "نعم — انضم لمحطات عامة أو أنشئ محطة خاصة برمز دعوة، وأضف أصدقاءك وشكّل أسطولًا (فريقًا) يتشارك النقاط والمحادثة."
        : "Yes — join public stations or create a private one with an invite code, add friends, and form a fleet (team) that shares XP and chat.",
    },
    {
      q: isAr ? "شو الفرق بين OrbitX وتطبيقات التركيز الفردية؟" : "How is OrbitX different from single-user focus timers?",
      a: isAr
        ? "OrbitX مبني على الحضور الجماعي الحي: ناس حقيقيون يدرسون معك بنفس المحطة مع رادار حضور ونبضات انتباه، فالغياب أثناء الجولة يكلفك نقاطًا — التطبيقات الفردية تتتبعك أنت وحدك."
        : "OrbitX is built around live group presence: real people studying together in stations with attendance radar and attention checks, so going away mid-round costs you XP. Solo timers only track you.",
    },
    {
      q: isAr ? "كيف تحمي المنصة من الغش بالنقاط؟" : "How does OrbitX prevent cheating?",
      a: isAr
        ? "النقاط تُمنح من السيرفر فقط عن دقائق تركيز متحقق منها، ولا تُحسب من جهازك أبدًا — نبضات حضور كل 20 ثانية ونوافذ إثبات انتباه عشوائية وتسريب نقاط عند التشتت تبقي الجلسات نزيهة."
        : "XP is granted only by the server for verified focus minutes — never counted from your device. Presence heartbeats every 20s, randomized attention checks, and XP leak while distracted keep sessions honest.",
    },
    {
      q: isAr ? "هل أحتاج حساب عشان أجرّب؟" : "Do I need an account to try it?",
      a: isAr
        ? "لا — وضع المشاهدة يخليك تتصفح المحطات والنقاشات والتصنيف بدون حساب، والتسجيل يلزم فقط لحفظ تقدمك وXP وأصدقائك."
        : "No — viewer mode lets you browse stations, discussions, and rankings without an account; signing up is only needed to save your progress, XP, and friends.",
    },
  ];

  // Real platform numbers for the stats strip (fall back to platform facts
  // until/if the fetch resolves — never fabricate social proof).
  const [liveStats, setLiveStats] = useState<{
    users: number | null;
    xpTotal: number | null;
  }>({ users: null, xpTotal: null });
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // Aggregate-only RPC (works logged-out; profiles themselves are
        // private-read). Zero/missing values keep the static fallbacks.
        const res = await callRpc("get_public_stats", {});
        if (!alive || !res.success) return;
        const users = Number(res.data?.users);
        const xpTotal = Number(res.data?.xpTotal);
        if (Number.isFinite(users) && users > 0) {
          setLiveStats({
            users,
            xpTotal: Number.isFinite(xpTotal) ? xpTotal : null,
          });
        }
      } catch {
        // keep the static fallbacks below
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const stats = [
    {
      icon: Users,
      color: "text-lx-brand",
      bg: "bg-lx-brand/10 border-lx-brand/20",
      value: liveStats.users ?? 24,
      suffix: liveStats.users != null ? "+" : "/7",
      label:
        liveStats.users != null
          ? isAr
            ? "رائد على متن OrbitX"
            : "Astronauts aboard"
          : isAr
            ? "غرف دراسة لا تنام"
            : "Study rooms never sleep",
    },
    {
      icon: Zap,
      color: "text-lx-cyan",
      bg: "bg-lx-cyan/10 border-lx-cyan/20",
      value: liveStats.xpTotal ?? 5,
      suffix: liveStats.xpTotal != null ? "+" : "",
      label:
        liveStats.xpTotal != null
          ? isAr
            ? "نقطة XP مكتسبة بين الرواد"
            : "XP earned by astronauts"
          : isAr
            ? "دقائق لأول مكافأة XP"
            : "Minutes to the first XP reward",
    },
    {
      icon: Target,
      color: "text-lx-brand-2",
      bg: "bg-lx-brand-2/10 border-lx-brand-2/20",
      value: 100,
      suffix: "",
      label: isAr ? "مستوى حتى الأسطورة" : "Levels to legend",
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

  return (
    <MotionConfig reducedMotion="user">
    <div
      className="orbitx-cursor min-h-screen bg-lx-bg/60 text-lx-text font-sans selection:bg-lx-brand/40 overflow-x-hidden relative"
      dir={isAr ? "rtl" : "ltr"}
    >
      <CustomCursor />
      <a href="#main-content" className="lx-skip-link">
        {isAr ? "تجاوز إلى المحتوى" : "Skip to content"}
      </a>
      {/* Star field background — skipped on software-rendered devices where
          the WebGL galaxy already saturates the GPU/CPU budget. */}
      {!isSoftwareOnlyRendering() && <StarBackground />}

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
          <a href="#" className="flex items-center gap-3 shrink-0 min-h-[44px]" dir="ltr" aria-label="OrbitX home">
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
                className="inline-flex items-center min-h-[44px] text-sm font-bold text-lx-muted hover:text-lx-text transition-colors tracking-wide"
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
              className="p-2.5 min-w-[44px] min-h-[44px] rounded-xl border bg-white/[0.04] border-lx-border text-lx-muted hover:text-lx-brand hover:border-lx-border-strong transition-all flex items-center justify-center"
              title={theme === "default" ? (isAr ? "التبديل للثيم الثاني" : "Switch theme") : (isAr ? "التبديل للثيم الأساسي" : "Switch theme")}
            >
              <Palette className="w-4 h-4" />
            </button>

            <button
              onClick={toggleLanguage}
              aria-label={isAr ? "Switch to English" : "التحويل للعربية"}
              className="p-2.5 min-w-[44px] min-h-[44px] rounded-xl border bg-white/[0.04] border-lx-border text-lx-muted hover:text-lx-text hover:border-lx-border-strong transition-all flex items-center justify-center gap-1.5"
              title={isAr ? "Switch to English" : "التحويل للعربية"}
            >
              <Globe className="w-4 h-4" />
              <span className="text-[11px] font-mono font-bold leading-none hidden sm:inline">
                {lang === "ar" ? "EN" : "AR"}
              </span>
            </button>

            <button
              onClick={toggleAmbientSound}
              aria-pressed={isSoundOn}
              aria-label={isAr ? "مولد الترددات الكونية" : "Cosmic ambient sound"}
              className={cn(
                "hidden sm:flex p-2.5 min-w-[44px] min-h-[44px] items-center justify-center rounded-xl border transition-all",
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
              onClick={() => onLogin()}
              className="hidden sm:flex relative group bg-white hover:bg-white/90 text-black font-black px-5 py-2.5 rounded-xl text-xs tracking-wide transition-all active:scale-[.98] shadow-[0_0_30px_rgba(255,255,255,0.12)] items-center gap-2 font-sans"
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
              className="lg:hidden p-2.5 min-w-[44px] min-h-[44px] rounded-xl border bg-white/[0.04] border-lx-border text-lx-muted hover:text-lx-text transition-all"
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
                    onLogin();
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
            <Rocket className="inline-block w-4 h-4 -mt-0.5 mx-1" aria-hidden="true" /> <strong>{inviterName}</strong>{" "}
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
      <div className="relative">
        <GalaxyHero className="w-full" height="100svh" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-lx-bg via-lx-bg/55 to-transparent" />
        <section className="absolute inset-x-0 bottom-0 z-10 px-6 pb-12 md:pb-16 [@media(max-height:600px)]:pb-6">
          <div className="max-w-5xl mx-auto flex flex-col items-center text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-lx-border bg-black/40 backdrop-blur-md px-4 py-1.5 text-[11px] font-mono uppercase tracking-[0.18em] text-lx-muted mb-6 [@media(max-height:600px)]:mb-3">
              <span className="w-1.5 h-1.5 rounded-full bg-lx-green animate-pulse" />
              {isAr ? "نظام تشغيل التركيز العميق" : "The deep-focus operating system"}
            </div>
            <h1 className="text-[clamp(34px,5.4vw,64px)] font-black leading-[1.15] tracking-tight mb-5 [@media(max-height:600px)]:mb-2">
              <span className="block text-lx-text mb-2">
                {isAr ? "ليست مجرّد منصة دراسة..." : "Not Just Another Focus App..."}
              </span>
              <span className="block lx-gradient-text">
                {isAr ? "نظام تشغيل متكامل للتركيز العميق." : "An Immersive OS for Deep Focus."}
              </span>
            </h1>
            <p className="text-base md:text-lg text-lx-muted max-w-3xl leading-relaxed mb-8 [@media(max-height:600px)]:mb-4" dir={isAr ? "rtl" : "ltr"}>
              {isAr
                ? "OrbitX يحوّل ساعات التزامك الفعلي إلى وقود يحرّك مجرتك: غرف دراسة حية، نزالات تركيز، أساطيل متحالفة، مستويات وشارات، ورادار حضور يمنع التشتت — كل ذلك في بيئة خالية تماماً من الإعلانات."
                : "OrbitX turns your real commitment hours into celestial fuel: live study rooms, focus duels, allied fleets, levels and badges, plus a presence radar that blocks distraction — all inside an ad-free environment."}
            </p>
            <div className="flex flex-col sm:flex-row items-center gap-4 justify-center w-full sm:w-auto relative z-10">
              <button
                onClick={() => onLogin()}
                className="group relative w-full sm:w-auto overflow-hidden bg-gradient-to-r from-lx-brand via-lx-brand-2 to-lx-cyan rounded-2xl px-12 py-4 text-sm font-black text-white shadow-[0_0_50px_rgba(129,140,248,0.35)] hover:shadow-[0_0_70px_rgba(129,140,248,0.5)] transition-all hover:scale-[1.02] active:scale-[.98]"
              >
                <div className="absolute inset-0 bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity" />
                <span className="relative z-10 flex items-center justify-center gap-3">
                  <Rocket className="w-5 h-5 group-hover:translate-x-1 group-hover:-translate-y-1 transition-transform" />
                  {isAr ? "أطلق المركبة وابدأ الآن" : "Ignite Engine & Focus Now"}
                </span>
              </button>
              <button
                onClick={() => document.getElementById("features")?.scrollIntoView({ behavior: "smooth" })}
                className="w-full sm:w-auto bg-white/[0.04] backdrop-blur-xl border border-lx-border hover:border-lx-border-strong rounded-2xl px-10 py-4 text-sm font-bold text-lx-muted hover:text-lx-text transition-all flex items-center justify-center gap-2"
              >
                <ChevronDown className="w-4 h-4 text-lx-cyan" />
                <span>{isAr ? "استكشف الميزات" : "Explore features"}</span>
              </button>
            </div>
            {onGuest && (
              <button
                onClick={onGuest}
                className="mt-6 text-lx-muted hover:text-lx-text transition-colors text-sm font-medium flex items-center gap-2 group min-h-[44px] px-2 [@media(max-height:600px)]:hidden"
              >
                <Eye className="w-4 h-4 text-lx-brand group-hover:scale-110 transition-transform" />
                {isAr ? "جرّب كمشاهد بدون حساب" : "Try as a guest — no account needed"}
              </button>
            )}
            <div className="mt-9 text-[11px] md:text-xs font-mono tracking-[0.18em] text-lx-muted/80 uppercase flex items-center gap-4 flex-wrap justify-center [@media(max-height:600px)]:hidden">
              <span className="inline-flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-lx-green" />
                {isAr ? "بدون إعلانات" : "NO ADS"}
              </span>
              <span aria-hidden="true" className="w-1 h-1 bg-lx-border-strong rounded-full" />
              <span className="inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-lx-cyan" />
                {isAr ? "مجتمع لحظي" : "REALTIME MULTIPLAYER"}
              </span>
              <span aria-hidden="true" className="w-1 h-1 bg-lx-border-strong rounded-full" />
              <span className="inline-flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-lx-brand" />
                {isAr ? "رادار حضور" : "PRESENCE RADAR"}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* =============================================================
          STATS STRIP
         ============================================================= */}
      <section className="py-16 px-6 relative z-10 bg-lx-bg-soft/65 border-t border-lx-border">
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
                <span className="text-[11px] text-lx-muted font-mono tracking-[0.16em] mt-2 block uppercase">
                  {s.label}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-5 text-center text-xs font-mono text-lx-muted/80" dir={isAr ? "rtl" : "ltr"}>
            {isAr
              ? "أرقام حقيقية من داخل المنصة — بدون أرقام تسويقية."
              : "Real numbers from inside the platform — no marketing figures."}
          </p>
        </div>
      </section>

      {/* =============================================================
          WHAT IS ORBITX (3 pillars)
         ============================================================= */}
      <section className="py-16 md:py-24 px-6 relative z-10 bg-lx-bg/60">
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
      <section id="features" className="py-16 md:py-24 px-6 relative z-10 bg-lx-bg-soft/65 border-t border-lx-border">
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
          GROUP STUDY ROOMS (SEO/GEO target)
         ============================================================= */}
      <section id="study-rooms" className="py-16 md:py-24 px-6 relative z-10 bg-lx-bg-soft/65 border-t border-lx-border scroll-mt-20">
        <div className="max-w-6xl mx-auto">
          <SectionHead
            kicker={isAr ? "غرف الدراسة الجماعية" : "Group study rooms"}
            title={isAr ? "ادرس مع ناس حقيقيين —" : "Study live with real people —"}
            highlight={isAr ? "لحظة بلحظة" : "moment by moment"}
            sub={isAr
              ? "مؤقتات التركيز الفردية تفشل لأن ما أحد حولك يلاحظ لما تتهرب. OrbitX يضعك بغرفة دراسة حية: رادار حضور يتحقق منك كل 20 ثانية، نوافذ إثبات انتباه عشوائية، ونقاط يمنحها السيرفر فقط عن دقائق تركيز متحقق منها."
              : "Solo focus timers fail because nobody notices when you slip away. OrbitX puts you in a live study room: a presence radar checks in every 20 seconds, randomized attention checks interrupt drift, and the server grants XP only for verified focus minutes."}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {([
              {
                icon: Users,
                titleAr: "حضور حي حقيقي",
                titleEn: "Real live presence",
                descAr: "محطات عامة وخاصة برمز دعوة — أسماء الأعضاء وأفاتاراتهم تتحرك معك بالمدار، وتشوف مين داخل ومين غادر لحظيًا.",
                descEn: "Public stations and private invite-code rooms — members' names and avatars orbit with you, and you see instantly who joined or left.",
              },
              {
                icon: Zap,
                titleAr: "الغياب يكلّفك نقاطًا",
                titleEn: "Going away costs XP",
                descAr: "إذا بدّلت تبويب أو اختفيت أثناء الجولة، نقاطك تتسرب دقيقة بعد دقيقة وتصل رسالة إنذار للمحادثة — كأن المجموعة كلها شايفتك.",
                descEn: "Switch tabs or vanish mid-round and your XP leaks minute by minute while a warning lands in chat — as if the whole crew saw you slip.",
              },
              {
                icon: Swords,
                titleAr: "تحدَّ أصدقاءك",
                titleEn: "Challenge your friends",
                descAr: "نزالات تركيز 1 ضد 1 بتقدّم لحظي، وأساطيل (فرق حتى 10 أعضاء) بنقاط جماعية ومحادثة خاصة.",
                descEn: "1v1 focus duels with live progress, and fleets (teams up to 10) with shared XP and their own chat.",
              },
              {
                icon: Volume2,
                titleAr: "صوت يساعدك تركز",
                titleEn: "Sound that helps you focus",
                descAr: "مشغل قرآن كريم بأكثر من 13 قارئًا، وأصوات طبيعية (مطر، بحر، نار، رعد، رياح) — من نفس الجلسة وبدون إعلانات.",
                descEn: "A Quran player with 13+ reciters and ambient nature sounds (rain, sea, fire, thunder, wind) — inside the same session, ad-free.",
              },
            ] as const).map((c, i) => (
              <motion.div
                key={c.titleAr}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.55, delay: i * 0.06 }}
                className="group lx-card lx-card-hover rounded-3xl p-6"
              >
                <div className="w-12 h-12 rounded-2xl bg-white/[0.04] border border-lx-border flex items-center justify-center text-lx-brand mb-5">
                  <c.icon className="w-5 h-5" />
                </div>
                <h3 className="text-base font-black text-lx-text mb-2">
                  {isAr ? c.titleAr : c.titleEn}
                </h3>
                <p className="text-sm text-lx-muted leading-relaxed">
                  {isAr ? c.descAr : c.descEn}
                </p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* =============================================================
          HOW IT WORKS
         ============================================================= */}
      <section id="how-it-works" className="py-16 md:py-24 px-6 relative z-10 bg-lx-bg/60 border-t border-lx-border">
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
      <section id="anti-cheat" className="py-16 md:py-24 px-6 relative z-10 bg-lx-bg-soft/65 border-t border-lx-border scroll-mt-20">
        <div className="max-w-6xl mx-auto">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
            <div className="lg:col-span-6" dir={isAr ? "rtl" : "ltr"}>
              <div className="inline-flex items-center gap-2 font-mono text-xs text-lx-rose tracking-[0.2em] mb-4 uppercase">
                <span className="w-6 h-px bg-lx-rose/50" />
                {isAr ? "درع الحماية من التشتت" : "Anti-Distraction Shield"}
              </div>
              <h2 className="text-[clamp(28px,4vw,44px)] font-black leading-tight mb-6 text-lx-text">
                {isAr ? "إنفاذ حقيقي لوجودك" : "Real enforcement of your presence"}
                <br />
                <span className="text-transparent bg-clip-text bg-gradient-to-l from-lx-rose to-lx-gold">
                  {isAr ? "لا تايمر زائف ولا تحايل." : "No fake timers, no cheating."}
                </span>
              </h2>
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
                      <p className="text-xs text-lx-muted leading-relaxed mt-0.5">{sh.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div aria-hidden="true" className="lg:col-span-6 lx-card rounded-[2rem] p-6 md:p-8 relative overflow-hidden flex flex-col justify-between border-lx-rose/25 min-h-[400px]">
              <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-lx-rose to-transparent animate-pulse" />
              <div className="flex items-center justify-between border-b border-lx-rose/15 pb-4 mb-5" dir="ltr">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5 text-lx-rose" />
                  <span className="font-mono text-[11px] text-lx-rose font-bold tracking-widest uppercase">
                    FOCUS_INTEGRITY_SHIELD
                  </span>
                </div>
                <span className="text-[11px] text-lx-muted font-mono">STATUS: ARMED</span>
              </div>

              <div className="space-y-3" dir="ltr">
                {[
                  { label: "LIVE PRESENCE RADAR", value: "LIVE", color: "text-lx-green", status: "STABLE" },
                  { label: "FUEL LEAK WHILE AWAY", value: "−1 XP/min", color: "text-lx-rose animate-pulse", status: "ARMED" },
                  { label: "RANDOM AFK CHECK", value: "3x", color: "text-lx-brand", status: "ARMED" },
                  { label: "GHOST / HOST HANDOVER", value: "AUTO", color: "text-lx-cyan", status: "ARMED" },
                ].map((guard, idx) => (
                  <div key={idx} className="bg-black/30 border border-lx-border p-3.5 rounded-xl flex items-center justify-between gap-3">
                    <span className={cn("px-2 py-0.5 rounded border border-lx-border inline-block font-mono text-[11px] uppercase shrink-0", guard.color)}>
                      {guard.status}
                    </span>
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-[11px] text-lx-muted font-mono font-bold shrink-0">{guard.value}</span>
                      <span className="text-[11px] text-lx-text font-bold truncate">{guard.label}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-6 text-center bg-lx-rose/10 border border-lx-rose/20 rounded-xl p-3 text-[11px] text-lx-rose font-mono tracking-wide uppercase">
                {isAr ? "⚠️ تسريب 1 XP لكل دقيقة غياب · الخروج من المحطة مجاني" : "⚠️ 1 XP LEAK PER MINUTE AWAY · LEAVING IS FREE"}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =============================================================
          BLACK HOLE
         ============================================================= */}
      <section className="py-16 md:py-24 px-6 relative z-10 overflow-hidden bg-lx-bg/60 border-t border-lx-border">
        <div className="absolute inset-0 z-0 pointer-events-none w-full h-full flex items-center justify-center">
          <div className="absolute w-[600px] h-[600px] rounded-full border border-lx-rose/10 bg-gradient-to-tr from-lx-rose/10 via-transparent to-lx-brand/10 filter blur-[80px] animate-cosmic-pulse" />
          <div className="absolute w-[420px] h-[420px] rounded-full border-[10px] border-lx-gold/10 border-t-lx-gold/50 border-b-lx-brand/40" style={{ filter: "blur(18px)", animation: "aura-rotate 16s linear infinite" }} />
          <div className="absolute w-[440px] h-[440px] rounded-full border-[2px] border-dashed border-lx-rose/20" style={{ filter: "blur(4px)", animation: "aura-rotate 28s linear infinite reverse" }} />
          <div className="absolute w-44 h-44 rounded-full bg-black shadow-[0_0_120px_rgba(251,113,133,0.3),0_0_40px_rgba(0,0,0,1)] z-10" />
        </div>

        <div className="relative z-10 max-w-3xl mx-auto text-center py-10 px-4">
          <div className="inline-flex items-center gap-2 bg-lx-rose/10 border border-lx-rose/30 rounded-full px-4 py-1.5 text-[11px] text-lx-rose font-bold tracking-widest mb-8">
            <Flame className="w-3.5 h-3.5 text-lx-rose animate-bounce" />
            {isAr ? "بروتوكول التركيز الجماعي الأسبوعي" : "Weekly Collective Focus Protocol"}
          </div>

          <h2 className="text-[clamp(32px,5vw,60px)] font-black leading-tight mb-8 text-lx-text">
            {isAr ? "تحدي الثقب الأسود" : "The Black Hole Challenge"}
            <br />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-lx-rose via-lx-gold to-lx-brand">
              {isAr ? "ساعات جماعية وجوائز أسبوعية!" : "Pooled hours & weekly bounties!"}
            </span>
          </h2>

          <p className="text-lx-muted text-sm md:text-base leading-relaxed mb-12 max-w-2xl mx-auto" dir={isAr ? "rtl" : "ltr"}>
            {isAr
              ? "يتعاون كل الرواد لجمع ساعات تركيز خارقة واختراق هدف الأسبوع قبل نهايته. إنجزتم المهمة؟ تُفتح جائزة سرية فريدة يستحقها الجميع."
              : "All astronauts collaborate to pool super focus hours and crack the weekly target before it ends. Completed the mission? A unique secret bounty unlocks for everyone."}
          </p>

          <button
            onClick={() => onLogin()}
            className="group relative overflow-hidden bg-lx-rose/10 hover:bg-lx-rose/15 border border-lx-rose/50 rounded-2xl px-12 py-4.5 text-xs font-black text-lx-rose shadow-[0_0_35px_rgba(251,113,133,0.18)] hover:shadow-[0_0_55px_rgba(251,113,133,0.32)] transition-all active:scale-[.98]"
          >
            <span className="relative z-10">{isAr ? "أطلق المركبة وابدأ الآن" : "Ignite Engine & Focus Now"}</span>
          </button>
        </div>
      </section>

      {/* =============================================================
          FAQ
         ============================================================= */}
      <section id="faq" className="py-16 md:py-24 px-6 relative z-10 bg-lx-bg/60 border-t border-lx-border scroll-mt-20">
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
              <motion.div
                key={i}
                initial={{ opacity: 0, x: isAr ? 80 : -80 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true, margin: "-40px" }}
                transition={{ duration: 0.55, delay: i * 0.08 }}
              >
                <details className="group lx-card rounded-2xl overflow-hidden">
                <summary className="flex items-center justify-between gap-4 cursor-pointer list-none p-5 md:p-6 text-sm md:text-base font-bold text-lx-text hover:bg-white/[0.03] transition-colors">
                  {item.q}
                  <span aria-hidden="true" className="text-lx-brand shrink-0 transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="px-5 md:px-6 pb-5 md:pb-6 text-sm text-lx-muted leading-relaxed">
                  {item.a}
                </p>
                </details>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* =============================================================
          FINAL CTA
         ============================================================= */}
      <section className="py-16 md:py-24 px-6 relative z-10 bg-lx-bg-soft/65 border-t border-lx-border overflow-hidden">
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
            onClick={() => onLogin()}
            className="group relative inline-flex items-center gap-3 overflow-hidden bg-gradient-to-r from-lx-brand via-lx-brand-2 to-lx-cyan rounded-2xl px-14 py-5 text-sm font-black text-white shadow-[0_0_50px_rgba(129,140,248,0.35)] hover:shadow-[0_0_70px_rgba(129,140,248,0.5)] transition-all hover:scale-[1.02] active:scale-[.98]"
          >
            <div className="absolute inset-0 bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity" />
            <Rocket className="w-5 h-5 relative z-10 group-hover:-translate-y-1 transition-transform" />
            <span className="relative z-10">{isAr ? "أطلق المركبة وابدأ الآن" : "Ignite Engine & Focus Now"}</span>
          </button>
        </div>
      </section>
      </main>

      {/* =============================================================
          FOOTER
         ============================================================= */}
      <footer className="bg-lx-bg/60 border-t border-lx-border pt-16 pb-10 px-6 relative z-10 text-start">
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
              <li><a href="#features" className="block py-2.5 hover:text-lx-brand transition-colors">{isAr ? "الميزات" : "Features"}</a></li>
              <li><a href="#how-it-works" className="block py-2.5 hover:text-lx-brand transition-colors">{isAr ? "كيف نعمل" : "How It Works"}</a></li>
              <li><a href="#anti-cheat" className="block py-2.5 hover:text-lx-brand transition-colors">{isAr ? "درع الحماية" : "Protection Shield"}</a></li>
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
            <div className="bg-black/30 border border-lx-border p-4 rounded-xl text-left font-mono text-[11px]" dir="ltr">
              <span className="text-lx-brand block font-bold mb-1">PROPRIETARY OS TERMINAL</span>
              <span className="text-lx-muted">{isAr ? "البريد:" : "Email:"} abdalrahmanjarrah1@gmail.com</span>
              <span className="text-lx-muted/80 block mt-1">{isAr ? "المصمم:" : "Creator:"} abdalrahman nabeel Al jarrah</span>
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto pt-8 border-t border-lx-border flex flex-col sm:flex-row items-center justify-between gap-4 text-[11px] text-lx-muted font-mono" dir={isAr ? "rtl" : "ltr"}>
          <div>
            {isAr
              ? "بروتوكول الفضاء أوربت إكس © 2026. تصميم وتطوير"
              : "ORBITX SPACE PROTOCOL © 2026. Developed and Crafted by"}{" "}
            <span className="text-lx-brand font-bold font-sans">abdalrahman nabeel Al jarrah</span>.
          </div>
          <div className="flex items-center gap-1.5" dir="ltr">
            <span>{isAr ? "بريد الدعم:" : "Ground Support Email:"}</span>
            <a href="mailto:abdalrahmanjarrah1@gmail.com" className="block py-2.5 text-lx-cyan hover:underline">
              abdalrahmanjarrah1@gmail.com
            </a>
          </div>
        </div>
      </footer>

    </div>
    </MotionConfig>
  );
}
