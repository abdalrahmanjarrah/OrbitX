const Joyride = React.lazy(() =>
  import("react-joyride").then((m) => ({ default: m.Joyride })),
);
import { playSound } from "../lib/sound";
import { useSiteSettings } from "../lib/siteSettings";
import {
  parseRoute,
  pathForTab,
  pathForDiscussion,
  pathForFleet,
} from "../lib/routes";
import { useRenderLog } from "../firebaseDebug";
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, Component } from "react";
import {
  Leaf,
  Swords,
  Rocket,
  Timer,
  Users,
  Zap,
  Star,
  LogOut,
  LayoutDashboard,
  MessageSquare,
  User as UserIcon,
  Heart,
  ShieldAlert,
  AlertTriangle,
  Volume2,
  VolumeX,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Lock,
  Send,
  Image as ImageIcon,
  Plus,
  X,
  MessageCircle,
  Calendar,
  Shield,
  Trash2,
  Music,
  CloudRain,
  Flame,
  Wind,
  ChevronDown,
  PlayCircle,
  PauseCircle,
  CheckCircle,
  Info,
  Waves,
  TrainFront,
  Mic,
  MicOff,
  Headphones,
  Settings,
  Radio,
  Trophy,
  Menu,
  Square,
  Store,
  BookOpen,
  Target,
  Telescope,
  Award,
  Activity,
  Eye,
  Terminal as TerminalIcon,
  Cpu,
  CheckSquare,
  Bell,
  BarChart3,
  Search, Globe2, UserCircle, UserPlus,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import StarBackground from "../components/StarBackground";

import { cn } from "../lib/utils";
import { showToast } from "../lib/cosmicUI";
import { buildInviteLink } from "../lib/share";
import FeatureBoundary from "../components/FeatureBoundary";
import {
  auth,
  db,
  signInWithGoogle,
  logout,
  handleFirestoreError,
  OperationType,
} from "../firebase";
import { findFirstActiveStationId, leaveStaleStations } from "../lib/stationRepo";
import {
  clearPendingStationId,
  consumePendingStationId,
  stationIdFromPath,
} from "../lib/stationLink";
import { flushUserPrefs, queueUserPrefs } from "../lib/userPrefs";
import { useAuthState } from "react-firebase-hooks/auth";
import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  onSnapshot as originalOnSnapshot,
  query,
  orderBy,
  limit,
  addDoc,
  serverTimestamp,
  updateDoc,
  arrayUnion,
  arrayRemove,
  increment,
  where,
  deleteDoc,
  deleteField,
  writeBatch,
} from "firebase/firestore";
import { FirestoreError } from 'firebase/firestore';

function onSnapshot(...args: any[]) {
    // We try to catch uncaught snapshot errors
    if (args.length === 2 && typeof args[1] === 'function') {
        return originalOnSnapshot(args[0], args[1], (e: any) => {
            console.error('Intercepted onSnapshot error', e, args[0]);
            handleFirestoreError(e, OperationType.GET, 'snapshot_unknown');
        });
    }
    if (args.length === 3 && typeof args[1] === 'function' && typeof args[2] === 'function') {
        const originalError = args[2];
        args[2] = (e: any) => {
            console.error('Intercepted onSnapshot error', e, args[0]);
            originalError(e);
        };
        return originalOnSnapshot(args[0], args[1], args[2]);
    }
    return (originalOnSnapshot as any)(...args);
}


import { SURAHS, BADGES, MeteorEffect, RECITERS, UserData, Fleet, Discussion, Reply, ScheduleItem, Room, Challenge, AwarenessSignal, Message, getTourSteps } from '../shared';
import { getLevelFromXp, getLevelProgress, getLevelColor } from '../lib/levelConfig';
import NotificationsDropdown from './NotificationsDropdown';
import NavPill from './NavPill';
import MobileNavPill from './MobileNavPill';
import DockButton from './DockButton';
import ChallengeModal from './ChallengeModal';
import ArticleModal from './ArticleModal';
import StationCard from './StationCard';
import UserModal from './UserModal';
import NavLink from './NavLink';
import { useLanguage } from "../context/LanguageContext";

// Lazy-Loaded Cinematic Sector Components (Code-Splitting)
const HomeView = React.lazy(() => import('./HomeView'));
const StudyRoomView = React.lazy(() => import('./StudyRoomView'));
const LeaderboardView = React.lazy(() => import('./LeaderboardView'));
const ProfileView = React.lazy(() => import('./ProfileView'));
const DiscussionsView = React.lazy(() => import('./DiscussionsView'));
const ScheduleView = React.lazy(() => import('./ScheduleView'));
const AdminView = React.lazy(() => import('./AdminView'));
const SupportView = React.lazy(() => import('./SupportView'));
const BlackHolesView = React.lazy(() => import('./BlackHolesView'));
const AwarenessView = React.lazy(() => import('./AwarenessView'));
const ChallengesHubView = React.lazy(() => import('./ChallengesHubView'));
const FleetsView = React.lazy(() => import('./FleetsView'));
const FriendsView = React.lazy(() => import('./FriendsView').then((m) => ({ default: m.FriendsView })));
const UserSearchView = React.lazy(() => import('../components/UserSearchView').then((m) => ({ default: m.UserSearchView })));

