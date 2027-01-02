import { playSound } from "./lib/sound";
import { useRenderLog, authorizeDebugger } from "./firebaseDebug";
import { buildInviteLink } from "./lib/share";
import { checkAndRewardReferrals, REFERRAL_REWARD_XP } from "./lib/referrals";
import { prefsFromUser, queueUserPrefs } from "./lib/userPrefs";
import { isSoftwareOnlyRendering } from "./lib/graphicsTier";
import { installChunkErrorAutoReload } from "./lib/chunkReload";
import { useTheme } from "./context/ThemeContext";
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, Component, Suspense, lazy } from "react";
import LandingPage from "./components/LandingPage";
import DesktopEntry from "./components/DesktopEntry";
import { isTauri } from "./lib/desktopAuth";
import { isAdminUser } from "./supabaseAdapter";
import {
  Leaf,
  Swords,
  ChevronLeft,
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
  Bird,
  ChevronDown,
  PlayCircle,
  PauseCircle,
  CheckCircle,
  Info,
  Keyboard,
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
  Search,
  Globe2,
  UserCircle,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import StarBackground from "./components/StarBackground";

import { cn } from "./lib/utils";
import {
  auth,
  db,
  signInWithGoogle,
  signInAsGuest,
  logout,
  handleFirestoreError,
  OperationType,
} from "./firebase";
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

import { FirestoreError } from "firebase/firestore";

function onSnapshot(...args: any[]) {
  // We try to catch uncaught snapshot errors
  if (args.length === 2 && typeof args[1] === "function") {
    return originalOnSnapshot(args[0], args[1], (e: any) => {
      console.error("Intercepted onSnapshot error", e, args[0]);
      handleFirestoreError(e, OperationType.GET, "snapshot_unknown");
    });
  }
  if (
    args.length === 3 &&
    typeof args[1] === "function" &&
    typeof args[2] === "function"
  ) {
    const originalError = args[2];
    args[2] = (e: any) => {
      console.error("Intercepted onSnapshot error", e, args[0]);
      originalError(e);
    };
    return originalOnSnapshot(args[0], args[1], args[2]);
  }
  return (originalOnSnapshot as any)(...args);
}

import {
  SURAHS,
  BADGES,
  MeteorEffect,
  RECITERS,
  UserData,
  Fleet,
  Discussion,
  Reply,
  ScheduleItem,
  Room,
  Challenge,
  Message,
  ErrorBoundary,
} from "./shared";

import { showToast } from "./lib/cosmicUI";
import { getLevelFromXp } from "./lib/levelConfig";

const Dashboard = lazy(() => import("./views/Dashboard"));
const QuranPlayer = lazy(() => import("./views/QuranPlayer"));
const MissionRoleWizard = lazy(() =>
  import("./views/MissionRoleWizard"),
);

const LevelUpEffects = lazy(() => import("./components/LevelUpEffects"));


import { useLanguage } from "./context/LanguageContext";
import { capturePendingStationFromUrl } from "./lib/stationLink";
import { isAdminConsolePath, parseRoute, shouldRedirectLoggedOutToLanding } from "./lib/routes";
import AdminConsoleGate from "./views/AdminConsoleGate";
import { useSiteSettings } from "./lib/siteSettings";

const INVITE_SESSION_KEY = "orbitx-invite-id";
function inviteIdFromSession(): string | null {
  try {
    return sessionStorage.getItem(INVITE_SESSION_KEY);
  } catch {
    return null;
  }
}

function App() {
  // Remember a /station/<id> deep link before Dashboard mounts, so it
  // survives the landing -> login -> dashboard handoff. (Capture is once-
  // only per page load — see stationLink — so re-renders can't resurrect it.)
  capturePendingStationFromUrl();
  // Same first-render capture for ?invite=: the logged-out redirect to
  // /landing replaces the URL (dropping the query) before effects run.
  try {
    const inviteFromUrl = new URLSearchParams(window.location.search).get("invite");
    if (inviteFromUrl) sessionStorage.setItem(INVITE_SESSION_KEY, inviteFromUrl);
  } catch {}
  useRenderLog("App");
  const { lang, setLang, isAr, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const [user, loading] = useAuthState(auth);
  const [userData, setUserData] = useState<UserData | null>(null);
  const { settings: siteSettings } = useSiteSettings();
  // Maintenance blocks everyone but admins; App-level overlays (wizard,
  // Quran, invite banner, level-up) used to float above Dashboard's screen.
  const maintenanceBlocked =
    siteSettings.maintenance.enabled && userData?.role !== "admin";
  const [showLevelUp, setShowLevelUp] = useState(false);
  const [view, setView] = useState<"landing" | "dashboard">("landing");
  const [routePath, setRoutePath] = useState(() => window.location.pathname);
  useEffect(() => {
    const onPop = () => setRoutePath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Logged-out deep links go to /landing to sign in first; the intended
  // destination is remembered and restored right after login.
  useEffect(() => {
    if (loading) return;
    if (!user) {
      // Read the live URL (pathname + search): routePath state only tracks
      // popstate/App writes, so Dashboard pushStates would be stale here.
      // Search is kept so ?invite= (and friends) survive the login handoff.
      const currentPath = window.location.pathname + window.location.search;
      if (shouldRedirectLoggedOutToLanding(window.location.pathname)) {
        try {
          sessionStorage.setItem("orbitx-post-login-path", currentPath);
        } catch {}
        window.history.replaceState({}, "", "/landing");
        setRoutePath("/landing");
      }
      return;
    }
    let intended: string | null = null;
    try {
      intended = sessionStorage.getItem("orbitx-post-login-path");
      if (intended) sessionStorage.removeItem("orbitx-post-login-path");
    } catch {}
    if (intended && intended !== routePath) {
      window.history.replaceState({}, "", intended);
      setRoutePath(intended);
    }
  }, [loading, user, routePath]);
  const [loginError, setLoginError] = useState<{
    code: string;
    message: string;
    fullError?: string;
  } | null>(null);
  const lastSyncedProfileRef = useRef<string>("");
  const previousLevelRef = useRef<number | null>(null);
  const previousUserUidRef = useRef<string | null>(null);
  const previousXpRef = useRef<number | null>(null);
  const [inviteInfo, setInviteInfo] = useState<{
    inviterId: string;
    inviterName: string;
  } | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);

  // Server-synced preferences: hydrate once per signed-in user from their
  // row (users.extra), then keep lang/theme writes flowing back debounced.
  const prefsHydratedForRef = useRef<string | null>(null);

  // Software-rendered devices (e.g. Chrome with hardware acceleration off)
  // choke on the app's heavy backdrop blurs; shed them via a root class.
  useEffect(() => {
    if (isSoftwareOnlyRendering()) {
      document.documentElement.classList.add("orbitx-low-power");
    }
  }, []);

  // Stale hashed chunks after a deploy: reload once to pick up the fresh
  // index instead of dying on a deleted chunk (see lib/chunkReload.ts).
  useEffect(() => installChunkErrorAutoReload(), []);

  // Last values actually applied from the server. Writeback only when the
  // USER changes a value away from them — otherwise a late snapshot or a
  // change from another device gets overwritten by this device's stale state.
  const lastAppliedPrefsRef = useRef<{ uid: string; lang: string; theme: string } | null>(null);
  useEffect(() => {
    const uid = userData?.uid;
    if (!uid || userData?.isGuest) return;
    prefsHydratedForRef.current = uid;
    const prefs = prefsFromUser(userData);
    if ((prefs.lang === "ar" || prefs.lang === "en") && prefs.lang !== lang) {
      setLang(prefs.lang);
    }
    if (
      (prefs.theme === "amber" || prefs.theme === "default") &&
      prefs.theme !== theme
    ) {
      toggleTheme();
    }
    lastAppliedPrefsRef.current = {
      uid,
      lang: prefs.lang === "ar" || prefs.lang === "en" ? prefs.lang : lang,
      theme: prefs.theme === "amber" || prefs.theme === "default" ? prefs.theme : theme,
    };
    try {
      if (Array.isArray(prefs.readGlobalNotifs)) {
        localStorage.setItem(`readGlobalNotifs:${uid}`, JSON.stringify(prefs.readGlobalNotifs));
      }
      if (Array.isArray(prefs.seenAdminAlerts)) {
        localStorage.setItem(
          "orbitx_admin_alerts_seen_v2",
          JSON.stringify(prefs.seenAdminAlerts),
        );
      }
      if (prefs.hasSeenTour) localStorage.setItem("hasSeenTour_v3", "true");
      if (prefs.onboardingDismissed) localStorage.setItem("orbitx_onboarding_dismissed", "true");
    } catch {}
    // Hydration intentionally runs once per uid with the values loaded then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userData?.uid]);
  useEffect(() => {
    const uid = userData?.uid;
    if (!uid || userData?.isGuest) return;
    if (lastAppliedPrefsRef.current?.uid !== uid) return;
    if (lastAppliedPrefsRef.current.lang === lang) return;
    lastAppliedPrefsRef.current = { ...lastAppliedPrefsRef.current, lang };
    queueUserPrefs(uid, { lang });
  }, [lang, userData?.uid, userData?.isGuest]);
  useEffect(() => {
    const uid = userData?.uid;
    if (!uid || userData?.isGuest) return;
    if (lastAppliedPrefsRef.current?.uid !== uid) return;
    if (lastAppliedPrefsRef.current.theme === theme) return;
    lastAppliedPrefsRef.current = { ...lastAppliedPrefsRef.current, theme };
    queueUserPrefs(uid, { theme });
  }, [theme, userData?.uid, userData?.isGuest]);
  // Detect an invite link (?invite=UID) on load and welcome the newcomer
  useEffect(() => {
    let isMounted = true;
    try {
      const params = new URLSearchParams(window.location.search);
      const inviterId = params.get("invite") || inviteIdFromSession();
      if (!inviterId) return;

      getDoc(doc(db, "profiles", inviterId))
        .then((snap) => {
          if (!isMounted) return;
          const name = snap.exists()
            ? (snap.data() as { displayName?: string }).displayName || null
            : null;
          setInviteInfo({
            inviterId,
            inviterName: name || "رائد فضاء من مجرة OrbitX",
          });
        })
        .catch(() => {
          if (isMounted)
            setInviteInfo({ inviterId, inviterName: "رائد فضاء من مجرة OrbitX" });
        });
    } catch (err) {
      console.warn("Failed reading invite param:", err);
    }
    return () => {
      isMounted = false;
    };
  }, []);

  const copyInviteLink = async () => {
    if (!userData) return;
    try {
      await navigator.clipboard.writeText(buildInviteLink(userData.uid));
      setInviteCopied(true);
      window.setTimeout(() => setInviteCopied(false), 2500);
    } catch (err) {
      console.warn("Failed copying invite link:", err);
    }
  };

  const handleLogin = async () => {
    try {
      setLoginError(null);
      await signInWithGoogle();
    } catch (err: any) {
      console.error("Login attempt error:", err);
      const errorCode = err?.code || "";
      const errorMessage = err?.message || String(err);

      if (
        errorCode === "auth/popup-closed-by-user" ||
        errorCode === "auth/cancelled-popup-request"
      ) {
        console.log("User closed popup, ignoring.");
        return;
      }

      setLoginError({
        code: errorCode,
        message: errorMessage,
        fullError: `${errorCode} | ${errorMessage}`,
      });
    }
  };

  const handleGuestLogin = async () => {
    try {
      setLoginError(null);
      await signInAsGuest();
    } catch (err: any) {
      console.error("Guest login attempt error:", err);
      const code = err?.code || "guest-login-failed";
      setLoginError({
        code,
        message:
          code.includes("anonymous_provider_disabled")
            ? "Anonymous sign-ins are disabled in the Supabase project settings."
            : err?.message || String(err),
        fullError: `${code} | ${err?.message || String(err)}`,
      });
    }
  };

  useEffect(() => {
    if (user) {
      if (userData) {
        const isAuthorized = userData.role === "admin";
        authorizeDebugger(isAuthorized);
      }
    } else {
      authorizeDebugger(false);
    }
  }, [user, userData]);

  const [isQuotaExceeded, setIsQuotaExceeded] = useState(
    typeof window !== "undefined" && !!(window as any).__firestoreQuotaExceeded,
  );

  useEffect(() => {
    const handleQuota = () => {
      setIsQuotaExceeded(true);
    };
    window.addEventListener("firestore_quota_exceeded", handleQuota);
    return () => {
      window.removeEventListener("firestore_quota_exceeded", handleQuota);
    };
  }, []);

  useEffect(() => {
    if (user) {
      // Account switch: never keep showing the previous user's data while
      // this user's snapshot is still loading.
      setUserData((prev) => (prev?.uid === user.uid ? prev : null));
      // Activity tracking
      let lastActivityUpdate = 0;
      const updateActivity = () => {
        if (
          typeof window !== "undefined" &&
          (window as any).__firestoreQuotaExceeded
        ) {
          return; // Guard against further quota errors when resource is exhausted
        }
        const now = Date.now();
        if (now - lastActivityUpdate > 180000) {
          // Throttle to 3 min (presence radar treats < 5 min as "active")
          lastActivityUpdate = now;
          if (user.isAnonymous) return; // Guests don't write activity to avoid profiles docs
          updateDoc(doc(db, "profiles", user.uid), {
            lastActiveTime: now,
          }).catch(() => {});
        }
      };

      const activityEvents = ["mousedown", "keydown", "touchstart"];
      activityEvents.forEach((e) =>
        window.addEventListener(e, updateActivity, { passive: true }),
      );
      // An open-but-idle tab must still count as present: refresh on
      // refocus/visibility return, and on a slow timer (writes stay
      // throttled to one per 3 min inside updateActivity).
      const onVisibleAgain = () => {
        if (document.visibilityState === "visible") updateActivity();
      };
      window.addEventListener("focus", updateActivity);
      document.addEventListener("visibilitychange", onVisibleAgain);
      const activityTimer = window.setInterval(updateActivity, 60000);
      updateActivity(); // Initial track

      const userRef = doc(db, "users", user.uid);
      const unsubscribe = onSnapshot(
        userRef,
        (docSnap) => {
          if (docSnap.exists()) {
            let data = docSnap.data() as UserData;

            // A real signed-in account must never inherit the guest marker or
            // the guest defaults from an older buggy session.
            if (!user.isAnonymous) {
              const repair: Record<string, any> = {};
              if (data.isGuest) repair.isGuest = false;
              if ((!data.displayName || data.displayName === "زائر") && user.displayName) {
                repair.displayName = user.displayName;
              }
              if ((!data.photoURL || data.photoURL.includes("bottts")) && user.photoURL) {
                repair.photoURL = user.photoURL;
              }
              if (Object.keys(repair).length > 0) {
                data = { ...data, ...repair } as UserData;
                updateDoc(userRef, repair).catch((e) =>
                  handleFirestoreError(
                    e,
                    OperationType.WRITE,
                    `users/${user.uid}`,
                  ),
                );
              }
            }

            // Admin role is now decided by the server (admins table), never auto-upgraded client-side.
            isAdminUser(user.email)
              .then((isAdmin) => {
                if (isAdmin && data.role !== "admin") {
                  updateDoc(userRef, { role: "admin" }).catch((e) =>
                    handleFirestoreError(
                      e,
                      OperationType.WRITE,
                      `users/${user.uid}`,
                    ),
                  );
                }
              })
              .catch(() => {});
            setUserData(data);
            setView("dashboard");
          } else {
            // Initialize new user
            const isGuest = !!user.isAnonymous;
            const isAdminEmail =
              user.email === "lumafashionhq@gmail.com" ||
              user.email === "abdalrahmanjarrah94@gmail.com" ||
              user.email === "abdalrahmanjarrah1@gmail.com";

            const newUserData: UserData = {
              uid: user.uid,
              displayName: user.displayName || (isGuest ? "زائر" : "رائد فضاء"),
              email: user.email || "",
              photoURL: user.photoURL || "",
              level: 1,
              xp: 0,
              role: isAdminEmail ? "admin" : "user",
              friendsCount: 0,
              banned: false,
              currentActivity: isGuest
                ? "في وضع المشاهدة"
                : "في لوحة التحكم",
              streak: 1,
              lastActiveDate: new Date().toISOString().split("T")[0],
              isGuest: isGuest || undefined,
              completedWizard: isGuest ? true : undefined,
            };

            const initUser = async () => {
              // Restore from an existing public profile so returning users keep
              // their real XP/level/role instead of being reset to a fresh user.
              let restored: UserData | null = null;
              if (!isGuest) {
                const existingSnap = await getDoc(
                  doc(db, "profiles", user.uid),
                ).catch(() => null);
                if (existingSnap?.exists()) {
                  const p = existingSnap.data() as Partial<UserData>;
                  restored = {
                    ...newUserData,
                    ...p,
                    uid: user.uid,
                    displayName: p.displayName || newUserData.displayName,
                    level: typeof p.level === "number" ? p.level : 1,
                    xp: typeof p.xp === "number" ? p.xp : 0,
                    role: p.role || newUserData.role,
                    friendsCount: p.friendsCount ?? 0,
                    banned: p.banned ?? false,
                    currentActivity: newUserData.currentActivity,
                  };
                }
              }

              const userData = restored ?? newUserData;
              // Merge, never overwrite: a users row the snapshot missed can
              // still hold server prefs (hasSeenTour, onboardingDismissed)
              // that a blind write would wipe.
              await setDoc(userRef, userData, { merge: true }).catch((e) =>
                handleFirestoreError(
                  e,
                  OperationType.WRITE,
                  `users/${user.uid}`,
                ),
              );

              // Guests stay invisible on the public leaderboard: no profiles doc is created for them.
              // An existing profile is never overwritten (that would reset its XP/level).
              if (!isGuest && !restored) {
                const profileRef = doc(db, "profiles", user.uid);
                await setDoc(
                  profileRef,
                  {
                    uid: user.uid,
                    displayName: user.displayName || "رائد فضاء",
                    photoURL: user.photoURL || "",
                    bio: "",
                    level: 1,
                    xp: 0,
                    totalFocusSessions: 0,
                    friendsCount: 0,
                    role: isAdminEmail ? "admin" : "user",
                    banned: false,
                    currentActivity: "في لوحة التحكم",
                    streak: 1,
                    lastActiveDate: new Date().toISOString().split("T")[0],
                  },
                  { merge: true },
                ).catch((e) =>
                  handleFirestoreError(
                    e,
                    OperationType.WRITE,
                    `profiles/${user.uid}`,
                  ),
                );
              }

              // Immediately transition user state to prevent lockouts on realtime subscription delays.
              // Skip if the account changed or the effect was cleaned up while awaiting:
              // a late write used to resurrect the old account as a ghost dashboard.
              if (auth.currentUser?.uid !== user.uid) return;
              setUserData(userData);
              setView("dashboard");

              // Record who invited this brand-new user so the inviter earns
              // 100 XP (see checkAndRewardReferrals). Self-invites are skipped,
              // guests are never attributed.
              const inviteParam =
                new URLSearchParams(window.location.search).get("invite") ||
                inviteIdFromSession();
              // Consume the key once: a stale key would re-attribute the
              // next account created in this tab to an old inviter.
              try {
                sessionStorage.removeItem(INVITE_SESSION_KEY);
              } catch {}
              if (!isGuest && !restored && inviteParam && inviteParam !== user.uid) {
                updateDoc(doc(db, "profiles", user.uid), {
                  invitedBy: inviteParam,
                }).catch(() => {});
              }
            };
            initUser();
          }
        },
        (e) => handleFirestoreError(e, OperationType.GET, `users/${user.uid}`),
      );

      return () => {
        unsubscribe();
        activityEvents.forEach((e) =>
          window.removeEventListener(e, updateActivity),
        );
        window.removeEventListener("focus", updateActivity);
        document.removeEventListener("visibilitychange", onVisibleAgain);
        window.clearInterval(activityTimer);
      };
    } else {
      setUserData(null);
      setView("landing");
    }
  }, [
    user?.uid,
    user?.isAnonymous,
    user?.email,
    user?.displayName,
    user?.photoURL,
  ]);

  // Hearts recovery logic removed

  // Daily streak/reward state is server-owned (see lib/streak.ts claim),
  // called by DailyHabitCard on the home view. It also writes lastActiveDate.

  // Referral rewards: when a friend who joined through this user's invite link
  // shows up in profiles, credit the inviter 100 XP once per friend.
  const referralCheckedRef = useRef(false);
  useEffect(() => {
    if (!userData?.uid || userData.isGuest) return;
    if (referralCheckedRef.current) return;
    referralCheckedRef.current = true;
    checkAndRewardReferrals(userData, (count) => {
      showToast(
        `🎁 ربحت +${REFERRAL_REWARD_XP} XP عن كل صديق دُعيتَه! وصلت ${count} مكافأة`,
        "success",
      );
    }).catch(() => {});
  }, [userData?.uid, userData?.isGuest]);

  useEffect(() => {
    if (userData) {
      const newBadges: string[] = [...(userData.badges || [])];
      let changed = false;

      // Check if challenge_champ badge expired
      if (
        newBadges.includes("challenge_champ") &&
        userData.challengeChampExpiry
      ) {
        if (Date.now() > userData.challengeChampExpiry) {
          const idx = newBadges.indexOf("challenge_champ");
          if (idx !== -1) {
            newBadges.splice(idx, 1);
            changed = true;
          }
        }
      }

      // Starter Badge (awarded on having at least 25 XP)
      if (userData.xp >= 25 && !newBadges.includes("starter")) {
        newBadges.push("starter");
        changed = true;
      }
      // Focus 10 Badge (awarded on having at least 250 XP)
      if (userData.xp >= 250 && !newBadges.includes("focus_10")) {
        newBadges.push("focus_10");
        changed = true;
      }
      // Master Focus Badge (previously streak_7, awarded on 1000 XP)
      if (userData.xp >= 1000 && !newBadges.includes("streak_7")) {
        newBadges.push("streak_7");
        changed = true;
      }
      if (userData.level >= 30 && !newBadges.includes("level_30")) {
        newBadges.push("level_30");
        changed = true;
      }

      if (changed) {
        updateDoc(doc(db, "users", userData.uid), {
          badges: newBadges,
        }).catch((e) => console.error("Badge update failed", e));
        updateDoc(doc(db, "profiles", userData.uid), {
          badges: newBadges,
        }).catch((e) => console.error("Profile badge update failed", e));
      }
    }
  }, [
    userData?.xp,
    userData?.level,
    userData?.uid,
    userData?.challengeChampExpiry,
  ]);

  useEffect(() => {
    if (userData) {
      const calculatedLevel = getLevelFromXp(userData.xp);
      const sessionKey = `lastCelebratedLevel_${userData.uid}`;

      // Initial load or user change: silently initialize without triggering the toast
      if (
        previousUserUidRef.current !== userData.uid ||
        previousLevelRef.current === null
      ) {
        previousUserUidRef.current = userData.uid;
        previousXpRef.current = userData.xp;

        const celebratedLevelStr = sessionStorage.getItem(sessionKey);
        const celebratedLevel = celebratedLevelStr
          ? parseInt(celebratedLevelStr, 10)
          : null;

        // Make sure previousLevelRef is initialized to the highest verified level
        previousLevelRef.current = Math.max(
          calculatedLevel,
          celebratedLevel !== null ? celebratedLevel : calculatedLevel,
        );

        if (celebratedLevel === null) {
          sessionStorage.setItem(sessionKey, String(calculatedLevel));
        }
        return;
      }

      const celebratedLevelStr = sessionStorage.getItem(sessionKey);
      const celebratedLevel = celebratedLevelStr
        ? parseInt(celebratedLevelStr, 10)
        : null;

      // Genuine promotion transition where the calculated level exceeds what was previously seen and celebrated
      if (
        calculatedLevel > previousLevelRef.current &&
        (celebratedLevel === null || calculatedLevel > celebratedLevel)
      ) {
        setShowLevelUp(true);
        playSound("levelup");
        sessionStorage.setItem(sessionKey, String(calculatedLevel));
        setTimeout(() => setShowLevelUp(false), 5000);
      }

      // Always keep the persistent ref updated with the latest state
      previousLevelRef.current = calculatedLevel;
      previousXpRef.current = userData.xp;
    }
  }, [userData?.xp, userData?.level, userData?.uid]);

  useEffect(() => {
    if (userData && !userData.isGuest) {
      const publicData = {
        uid: userData.uid,
        displayName: userData.displayName,
        photoURL: userData.photoURL,
        bio: userData.bio || "",
        totalFocusSessions: userData.totalFocusSessions || 0,
        friendsCount: userData.friendsCount || 0,
        banned: userData.banned || false,
        currentActivity: userData.currentActivity || "في المدار",
        xp: userData.xp || 0,
        level: userData.level || 1,
      };

      const serialized = JSON.stringify(publicData);
      if (lastSyncedProfileRef.current === serialized) {
        return;
      }
      if (
        typeof window !== "undefined" &&
        (window as any).__firestoreQuotaExceeded
      ) {
        return; // Guard profile updates
      }
      lastSyncedProfileRef.current = serialized;

      const profileRef = doc(db, "profiles", userData.uid);
      setDoc(profileRef, publicData, { merge: true }).catch((e) =>
        console.error("Profile sync failed", e),
      );
    }
  }, [userData]);

  if (loading || (user && userData?.uid !== user.uid)) {
    return (
      <div className="min-h-screen bg-space-dark flex items-center justify-center">
        <Rocket className="w-12 h-12 text-indigo-400 animate-bounce" />
      </div>
    );
  }

  // /landing always shows the public landing page (shareable preview link),
  // even for signed-in users; its login actions route back to the app.
  // Logged-out visitors fall through to the landing branch below, which
  // also renders the login-error overlay (it used to be unreachable here).
  if (parseRoute(routePath).landing && user) {
    return (
      <LandingPage
        onLogin={() => {
          if (user) {
            window.history.pushState({}, "", "/");
            setRoutePath("/");
            setView("dashboard");
          } else {
            void handleLogin();
          }
        }}
        onGuest={user ? undefined : handleGuestLogin}
        inviterName={
          inviteInfo && inviteInfo.inviterId !== userData?.uid
            ? inviteInfo.inviterName
            : undefined
        }
      />
    );
  }

  // Standalone admin console: secret unlisted path, outside the main
  // site shell entirely (no dashboard nav, no landing redirect).
  if (isAdminConsolePath(window.location.pathname)) {
    return <AdminConsoleGate />;
  }

  if (view === "landing" && !user) {
    return (
      <>
        {isTauri() ? (
          <DesktopEntry onLogin={handleLogin} onGuest={handleGuestLogin} />
        ) : (
          <LandingPage
            onLogin={handleLogin}
            onGuest={handleGuestLogin}
            inviterName={
              inviteInfo && inviteInfo.inviterId !== userData?.uid
                ? inviteInfo.inviterName
                : undefined
            }
          />
        )}
        {loginError && (
          <div
            className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-[fade-in_0.2s_ease]"
            id="auth-error-overlay"
          >
            {(() => {
              const isAnonDisabled =
                loginError.code.includes("anonymous_provider_disabled");
              return (
            <div
              className={cn("bg-[#0a0f25]/95 border border-red-500/20 rounded-3xl p-6 md:p-8 max-w-lg w-full shadow-2xl shadow-indigo-950/40 relative overflow-hidden", isAr ? "text-right" : "text-left")}
              dir={isAr ? "rtl" : "ltr"}
            >
              {/* Absolute floating cosmic decoration */}
              <div className="absolute top-[-50px] left-[-30px] w-32 h-32 bg-red-500/10 rounded-full blur-3xl pointer-events-none" />

              {/* Header */}
              <div className="flex items-start justify-between mb-6">
                <button
                  onClick={() => setLoginError(null)}
                  className="p-2 hover:bg-white/5 rounded-xl text-gray-400 hover:text-white transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
                <div className={cn("flex items-center gap-3", isAr ? "flex-row" : "flex-row-reverse")}>
                  <div className={isAr ? "text-right" : "text-left"}>
                    <h2 className="text-xl font-black text-white font-sans">
                      {isAnonDisabled
                        ? (isAr ? "وضع المشاهدة مو مفعّل بعد" : "Guest mode isn't enabled yet")
                        : (isAr ? "عقبة في المدار الفضائي" : "Orbital Space Hindrance")}
                    </h2>
                    <p className="text-xs text-red-400/80 mt-0.5">
                      {isAnonDisabled
                        ? (isAr ? "التسجيل المجهول معطّل في إعدادات Supabase" : "Anonymous sign-ins are disabled in the Supabase settings")
                        : (isAr ? "فشل الاتصال بمزود Google Auth" : "Failed to connect to Google Auth provider")}
                    </p>
                  </div>
                  <div className="w-12 h-12 bg-red-400/10 border border-red-500/30 rounded-2xl flex items-center justify-center text-red-400 font-bold shrink-0">
                    <AlertTriangle className="w-6 h-6 animate-pulse" />
                  </div>
                </div>
              </div>

              {/* Main info */}
              <div className="space-y-4 text-sm text-gray-300 leading-relaxed font-sans">
                <p className="font-semibold text-gray-200">
                  {isAnonDisabled
                    ? (isAr
                        ? "لتفعيل وضع المشاهدة، اذهب إلى لوحة تحكم Supabase وفعّل التسجيل المجهول. الخطوات:"
                        : "To enable guest mode, turn on anonymous sign-ins from your Supabase dashboard. Steps:")
                    : (isAr
                        ? "تلقينا خطأ من مزود Google أو أن الميزة مقيدة في متصفحك."
                        : "We encountered an error from the Google provider or it is restricted in your browser.")}
                </p>

                <div className="bg-black/40 border border-white/5 rounded-2xl p-4 text-xs font-mono text-gray-400 text-left overflow-x-auto">
                  {loginError.fullError || loginError.message}
                </div>

                {isAnonDisabled ? (
                  <ol className="space-y-2 text-xs text-gray-400 font-sans">
                    <li>1. {isAr ? "افتح " + "Supabase Dashboard" + " ← مشروعك ← Authentication ← Sign In / Providers" : "Open Supabase Dashboard → your project → Authentication → Sign In / Providers"}</li>
                    <li>2. {isAr ? "فعّل خيار " + "Anonymous sign-ins" + " واحفظ التغييرات." : "Enable 'Anonymous sign-ins' and save."}</li>
                    <li>3. {isAr ? "ارجع وجرّب زر المشاهد من جديد." : "Come back and retry the guest button."}</li>
                  </ol>
                ) : (
                  <>
                <p className="text-gray-400">
                  {isAr
                    ? "تمنع المتصفحات الحديثة أحياناً النوافذ المنبثقة للتحقق من الهوية داخل إطارات المعاينة. يرجى تجربة الحل الأنسب أدناه:"
                    : "Modern browsers sometimes block popup logins within preview frames. Please try the solution below:"}
                </p>

                {/* List of solutions */}
                <div className="space-y-3 pt-2 font-sans">
                  <div className="flex items-start gap-3 bg-white/5 p-3 rounded-xl border border-white/5">
                    <span className="text-lg mt-0.5">🌐</span>
                    <div className={isAr ? "text-right" : "text-left"}>
                      <h4 className="font-bold text-indigo-300 text-xs">
                        {isAr ? "العرض في علامة تبويب جديدة (الحل الأسرع والأنسب)" : "Open in a new tab (most reliable)"}
                      </h4>
                      <p className="text-xs text-gray-400 mt-1">
                        {isAr
                          ? "افتح التطبيق في صفحة مستقلة كاملة لتخطي قيود الإطار. اضغط على زر المعاينة الخارجي (Open in new tab) أعلى يمين نافذة AI Studio."
                          : "Open the app in an independent browser tab to bypass iframe restrictions. Click 'Open in new tab' at the top right of the AI Studio window."}
                      </p>
                    </div>
                  </div>
                </div>
                </>
                )}
              </div>

              {/* Footer controls */}
              <div className={cn("flex flex-wrap items-center gap-3 mt-6 pt-6 border-t border-white/5 font-sans", isAr ? "justify-end" : "justify-start")}>
                <button
                  onClick={() => setLoginError(null)}
                  className="px-4 py-2.5 bg-white/5 rounded-xl text-xs font-bold text-gray-300 hover:bg-white/10 transition-all border border-white/5"
                >
                  {isAr ? "إلغاء" : "Cancel"}
                </button>
                {!isAnonDisabled && (
                <button
                  onClick={() => {
                    setLoginError(null);
                    handleLogin();
                  }}
                  className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 rounded-xl text-xs font-bold text-white transition-all shadow-lg shadow-indigo-900/30"
                >
                  {isAr ? "إعادة محاولة Google" : "Retry Google"}
                </button>
                )}
              </div>
            </div>
              );
            })()}
          </div>
        )}
      </>
    );
  }

  if (userData?.banned) {
    return (
      <div
        className="min-h-screen bg-space-dark flex flex-col items-center justify-center p-4 text-center"
        dir={isAr ? "rtl" : "ltr"}
      >
        <ShieldAlert className="w-24 h-24 text-red-500 mb-6" />
        <h1 className="text-4xl font-bold text-white mb-4">
          {t("common.banned", "تم حظر حسابك")}
        </h1>
        <p className="text-gray-400 max-w-md">
          {t(
            "common.banned_desc",
            "لقد تم حظر وصولك إلى المنصة بسبب مخالفة القوانين. إذا كنت تعتقد أن هذا خطأ، يرجى التواصل مع الإدارة.",
          )}
        </p>
        <button
          onClick={logout}
          className="mt-8 px-8 py-3 bg-white/5 rounded-xl hover:bg-space-dark/20 transition-all font-sans text-xs"
        >
          {t("common.logout", "تسجيل الخروج")}
        </button>
      </div>
    );
  }

  return (
    <>
      {isQuotaExceeded && (
        <div
          className="bg-gradient-to-r from-amber-600/90 to-red-600/90 text-white text-xs md:text-sm py-2.5 px-4 text-center font-semibold relative z-[300] shadow-md flex items-center justify-center gap-2 select-none"
          dir={isAr ? "rtl" : "ltr"}
        >
          <span>
            {t(
              "common.quota",
              "🛡️ نظام الفضاء الرديف: ميزانية قاعدة البيانات المجانية لـ Firebase تجاوزت الحد المسموح به اليوم. نحن نوجه جميع عملياتك بنجاح محلياً لضمان تركيزك التام ومواصلة إنتاجيتك دون انقطاع.",
            )}
          </span>
          <button
            onClick={() => setIsQuotaExceeded(false)}
            className="underline hover:text-white/80 transition ml-2 text-[10px] md:text-sm font-bold bg-white/10 px-2 py-0.5 rounded"
          >
            {t("common.hide", "إخفاء")}
          </button>
        </div>
      )}
      <AnimatePresence>
        {showLevelUp && !maintenanceBlocked && (
          <motion.div
            initial={{ y: -100, opacity: 0 }}
            animate={{ y: 20, opacity: 1 }}
            exit={{ y: -100, opacity: 0 }}
            className="fixed top-20 left-1/2 -translate-x-1/2 z-[200] bg-gradient-to-r from-yellow-400 to-orange-500 p-1 rounded-2xl shadow-2xl shadow-indigo-900/20 shadow-orange-500/40"
          >
            <div
              className="bg-space-dark px-8 py-4 rounded-[calc(1rem-1px)] flex items-center gap-4"
              dir={isAr ? "rtl" : "ltr"}
            >
              <div className="w-12 h-12 bg-yellow-400/20 rounded-full flex items-center justify-center text-2xl">
                🎊
              </div>
              <div className="text-right">
                <h3 className="text-lg font-black text-white">
                  {t("level_up.title", "ترقية جديدة!")}
                </h3>
                <p className="text-gray-400 text-xs">
                  {lang === "ar"
                    ? `لقد وصلت للمستوى ${userData?.level}`
                    : `You reached Level ${userData?.level}`}
                </p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {userData && !userData.completedWizard && !maintenanceBlocked && (
          <Suspense fallback={null}>
            <MissionRoleWizard
              user={userData}
              onComplete={(updates) => {
                setUserData((prev) => (prev ? { ...prev, ...updates } : null));
              }}
            />
          </Suspense>
        )}
      </AnimatePresence>
      {!maintenanceBlocked && (
        <Suspense fallback={null}>
          <QuranPlayer />
        </Suspense>
      )}
      {inviteInfo && userData && !maintenanceBlocked && inviteInfo.inviterId !== userData.uid && (
        <div
          className="bg-gradient-to-r from-indigo-600/90 via-fuchsia-600/90 to-indigo-600/90 text-white text-xs md:text-sm py-3 px-4 text-center font-semibold relative z-[120] shadow-md flex flex-wrap items-center justify-center gap-x-4 gap-y-2 select-none"
          dir={isAr ? "rtl" : "ltr"}
        >
          <span>
            🚀 <strong>{inviteInfo.inviterName}</strong> دعاك إلى مجرة OrbitX —
            تبارزا في نزالات التركيز واصعدوا معاً في التصنيف!
          </span>
          <button
            onClick={copyInviteLink}
            className="underline hover:text-white/80 transition text-[10px] md:text-sm font-bold bg-white/10 px-2.5 py-0.5 rounded-full"
          >
            {inviteCopied
              ? "تم النسخ ✓"
              : "ادعُ صديقك أيضاً — انسخ رابطك"}
          </button>
          <button
            onClick={() => setInviteInfo(null)}
            className="underline hover:text-white/80 transition text-[10px] font-bold opacity-70"
          >
            إخفاء
          </button>
        </div>
      )}
      <Suspense fallback={null}>
        <Dashboard user={userData} onLogout={logout} onLogin={handleLogin} />
      </Suspense>
      {userData && previousXpRef.current !== null && !maintenanceBlocked && (
        <Suspense fallback={null}>
          <LevelUpEffects
            xp={userData.xp}
            previousXp={previousXpRef.current}
            userId={userData.uid}
          />
        </Suspense>
      )}
    </>
  );
}

const GlobalAdminAlert = lazy(() => import("./views/GlobalAdminAlert"));

export default function WrappedApp() {
  const [authUser] = useAuthState(auth);
  const { settings: siteSettings } = useSiteSettings();
  // Global overlays are for signed-in users only, and never over the
  // maintenance screen (Dashboard shows it while this is enabled).
  const showGlobalOverlays = !!authUser && !siteSettings.maintenance.enabled;
  return (
    <ErrorBoundary>
      {showGlobalOverlays && (
        <>
          <Suspense fallback={null}>
            <GlobalAdminAlert />
          </Suspense>
        </>
      )}
      <App />
    </ErrorBoundary>
  );
}