export default function Dashboard({
  user,
  onLogout,
  onLogin,
}: {
  user: UserData | null;
  onLogout: () => void;
  onLogin?: () => void;
}) {
  const { lang, isAr, t, toggleLanguage } = useLanguage();
  useRenderLog("Dashboard", { userEmail: user?.email });
  const isGuest = !!user?.isGuest;
  const guestAllowedTabs = ["home", "discussions", "leaderboard", "blackholes"] as const;
  const { settings: siteSettings, loadState: siteSettingsLoadState } =
    useSiteSettings();
  // Set on popstate: the next URL-sync write is a correction to an entry
  // already in history, so it must replaceState (not push) or Back loops.
  const pendingPopCorrectionRef = useRef(false);
  const [activeTab, setActiveTab] = useState<
    | "home"
    | "search"
    | "profile"
    | "discussions"
    | "schedule"
    | "admin"
    | "leaderboard"
    | "awareness"
    | "blackholes"
    | "fleets"
    | "support"
    | "friends"
    | "challenges"
  >(() => {
    const parsed = parseRoute(window.location.pathname).tab ?? "home";
    // Deep-link entry guard: never even mount restricted tabs from the URL
    // (guests, non-admins on /admin).
    if (isGuest && !(guestAllowedTabs as readonly string[]).includes(parsed as string))
      return "home";
    if (parsed === "admin" && user.role !== "admin") return "home";
    return parsed;
  });
  const [activeStation, setActiveStation] = useState<string | null>(null);
  // Station opened from a shared /station/<id> link (deep link wins over the
  // recovered-session auto-load below).
  const [enteredViaLinkId, setEnteredViaLinkId] = useState<string | null>(() =>
    consumePendingStationId(),
  );

  // Browser Back/Forward: leaving the station path exits the station;
  // arriving on a station path opens it (as a link entry). Station entry/exit
  // URLs are written by the main URL-sync effect below (push on navigation).
  useEffect(() => {
    const handlePopState = () => {
      pendingPopCorrectionRef.current = true;
      const stationId = stationIdFromPath(window.location.pathname);
      if (!stationId) {
        setActiveStation(null);
        setEnteredViaLinkId(null);
      } else {
        setEnteredViaLinkId(stationId);
        setActiveStation(stationId);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const handleExitStation = useCallback(() => {
    pendingPopCorrectionRef.current = false;
    clearPendingStationId();
    // Leaving a station rewrites the current entry instead of pushing a new
    // one: Back used to re-open the station you just left, and a rejected
    // /station/<id> link stayed stuck in the bar forever.
    if (window.location.pathname.startsWith("/station/")) {
      window.history.replaceState({}, "", pathForTab(activeTab));
    }
    setActiveStation(null);
    setEnteredViaLinkId(null);
    setSelectedUserId(null);
  }, [activeTab]);

  // Closing a user modal must not push a new history entry (Back used to
  // reopen the same profile): rewrite the /u/<id> entry in place.
  const closeSelectedUser = useCallback(() => {
    setSelectedUserId(null);
    if (window.location.pathname.startsWith("/u/")) {
      window.history.replaceState({}, "", pathForTab(activeTab));
    }
  }, [activeTab]);

  // Automatically pull the user back into their active station if they are already in one (e.g., opened in a new tab or recovered session)
  useEffect(() => {
    if (!user?.uid) return;

    if (enteredViaLinkId) {
      setActiveStation(enteredViaLinkId);
      return;
    }

    // A deep link the user chose on purpose (/u/x, /discussions/x, /fleets/...)
    // must not be replaced by a station just because one is still active.
    const initialPath = initialPathRef.current;
    if (initialPath !== "/" && !parseRoute(initialPath).stationId) return;

    try {
      findFirstActiveStationId(user.uid).then((activeRoomId) => {
        if (activeRoomId) {
          console.log("[Dashboard] Auto-loaded active station:", activeRoomId);
          // Never overwrite a station the user explicitly entered meanwhile
          // (e.g. a just-created station): the lookup races manual entry.
          setActiveStation((prev) => prev ?? activeRoomId);
          // Self-heal stale memberships so old stations stop resurrecting.
          leaveStaleStations(user.uid, activeRoomId).catch(() => {});
        }
      }).catch((err) => {
        console.warn("[Dashboard] Error looking up active user stations on mount:", err);
      });
    } catch (e) {
      console.warn("[Dashboard] Error in active station lookup effect:", e);
    }
  }, [user?.uid, enteredViaLinkId]);

  const [selectedUserId, setSelectedUserId] = useState<string | null>(
    () => parseRoute(window.location.pathname).userId ?? null
  );
  const [discussionId, setDiscussionId] = useState<string | null>(
    () => parseRoute(window.location.pathname).discussionId ?? null
  );
  const [fleetLink, setFleetLink] = useState<{
    id: string;
    name?: string;
  } | null>(() => {
    const id = parseRoute(window.location.pathname).fleetId;
    return id ? { id } : null;
  });
  const [runTour, setRunTour] = useState(false);
  const [tourRunKey, setTourRunKey] = useState(0);
  const tourAutoStartedRef = useRef(false);
  const initialPathRef = useRef(window.location.pathname);
  const tourMissingStepsRef = useRef(0);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const tourLiveRef = useRef({ station: false, seenTour: false, wizardDone: false });
  const [scrolled, setScrolled] = useState(false);
  const activityTimeoutRef = useRef<any>(null);

  useEffect(() => {
    return () => {
      if (activityTimeoutRef.current) {
        clearTimeout(activityTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Removed automatically forced onboarding tutorial round/flow.
  // Optional button in top bar triggers tour manually.

  const TOUR_TAB_BY_TARGET: Record<string, string> = {
    ".tour-step-home": "home",
    ".tour-step-create-station": "home",
    ".tour-step-schedule": "schedule",
    ".tour-step-challenges": "challenges",
    ".tour-step-blackholes": "blackholes",
    ".tour-step-discussions": "discussions",
    ".tour-step-fleets": "fleets",
    ".tour-step-leaderboard": "leaderboard",
    ".tour-step-profile": "profile",
    ".tour-step-support": "support",
  };
  const TOUR_FEATURE_BY_TARGET: Record<string, string> = {
    ".tour-step-challenges": "challenges",
    ".tour-step-blackholes": "blackholes",
    ".tour-step-discussions": "discussions",
    ".tour-step-fleets": "fleets",
  };

  // Ending the tour is the ONLY path that writes "seen" (local + server).
  // A run where steps went missing (target_not_found) is NOT marked seen:
  // the user never actually saw those steps, so the tour may offer itself
  // again instead of silently burning the one chance.
  const endTour = (markSeen: boolean) => {
    setRunTour(false);
    if (!markSeen) return;
    localStorage.setItem("hasSeenTour_v3", "true");
    if (user?.uid && !user.isGuest) {
      // Persist server-side NOW (not debounced) so a refresh right after
      // finishing never resurrects the tour on any device.
      queueUserPrefs(user.uid, { hasSeenTour: true });
      flushUserPrefs();
      // shortcut: the prefs writer resolves even when the server write
      // fails, so re-send once shortly after (idempotent merge) instead
      // of trusting a single flight.
      window.setTimeout(() => {
        queueUserPrefs(user.uid, { hasSeenTour: true });
        flushUserPrefs();
      }, 1500);
    }
  };

  // Fresh remount per launch (key bump): a tour left stuck at a beacon
  // otherwise resumes mid-tour on relaunch instead of starting over.
  const tourStartTimerRef = useRef<number | null>(null);
  const startTour = (delayMs = 0) => {
    tourMissingStepsRef.current = 0;
    setTourRunKey((k) => k + 1);
    setRunTour(false);
    if (tourStartTimerRef.current) window.clearTimeout(tourStartTimerRef.current);
    tourStartTimerRef.current = window.setTimeout(
      () => setRunTour(true),
      Math.max(delayMs, 60),
    );
  };

  // Desktop pills and the mobile bottom bar share tour-step classes; the
  // resolver picks the VISIBLE copy (a display:none ancestor can never be
  // spotlit, and joyride polls the first match forever).
  const visibleTourTarget = (selector: string): HTMLElement | null =>
    (Array.from(document.querySelectorAll(selector)).find(
      (el) => el.getClientRects().length > 0,
    ) as HTMLElement | undefined) ?? null;

  // Live snapshot for the delayed auto-start recheck below.
  useEffect(() => {
    tourLiveRef.current = {
      station: !!activeStation,
      seenTour: !!(user as any)?.hasSeenTour,
      wizardDone: !!(user as any)?.completedWizard,
    };
  }, [user, activeStation]);

  // Entering a station unmounts the tour UI; without this the tour would
  // silently resume from step 0 on exit and yank the user out of place.
  useEffect(() => {
    if (activeStation) {
      // A pending tour launch must not fire after the user is inside a
      // station (it would restart the tour from step 0 on exit).
      if (tourStartTimerRef.current) {
        window.clearTimeout(tourStartTimerRef.current);
        tourStartTimerRef.current = null;
      }
      setRunTour(false);
    }
  }, [activeStation]);

  // Esc must END the tour: joyride's own dismiss actions only close the
  // current tooltip and advance (continuous mode), which users read as
  // "it keeps kicking me out".
  useEffect(() => {
    if (!runTour) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") endTour(tourMissingStepsRef.current === 0);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runTour, user?.uid]);

  const handleJoyrideCallback = (data: any) => {
    const { status, step } = data;
    if (data.type === "error:target_not_found" || status === "target_not_found") {
      tourMissingStepsRef.current += 1;
      return;
    }
    if (["finished", "skipped"].includes(status)) {
      endTour(tourMissingStepsRef.current === 0);
      return;
    }
    // Fallback tab switch (the per-step `before` hook does this BEFORE the
    // step renders). Targets may be resolver functions now, hence the
    // string guard. Derived from the target itself, not array index:
    // mobile/desktop step lists differ in length.
    const tab =
      typeof step?.target === "string"
        ? TOUR_TAB_BY_TARGET[step.target]
        : undefined;
    if (tab && tab !== activeTabRef.current)
      handleTabChange(tab as typeof activeTab);
  };

  const focusTabs = isGuest
    ? ["home", "blackholes"]
    : ["home", "schedule", "challenges", "blackholes"];
  const communityTabs = isGuest
    ? ["discussions", "leaderboard"]
    : ["search", "discussions", "fleets", "friends", "leaderboard", "awareness"];
  const profileTabs = isGuest ? [] : ["profile", "admin", "support"];

  let currentCategory = "focus";
  if (communityTabs.includes(activeTab as string)) currentCategory = "community";
  else if (profileTabs.includes(activeTab as string)) currentCategory = "profile";

  const setCategory = (cat: string) => {
    if (cat === "focus") handleTabChange("home");
    if (cat === "community") handleTabChange(isGuest ? "leaderboard" : "search");
    if (cat === "profile") handleTabChange(isGuest ? "home" : "profile");
  };

  const handleInviteCopy = async () => {
    try {
      await navigator.clipboard.writeText(buildInviteLink(user.uid));
      showToast(
        isAr
          ? "تم نسخ رابط دعوتك — لما يسجل صديقك تكسب 100 XP! 🚀"
          : "Invite link copied — once your friend joins you earn 100 XP! 🚀",
        "success",
      );
    } catch (err) {
      console.warn("Failed copying invite link:", err);
    }
  };

  const handleTabChange = (tab: typeof activeTab) => {
    // User-initiated navigation: any pending pop correction is stale.
    pendingPopCorrectionRef.current = false;
    // Site-settings feature toggles: a disabled feature's tab cannot open.
    const featureKey =
      tab === "challenges"
        ? "challenges"
        : tab === "fleets"
          ? "fleets"
          : tab === "discussions"
            ? "discussions"
            : tab === "blackholes"
              ? "blackholes"
              : null;
    if (featureKey && siteSettings.features[featureKey] === false) {
      setActiveTab("home");
      return;
    }
    if (isGuest && !(guestAllowedTabs as readonly string[]).includes(tab as string)) {
      setActiveTab("home");
      return;
    }
    if (tab === "admin" && user?.role !== "admin") {
      setActiveTab("home");
      return;
    }
    // Leaving a section drops its deep-link context so the URL follows the
    // tab again (stale discussion/fleet ids otherwise pin the URL forever).
    if (tab !== "discussions") setDiscussionId(null);
    if (tab !== "fleets") setFleetLink(null);
    setSelectedUserId(null);
    setActiveTab(tab);
    let activity = "في لوحة القيادة المركزية";
    if (tab === "profile") activity = "يعاين الهوية الفضائية";
    if (tab === "discussions") activity = "في مجلس الحكماء الفضائي";
    if (tab === "schedule") activity = "يبرمج مسار الرحلة";
    if (tab === "leaderboard") activity = "يراقب لوحة الصدارة المجرية 🏆";
    if (tab === "admin") activity = "في غرفة القيادة العليا 🛡️";
    if (tab === "awareness") activity = "يستقبل إشارات الوعي 📡";
    if (tab === "challenges") activity = "يستعد لإطلاق نزال التركيز";
    if (tab === "blackholes") activity = "يتفادى الثقوب السوداء 🌌";
    if (tab === "fleets") activity = "يدير الأسطول المجري 🌌";
    if (tab === "support") activity = "يرفع اقتراحات للدعم الفني 📡";
    if (tab === "search") activity = "يستكشف رواد الفضاء الجدد 📡";

    if (activityTimeoutRef.current) {
      clearTimeout(activityTimeoutRef.current);
    }
    activityTimeoutRef.current = setTimeout(() => {
      updateDoc(doc(db, "users", user.uid), { currentActivity: activity }).catch(() => {});
    }, 4000);
  };

  // Keep the URL in sync with the open view so every place has a shareable
  // link (/leaderboard, /u/<id>, /discussions/<id>, /station/<id>).
  useEffect(() => {
    if (!user) return;
    // A *valid* station path we have not entered yet (deep-link load) must not
    // be clobbered; a malformed one falls through so it rewrites to home.
    if (!activeStation && stationIdFromPath(window.location.pathname)) return;
    const desired = activeStation
      ? `/station/${activeStation}`
      : selectedUserId
        ? `/u/${selectedUserId}`
        : activeTab === "discussions" && discussionId
          ? pathForDiscussion(discussionId)
          : activeTab === "fleets" && fleetLink
            ? pathForFleet(fleetLink)
            : pathForTab(activeTab);
    if (window.location.pathname !== desired) {
      // Same fleet, prettier slug arrived: swap URL without a new history
      // entry so Back doesn't land on the unslugged twin link.
      const sameFleet =
        !!fleetLink &&
        parseRoute(window.location.pathname).fleetId === fleetLink.id;
      // Consume the pop-correction flag on write: replace, never push a copy
      // of an entry Back just landed on (that would loop Back forever).
      const replaceInsteadOfPush = sameFleet || pendingPopCorrectionRef.current;
      pendingPopCorrectionRef.current = false;
      if (replaceInsteadOfPush) window.history.replaceState({}, "", desired);
      else window.history.pushState({}, "", desired);
    }
  }, [activeTab, activeStation, selectedUserId, discussionId, fleetLink]);

  // Back/forward: restore the view encoded in the URL.
  useEffect(() => {
    const onPop = () => {
      if (!user) return;
      pendingPopCorrectionRef.current = true;
      const parsed = parseRoute(window.location.pathname);
      if (parsed.stationId) {
        setActiveStation(parsed.stationId);
        return;
      }
      setActiveStation(null);
      setSelectedUserId(parsed.userId ?? null);
      setDiscussionId(parsed.discussionId ?? null);
      setFleetLink(parsed.fleetId ? { id: parsed.fleetId } : null);
      if (parsed.tab && parsed.tab !== activeTab) handleTabChange(parsed.tab);
      // handleTabChange clears the flag (user-nav semantics) — re-set it
      // after, so the correction this pop triggers still replaces.
      pendingPopCorrectionRef.current = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Fall back home when the active tab is unavailable: feature toggled off,
  // a guest-only restriction, or owner-only system map. This also covers
  // deep-linked initial tabs (the URL is parsed before any click guard).
  useEffect(() => {
    if (!user) return;
    const guestBlocked =
      isGuest && !(guestAllowedTabs as readonly string[]).includes(activeTab as string);
    const adminBlocked = activeTab === "admin" && user.role !== "admin";
    const disabled =
      (activeTab === "challenges" && !siteSettings.features.challenges) ||
      (activeTab === "fleets" && !siteSettings.features.fleets) ||
      (activeTab === "discussions" && !siteSettings.features.discussions) ||
      (activeTab === "blackholes" && !siteSettings.features.blackholes);
    if (guestBlocked || adminBlocked || disabled) setActiveTab("home");
  }, [activeTab, siteSettings.features, isGuest, user?.role]);

  // Auto-start the guided tour once for brand-new accounts that have not
  // seen it (local flag OR server prefs). Veterans who never took it can
  // still launch it manually from the header button.
  useEffect(() => {
    if (!user || user.isGuest || runTour || tourAutoStartedRef.current) return;
    if (localStorage.getItem("hasSeenTour_v3") === "true") return;
    if ((user as any).hasSeenTour) return;
    const isNewUser = !(user.totalFocusMinutes || 0) && !user.fleetId;
    if (!isNewUser) return;
    tourAutoStartedRef.current = true;
    const t = setTimeout(() => {
      // Re-check at fire time: 1.2s is enough for a station deep-link to
      // load, the wizard to open, or hydration to deliver hasSeenTour.
      const live = tourLiveRef.current;
      if (live.station || live.seenTour || live.wizardDone) return;
      if (localStorage.getItem("hasSeenTour_v3") === "true") return;
      if (activeTabRef.current !== "home") handleTabChange("home");
      startTour(400);
    }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  // Early returns live BELOW every hook (rules of hooks): returning before
  // the effects above crashed the app on station entry ("Rendered fewer
  // hooks than expected") because the hook count changed between renders.
  if (!user) return null;

  // Fail-open only once settings have actually resolved (ready/error/missing
  // table): while idle the defaults would wrongly show the shell under
  // maintenance or with disabled features.
  if (siteSettingsLoadState === "idle") {
    return (
      <div className="min-h-screen bg-space-dark flex items-center justify-center">
        <Rocket className="w-12 h-12 text-indigo-400 animate-bounce" />
      </div>
    );
  }

  // Site maintenance (admin-controlled from the panel settings): non-admins
  // (guests included) are blocked everywhere, including inside stations.
  // Admins always bypass — the owner can never lock themselves out.
  if (siteSettings.maintenance.enabled && user.role !== "admin") {
    return (
      <div className="min-h-screen bg-space-dark flex items-center justify-center p-6" dir={isAr ? "rtl" : "ltr"}>
        <div className="max-w-md w-full text-center bg-[#080b1a]/80 backdrop-blur-xl border border-indigo-400/25 rounded-[2.5rem] p-10 shadow-[0_0_80px_rgba(30,27,75,0.8)]">
          <Rocket className="w-14 h-14 text-indigo-400 mx-auto mb-5 animate-pulse" />
          <h1 className="text-2xl font-black font-display text-white mb-3">
            {isAr ? "الموقع في حالة صيانة" : "Under Maintenance"}
          </h1>
          <p className="text-sm text-gray-300 leading-relaxed">
            {siteSettings.maintenance.message ||
              (isAr
                ? "نعمل على تحسينات جوهرية ونرجع بعد قليل."
                : "We're applying core improvements and will be right back.")}
          </p>
        </div>
      </div>
    );
  }

  if (activeStation) {
    return (
      <>
        {/* Profile clicks inside a station must open here, not on exit. */}
        <AnimatePresence>
          {selectedUserId && (
            <UserModal
              userId={selectedUserId}
              currentUserId={user.uid}
              currentUser={user}
              onClose={closeSelectedUser}
            />
          )}
        </AnimatePresence>
      <React.Suspense fallback={
        <div className="min-h-screen bg-space-dark flex flex-col items-center justify-center relative">
          <Rocket className="w-12 h-12 text-indigo-400 animate-bounce" />
          <p className="text-xs text-indigo-300 font-mono tracking-widest mt-4 animate-pulse">
            {isAr ? "بروتوكول تهيئة المحطة..." : "INITIALIZING SECTOR PORTAL..."}
          </p>
        </div>
      }>
        <FeatureBoundary name="station">
          <StudyRoomView
            key={activeStation}
            user={user}
            stationId={activeStation}
            enteredViaLink={activeStation === enteredViaLinkId}
            onExit={handleExitStation}
            onSelectUser={setSelectedUserId}
          />
        </FeatureBoundary>
      </React.Suspense>
      </>
    );
  }

  // Steps rebuilt per render from the live DOM contract:
  // - target is a resolver picking the VISIBLE copy (shared classes).
  // - `before` switches tab BEFORE joyride polls for the target (waiting
  //   for the step event meant the first step of each category was always
  //   swallowed: its pill only renders inside that category).
  // - steps for features the admin turned off are dropped (their pills do
  //   not render and the tab guard would bounce the tour home).
  // Width threshold matches the CSS `md:` breakpoint (768), not 1024.
  const tourSteps = getTourSteps(window.innerWidth < 768)
    .filter((s: any) => {
      const fk = TOUR_FEATURE_BY_TARGET[s.target as string];
      if (fk && siteSettings.features?.[fk] === false) return false;
      if (!isGuest) return true;
      return ["body", ".tour-step-home", ".tour-step-discussions", ".tour-step-leaderboard", ".tour-step-blackholes", ".tour-step-stats"].includes(s.target);
    })
    .map((s: any) => {
      const selector =
        typeof s.target === "string" && s.target !== "body"
          ? (s.target as string)
          : null;
      const tab = selector ? TOUR_TAB_BY_TARGET[selector] : undefined;
      return {
        ...s,
        ...(selector ? { target: () => visibleTourTarget(selector) } : {}),
        ...(selector === ".tour-step-create-station"
          ? { targetWaitTimeout: 4000 }
          : {}),
        ...(tab
          ? {
              before: async () => {
                if (tab !== activeTabRef.current) {
                  handleTabChange(tab as typeof activeTab);
                  await new Promise((r) => setTimeout(r, 450));
                }
              },
            }
          : {}),
      };
    });

  return (
    <div className="min-h-screen relative flex flex-col font-sans overflow-x-hidden selection:bg-indigo-500/30 selection:text-indigo-200" dir={isAr ? "rtl" : "ltr"}>
      {/* Background Ambience */}
      <div className="fixed inset-0 bg-space-dark z-[-2]" />
      <StarBackground />
      <div className="fixed inset-0 opacity-[0.03] pointer-events-none mix-blend-overlay z-[-1]" style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`, backgroundRepeat: 'repeat' }} />
      
      {/* Cosmic Gradient Overlays */}
      <div className="fixed top-[-10%] -left-64 w-[600px] h-[600px] bg-indigo-600/10 rounded-full blur-[120px] pointer-events-none mix-blend-screen z-[-1]" />
      <div className="fixed top-1/2 -right-64 w-[800px] h-[800px] bg-fuchsia-600/5 rounded-full blur-[150px] pointer-events-none mix-blend-screen z-[-1]" />

      <React.Suspense fallback={null}>
        <Joyride
        key={tourRunKey}
        steps={tourSteps}
        run={runTour}
        continuous
        options={{
          buttons: ["back", "skip", "close", "primary"],
          showProgress: true,
          closeButtonAction: "skip",
          dismissKeyAction: false,
          overlayClickAction: false,
        }}
        onEvent={handleJoyrideCallback}
        styles={{
           // @ts-ignore
          options: {
            primaryColor: "#6366f1", backgroundColor: "#0b0c16", textColor: "#fff", arrowColor: "#0b0c16", zIndex: 1000,
          },
        }}
        locale={{ back: "السابق", close: "إغلاق", last: "إنهاء", next: "التالي", nextWithProgress: "التالي ({current} من {total})", skip: "تخطي" }}
      />
      </React.Suspense>

      <AnimatePresence>
        {selectedUserId && (
          <UserModal
            userId={selectedUserId}
            currentUserId={user.uid}
            currentUser={user}
            onClose={closeSelectedUser}
          />
        )}
      </AnimatePresence>

      {/* Modern Floating Top Nav */}
      <nav 
        className={cn(
           "fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-7xl rounded-full transition-all duration-500 px-2 py-2 flex items-center justify-between border",
           scrolled 
             ? "bg-space-dark/80 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.6)] border-white/10"
             : "bg-space-dark/40 backdrop-blur-md border-transparent shadow-[0_8px_32px_rgba(0,0,0,0.3)]"
        )}
      >
        <div className="flex items-center min-w-0">
            {/* Desktop Animated Logo */}
            <div className="hidden md:flex items-center gap-2 pr-2 pl-6 cursor-pointer group" onClick={() => handleTabChange("home")}>
              <div className="relative flex items-center justify-center w-8 h-8">
                <div className="absolute inset-0 border-2 border-indigo-500/30 rounded-full"></div>
                <div className="absolute inset-0 border-2 border-transparent border-t-indigo-400 border-l-fuchsia-400 rounded-full animate-[spin_4s_linear_infinite]"></div>
                <div className="absolute inset-1 border-2 border-transparent border-b-cyan-400 border-r-indigo-400 rounded-full animate-[spin_3s_linear_infinite_reverse]"></div>
                <div className="absolute w-2 h-2 bg-white rounded-full shadow-[0_0_10px_rgba(255,255,255,0.8)] z-10 group-hover:scale-125 transition-transform" />
              </div>
              <span className="font-display font-black text-white text-xl tracking-wider uppercase drop-shadow-md">
                Orbit<span className="text-transparent bg-clip-text bg-gradient-to-l from-indigo-400 to-fuchsia-400">X</span>
              </span>
            </div>

            {/* Contextual Sub-Nav Categories */}
            <div className="hidden md:flex min-w-0 max-w-full overflow-x-auto no-scrollbar items-center bg-black/40 p-1 rounded-full border border-white/5">
              {currentCategory === "focus" && (
                <>
                  <NavPill icon={<LayoutDashboard size={14} />} label={t("nav.home", "المحطات")} active={activeTab === "home"} onClick={() => handleTabChange("home")} className="tour-step-home" />
                  {!isGuest && <NavPill icon={<Calendar size={14} />} label={t("nav.schedule", "الجدول")} active={activeTab === "schedule"} onClick={() => handleTabChange("schedule")} className="tour-step-schedule" />}
                  {!isGuest && siteSettings.features.challenges && <NavPill icon={<Swords size={14} />} label={t("nav.challenges", "النزالات")} active={activeTab === "challenges"} onClick={() => handleTabChange("challenges")} className="tour-step-challenges" />}
                  {siteSettings.features.blackholes && <NavPill icon={<Target size={14} />} label={t("nav.blackholes", "الثقوب السوداء")} active={activeTab === "blackholes"} onClick={() => handleTabChange("blackholes")} className="tour-step-blackholes" />}
                </>
              )}
              {currentCategory === "community" && (
                <>
                  {!isGuest && <NavPill icon={<Search size={14} />} label={t("nav.search", "بحث")} active={activeTab === "search"} onClick={() => handleTabChange("search")} />}
                  {siteSettings.features.discussions && <NavPill icon={<MessageCircle size={14} />} label={t("nav.discussions", "النقاشات")} active={activeTab === "discussions"} onClick={() => handleTabChange("discussions")} className="tour-step-discussions" />}
                  {!isGuest && siteSettings.features.fleets && <NavPill icon={<Users size={14} />} label={t("nav.fleets", "الأساطيل")} active={activeTab === "fleets"} onClick={() => handleTabChange("fleets")} className="tour-step-fleets" />}
                  {!isGuest && <NavPill icon={<UserPlus size={14} />} label={t("nav.friends", "الأصدقاء")} active={activeTab === "friends"} onClick={() => handleTabChange("friends")} className="tour-step-friends" />}
                  <NavPill icon={<Trophy size={14} />} label={t("nav.leaderboard", "لوحة الصدارة")} active={activeTab === "leaderboard"} onClick={() => handleTabChange("leaderboard")} className="tour-step-leaderboard" />
                  {/* قسم الوعي (Awareness) مخفي مؤقتاً — يمكن إرجاعه بإزالة التعليق:
                  <NavPill icon={<Radio size={14} />} label={t("nav.awareness", "الوعي")} active={activeTab === "awareness"} onClick={() => handleTabChange("awareness")} className="tour-step-awareness" />
                  */}
                </>
              )}
              {currentCategory === "profile" && (
                <>
                  {!isGuest && <NavPill icon={<UserIcon size={14} />} label={t("nav.profile", "الملف")} active={activeTab === "profile"} onClick={() => handleTabChange("profile")} className="tour-step-profile" />}
                  {!isGuest && <NavPill icon={<Info size={14} />} label={t("nav.support", "الدعم والاقتراحات")} active={activeTab === "support"} onClick={() => handleTabChange("support")} className="tour-step-support" />}
                </>
              )}
            </div>

            {/* Mobile Title View */}
            <div className="md:hidden flex items-center gap-2 pr-3 min-w-0">
              <div className="relative flex items-center justify-center w-6 h-6 shrink-0">
                <div className="absolute inset-0 border-2 border-indigo-500/30 rounded-full"></div>
                <div className="absolute inset-0 border-2 border-transparent border-t-indigo-400 border-l-fuchsia-400 rounded-full animate-[spin_4s_linear_infinite]"></div>
                <div className="absolute inset-0.5 border-2 border-transparent border-b-cyan-400 border-r-indigo-400 rounded-full animate-[spin_3s_linear_infinite_reverse]"></div>
                <div className="absolute w-1.5 h-1.5 bg-white rounded-full shadow-[0_0_10px_rgba(255,255,255,0.8)] z-10" />
              </div>
              <span className="font-display font-black text-white text-[16px] drop-shadow-[0_0_8px_rgba(255,255,255,0.4)] tracking-wide uppercase whitespace-nowrap truncate">
                Orbit<span className="text-transparent bg-clip-text bg-gradient-to-l from-indigo-400 to-fuchsia-400">X</span>
              </span>
            </div>
        </div>

        <div className="flex items-center justify-end gap-1.5 sm:gap-3 pl-1 shrink-0">
          {/* Language Toggle */}
          <button
            onClick={() => {
              toggleLanguage();
              playSound("timer");
            }}
            className="p-1.5 sm:p-2 hover:bg-white/10 text-gray-400 hover:text-indigo-400 rounded-full transition-all hover:scale-110 active:scale-90 flex items-center justify-center relative group"
            title={lang === "ar" ? "Switch to English" : "العربية"}
          >
            <Globe2 size={18} className={cn(lang === "en" ? "text-indigo-400 animate-pulse" : "text-gray-400")} />
            <span className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 scale-0 group-hover:scale-100 transition-all text-[10px] bg-indigo-950 text-indigo-300 border border-indigo-800/50 px-2 py-0.5 rounded whitespace-nowrap shadow-xl">
              {lang === "ar" ? "English" : "العربية"}
            </span>
          </button>

          {/* Manual Tour Trigger (Lightweight guidance) */}
          <button
            onClick={() => {
              if (activeTab !== "home") handleTabChange("home");
              startTour(400);
              playSound("timer");
            }}
            className="p-1.5 sm:p-2 hover:bg-white/10 text-gray-400 hover:text-indigo-400 rounded-full transition-all hover:scale-110 active:scale-90 flex items-center justify-center relative group"
            title={t("top.tour", "بدء الجولة الإرشادية")}
          >
            <Info size={18} />
            <span className="absolute bottom-full mb-1 left-1/2 -translate-x-1/2 scale-0 group-hover:scale-100 transition-all text-[10px] bg-indigo-950 text-indigo-300 border border-indigo-800/50 px-2 py-0.5 rounded whitespace-nowrap">{t("top.tour_sub", "🧭 جولة سريعة")}</span>
          </button>

          {!isGuest && (
            <div className="md:border-l md:border-white/10 md:pl-2">
              <NotificationsDropdown
                userId={user.uid}
                userName={user.displayName}
                userPhoto={user.photoURL}
                onOpenChallenges={() => handleTabChange("challenges")}
              />
            </div>
          )}

          {!isGuest && (
            <button
              onClick={handleInviteCopy}
              className="p-1.5 sm:p-2 hover:bg-white/10 text-gray-400 hover:text-fuchsia-400 rounded-full transition-all hover:scale-110 active:scale-90 flex items-center justify-center relative group"
              title={isAr ? "ادعُ صديقاً إلى المجرة" : "Invite a friend to the galaxy"}
            >
              <UserPlus size={18} className="group-hover:scale-110 transition-transform" />
              <span className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 scale-0 group-hover:scale-100 transition-all text-[10px] bg-indigo-950 text-fuchsia-300 border border-fuchsia-800/50 px-2 py-0.5 rounded whitespace-nowrap shadow-xl">
                {isAr ? "ادعُ صديقاً 🚀" : "Invite a friend 🚀"}
              </span>
              <span className="absolute -top-1 -right-1 text-[9px] font-bold bg-fuchsia-500 text-white rounded-full px-1.5 py-0.5 shadow-[0_0_10px_rgba(217,70,239,0.6)]">
                +100
              </span>
            </button>
          )}

          <div
            className="tour-step-stats flex items-center gap-1.5 sm:gap-2.5 bg-gradient-to-r from-indigo-500/10 to-transparent hover:bg-indigo-500/20 transition-all border border-indigo-500/20 rounded-full p-1 pl-1 sm:pl-3 cursor-pointer backdrop-blur-xl group"
            onClick={() => handleTabChange("profile")}
          >
            <div className="hidden md:flex flex-col gap-0.5">
              <div className="text-[10px] font-bold text-indigo-300 flex items-center gap-1">
                LVL {getLevelFromXp(user.xp || 0)}
              </div>
              <div className="w-20 h-1.5 bg-indigo-950 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 rounded-full transition-all"
                  style={{ width: `${getLevelProgress(user.xp, getLevelFromXp(user.xp || 0))}%` }}
                />
              </div>
            </div>

            <div className="relative">
              <div className="w-9 h-9 rounded-full border-2 border-indigo-500/40 overflow-hidden bg-space-dark shadow-[0_0_20px_rgba(99,102,241,0.4)]">
                <img
                  src={user.photoURL || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.uid}`}
                  alt="avatar"
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="absolute -bottom-1 -right-1 bg-indigo-600 text-[7px] font-black text-white rounded-full w-4 h-4 flex items-center justify-center border border-indigo-400 shadow-md">
                {getLevelFromXp(user.xp || 0)}
              </div>
            </div>
          </div>
        </div>
      </nav>

      {/* Global admin banner (site settings) */}
      {siteSettings.banner.enabled && siteSettings.banner.text && (
        <div className="relative z-40 px-4 pt-3">
          <div className="max-w-5xl mx-auto flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl border border-amber-400/30 bg-amber-500/10 backdrop-blur-xl text-amber-200 text-xs md:text-sm font-bold text-center shadow-[0_8px_32px_rgba(0,0,0,0.4)]">
            <Info size={16} className="text-amber-300 shrink-0" />
            <span>{siteSettings.banner.text}</span>
          </div>
        </div>
      )}

      {/* Guest Mode Banner */}
      {isGuest && (
        <div className="fixed top-[72px] left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-5xl">
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl border border-indigo-500/20 bg-indigo-950/60 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.5)]">
            <div className="flex items-center gap-2.5 text-indigo-200 text-xs md:text-sm font-bold">
              <Eye size={16} className="text-indigo-400 shrink-0" />
              <span className="hidden sm:inline">
                {isAr ? "أنت في وضع المشاهدة — شاهد المحطات والنقاشات والتصنيف دون حفظ أي تقدم." : "You're in guest mode — watch stations, discussions, and the leaderboard without saving any progress."}
              </span>
              <span className="sm:hidden">
                {isAr ? "وضع المشاهدة — لا يُحفظ أي تقدم" : "Guest mode — progress isn't saved"}
              </span>
            </div>
            {onLogin && (
              <button
                onClick={onLogin}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-indigo-500 to-fuchsia-600 hover:scale-105 active:scale-95 transition-all text-white text-xs font-black whitespace-nowrap"
              >
                <Rocket size={14} />
                {isAr ? "سجّل وأطلق مجرتك" : "Sign in & launch"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 px-4 lg:px-8 pt-20 md:pt-28 pb-24 md:pb-32 z-10 transition-all duration-300">
        <AnimatePresence mode="wait">
          <motion.div
             key={activeTab}
             initial={{ opacity: 0, y: 10, filter: 'blur(10px)' }}
             animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
             exit={{ opacity: 0, y: -10, filter: 'blur(10px)' }}
             transition={{ duration: 0.3 }}
             className="h-full"
          >
            <React.Suspense fallback={
              <div className="flex flex-col items-center justify-center min-h-[400px] w-full relative">
                <Rocket className="w-10 h-10 text-indigo-400 animate-bounce" />
                <p className="text-[10px] text-indigo-300 font-mono tracking-widest mt-4 animate-pulse uppercase">
                  {isAr ? "تحميل قطاع المدار الفضائي..." : "CONNECTING TO SECTOR PROTOCOL..."}
                </p>
              </div>
            }>
              {activeTab === "home" && (
                <FeatureBoundary name="home">
                  <HomeView user={user} onEnterStation={(id) => { pendingPopCorrectionRef.current = false; setActiveStation(id); }} onSelectUser={setSelectedUserId} onOpenTab={(t) => handleTabChange(t as typeof activeTab)} />
                </FeatureBoundary>
              )}
              {activeTab === "search" && (
                <FeatureBoundary name="search">
                  <UserSearchView user={user} onSelectUser={setSelectedUserId} />
                </FeatureBoundary>
              )}
              {activeTab === "profile" && (
                <FeatureBoundary name="profile">
                  <ProfileView user={user} onOpenFriends={() => handleTabChange("friends")} />
                </FeatureBoundary>
              )}
              {activeTab === "discussions" && (
                <FeatureBoundary name="discussions">
                  <DiscussionsView
                    user={user}
                    initialDiscussionId={discussionId ?? undefined}
                    onDiscussionChange={setDiscussionId}
                  />
                </FeatureBoundary>
              )}
              {activeTab === "schedule" && (
                <FeatureBoundary name="schedule">
                  <ScheduleView user={user} />
                </FeatureBoundary>
              )}
              {activeTab === "challenges" && (
                <FeatureBoundary name="challenges">
                  <ChallengesHubView user={user} onSelectUser={setSelectedUserId} />
                </FeatureBoundary>
              )}
              {activeTab === "leaderboard" && (
                <FeatureBoundary name="leaderboard">
                  <LeaderboardView user={user} onSelectUser={setSelectedUserId} />
                </FeatureBoundary>
              )}
              {activeTab === "admin" && (
                <FeatureBoundary name="admin">
                  <AdminView
                    user={user}
                    onSelectUser={setSelectedUserId}
                    onOpenSupport={() => handleTabChange("support")}
                  />
                </FeatureBoundary>
              )}
              {activeTab === "support" && (
                <FeatureBoundary name="support">
                  <SupportView user={user} />
                </FeatureBoundary>
              )}
              {activeTab === "awareness" && (
                <FeatureBoundary name="awareness">
                  <AwarenessView user={user} />
                </FeatureBoundary>
              )}
              {activeTab === "blackholes" && (
                <FeatureBoundary name="blackholes">
                  <BlackHolesView user={user} />
                </FeatureBoundary>
              )}
              {activeTab === "fleets" && (
                <FeatureBoundary name="fleets">
                  <FleetsView
                    user={user}
                    initialFleetId={fleetLink?.id}
                    onFleetChange={setFleetLink}
                  />
                </FeatureBoundary>
              )}
              {activeTab === "friends" && (
                <FeatureBoundary name="friends">
                  <FriendsView user={user} onSelectUser={setSelectedUserId} />
                </FeatureBoundary>
              )}
            </React.Suspense>
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Mobile Contextual Nav Helper */}
      <div className="tour-step-menu-mobile md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-white/10 bg-[#0a0b16]/95 backdrop-blur-xl shadow-[0_-8px_30px_rgba(0,0,0,0.45)]" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div className="flex items-stretch">
            {/* Category switcher — replaces the floating dock on mobile */}
            <div className="flex shrink-0 items-stretch border-e border-white/10">
              <button onClick={() => setCategory("focus")} aria-label={t("cat.focus", "التركيز")} className={cn("flex w-12 min-h-[60px] flex-col items-center justify-center gap-1 text-[10px] font-bold transition-all active:scale-95", currentCategory === "focus" ? "text-indigo-300" : "text-gray-400")}>
                <Rocket size={20} />
                {t("cat.focus", "التركيز")}
              </button>
              <button onClick={() => setCategory("community")} aria-label={t("cat.community", "المجرة")} className={cn("flex w-12 min-h-[60px] flex-col items-center justify-center gap-1 text-[10px] font-bold transition-all active:scale-95", currentCategory === "community" ? "text-fuchsia-300" : "text-gray-400")}>
                <Globe2 size={20} />
                {t("cat.community", "المجرة")}
              </button>
              {!isGuest && (
                <button onClick={() => setCategory("profile")} aria-label={t("cat.profile", "الهوية")} className={cn("flex w-12 min-h-[60px] flex-col items-center justify-center gap-1 text-[10px] font-bold transition-all active:scale-95", currentCategory === "profile" ? "text-cyan-300" : "text-gray-400")}>
                  <UserCircle size={20} />
                  {t("cat.profile", "الهوية")}
                </button>
              )}
            </div>
            <div className="flex flex-1 min-w-0 items-stretch gap-2 overflow-x-auto px-2 no-scrollbar">
            {currentCategory === "focus" && (
                <>
                  <MobileNavPill icon={<LayoutDashboard size={14} />} label={t("nav.home", "المحطات")} active={activeTab === "home"} onClick={() => handleTabChange("home")} className="tour-step-home" />
                  {!isGuest && <MobileNavPill icon={<Calendar size={14} />} label={t("nav.schedule", "الجدول")} active={activeTab === "schedule"} onClick={() => handleTabChange("schedule")} className="tour-step-schedule" />}
                  {!isGuest && siteSettings.features.challenges && <MobileNavPill icon={<Swords size={14} />} label={t("nav.challenges", "النزالات")} active={activeTab === "challenges"} onClick={() => handleTabChange("challenges")} className="tour-step-challenges" />}
                  {siteSettings.features.blackholes && <MobileNavPill icon={<Target size={14} />} label={t("nav.blackholes", "الثقوب السوداء")} active={activeTab === "blackholes"} onClick={() => handleTabChange("blackholes")} className="tour-step-blackholes" />}
                </>
            )}
            {/* ... Mobile Sub-nav for others ... */}
            {currentCategory === "community" && (
                <>
                  {!isGuest && <MobileNavPill icon={<Search size={14} />} label={t("nav.search", "بحث")} active={activeTab === "search"} onClick={() => handleTabChange("search")} />}
                  {siteSettings.features.discussions && <MobileNavPill icon={<MessageCircle size={14} />} label={t("nav.discussions", "مجلس الحكماء")} active={activeTab === "discussions"} onClick={() => handleTabChange("discussions")} className="tour-step-discussions" />}
                  {!isGuest && siteSettings.features.fleets && <MobileNavPill icon={<Users size={14} />} label={t("nav.fleets", "الأساطيل")} active={activeTab === "fleets"} onClick={() => handleTabChange("fleets")} className="tour-step-fleets" />}
                  {!isGuest && <MobileNavPill icon={<UserPlus size={14} />} label={t("nav.friends", "الأصدقاء")} active={activeTab === "friends"} onClick={() => handleTabChange("friends")} className="tour-step-friends" />}
                  <MobileNavPill icon={<Trophy size={14} />} label={t("nav.leaderboard", "لوحة الصدارة")} active={activeTab === "leaderboard"} onClick={() => handleTabChange("leaderboard")} className="tour-step-leaderboard" />
                </>
            )}
            {currentCategory === "profile" && (
                <>
                  {!isGuest && <MobileNavPill icon={<UserIcon size={14} />} label={t("nav.profile", "الملف")} active={activeTab === "profile"} onClick={() => handleTabChange("profile")} className="tour-step-profile" />}
                  {!isGuest && <MobileNavPill icon={<Info size={14} />} label={t("nav.support", "الدعم والاقتراحات")} active={activeTab === "support"} onClick={() => handleTabChange("support")} className="tour-step-support" />}
                </>
            )}
            </div>
          </div>
      </div>

      {/* Floating Bottom Dock (desktop only — mobile uses the bottom bar above) */}
      <div className="hidden md:block fixed bottom-6 left-1/2 -translate-x-1/2 z-50">
        <div className="flex items-center gap-2 bg-space-dark/80 backdrop-blur-xl p-2 rounded-full border border-white/12 shadow-[0_25px_65px_rgba(0,0,0,0.9),0_0_30px_rgba(99,102,241,0.06)] hover:border-white/20 transition-all duration-300 relative isolate before:absolute before:inset-0 before:-z-10 before:rounded-full before:bg-gradient-to-t before:from-white/[0.04] before:to-transparent before:shadow-[inset_y_1px_rgba(255,255,255,0.15)]">
          <DockButton
            icon={<Rocket size={20} />}
            label={t("cat.focus", "التركيز")}
            active={currentCategory === "focus"}
            onClick={() => setCategory("focus")}
            colorClass="from-indigo-600 to-indigo-400"
            glowClass="bg-indigo-500/30"
          />
          <DockButton
            icon={<Globe2 size={20} />}
            label={t("cat.community", "المجرة")}
            active={currentCategory === "community"}
            onClick={() => setCategory("community")}
            colorClass="from-fuchsia-600 to-pink-500"
            glowClass="bg-fuchsia-500/30"
          />
          {!isGuest && (
            <DockButton
              icon={<UserCircle size={20} />}
              label={t("cat.profile", "الهوية")}
              active={currentCategory === "profile"}
              onClick={() => setCategory("profile")}
              colorClass="from-cyan-600 to-emerald-400"
              glowClass="bg-cyan-500/30"
            />
          )}
        </div>
      </div>
    </div>
  );
}
