import React, { useState, useEffect } from "react";
import {
  Shield,
  Users,
  Activity,
  Terminal as TerminalIcon,
  AlertTriangle,
  ShieldAlert,
  Zap,
  Database,
  Cpu,
  Globe2,
  Radio,
  Server,
  Trash2,
  CheckCircle,
  Settings,
  MessageSquare,
  MessageCircle,
  ImageIcon,
  Plus,
  X,
  Lock,
  Unlock,
  Eye,
  BarChart3,
  Search,
  Crosshair,
  Video,
  LayoutDashboard,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { cn } from "../lib/utils";
import { db, handleFirestoreError, OperationType } from "../firebase";
import { callRpc } from "../supabaseAdapter";
import { getLevelFromXp } from "../lib/levelConfig";
import {
  getQueueSnapshot,
  subscribeToErrorQueue,
  dismissError,
  clearQueue,
  downloadQueue,
  areErrorNotificationsEnabled,
  setErrorNotificationsEnabled,
  type QueuedError,
} from "../lib/errorQueue";
import {
  getRecentSession,
  subscribeToSession,
  clearSessionTape,
  type SessionEvent,
} from "../lib/sessionRecorder";
import {
  collection,
  doc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  addDoc,
  serverTimestamp,
  query,
  orderBy,
  limit,
  getDocs,
  writeBatch,
} from "firebase/firestore";
import { UserData, Discussion } from "../shared";
import { adminSetXP } from "../lib/xpSystem";
import { showToast, confirmDialog } from "../lib/cosmicUI";
import {
  useSiteSettings,
  saveSiteSetting,
  type FeatureKey,
} from "../lib/siteSettings";
import { getSupabase } from "../supabaseAdapter";

// In-memory module cache to prevent aggressive Firestore read billing on Admin tab swaps / re-renders
let lastAdminFetchTime = 0;
let cachedUsers: UserData[] = [];
let cachedSuggestions: any[] = [];
let cachedExhibitions: any[] = [];
let cachedDiscussions: Discussion[] = [];
let cachedSupportTickets: any[] = [];
let cachedErrorLogs: any[] = [];

import { useLanguage } from "../context/LanguageContext";

export default function AdminView({
  user,
  onSelectUser,
  onOpenSupport,
}: {
  user: UserData;
  onSelectUser?: (id: string) => void;
  onOpenSupport?: () => void;
}) {
  const { isAr, t } = useLanguage();
  const [users, setUsers] = useState<UserData[]>(() => cachedUsers);
  const [editingUser, setEditingUser] = useState<UserData | null>(null);
  const [suggestions, setSuggestions] = useState<any[]>(
    () => cachedSuggestions,
  );
  const [exhibitions, setExhibitions] = useState<any[]>(
    () => cachedExhibitions,
  );
  const [discussions, setDiscussions] = useState<Discussion[]>(
    () => cachedDiscussions,
  );
  const [supportTickets, setSupportTickets] = useState<any[]>(
    () => cachedSupportTickets,
  );
  const [errorLogs, setErrorLogs] = useState<any[]>(() => cachedErrorLogs);
  const [expandedErrorId, setExpandedErrorId] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueuedError[]>(() => getQueueSnapshot().errors);
  useEffect(() => {
    return subscribeToErrorQueue(() => {
      setQueue(getQueueSnapshot().errors);
    });
  }, []);
  const [errorNotify, setErrorNotify] = useState<boolean>(() => areErrorNotificationsEnabled());
  const [sessionEvts, setSessionEvts] = useState<SessionEvent[]>(() => getRecentSession(60));
  useEffect(() => {
    return subscribeToSession(() => {
      setSessionEvts(getRecentSession(60));
    });
  }, []);
  // Retractable broadcasts: live lists of what the admin has published.
  useEffect(() => {
    const subs = [
      onSnapshot(
        query(collection(db, "global_notifications"), orderBy("timestamp", "desc"), limit(15)),
        (s) => setRecentBroadcasts(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
        () => {},
      ),
      onSnapshot(
        query(collection(db, "admin_alerts"), orderBy("createdAt", "desc"), limit(5)),
        (s) => setRecentAlerts(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
        () => {},
      ),
      onSnapshot(
        query(collection(db, "app_updates"), orderBy("timestamp", "desc"), limit(10)),
        (s) => setRecentUpdates(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
        () => {},
      ),
    ];
    return () => subs.forEach((u) => u());
  }, []);
  const [recentBroadcasts, setRecentBroadcasts] = useState<any[]>([]);
  const [recentAlerts, setRecentAlerts] = useState<any[]>([]);
  const [recentUpdates, setRecentUpdates] = useState<any[]>([]);
  const [announcementText, setAnnouncementText] = useState("");
  const [replySuggestionId, setReplySuggestionId] = useState<string | null>(null);
  const [suggestionReplyText, setSuggestionReplyText] = useState("");
  const [section, setSection] = useState<"overview" | "users" | "broadcast" | "system" | "settings">("overview");
  const [userSearch, setUserSearch] = useState("");
  const [totalUsersExact, setTotalUsersExact] = useState<number | null>(null);
  const { settings: siteSettings, loadState: siteSettingsLoadState } = useSiteSettings();
  const [maintenanceMessage, setMaintenanceMessage] = useState("");
  const [bannerText, setBannerText] = useState("");
  useEffect(() => {
    setMaintenanceMessage(siteSettings.maintenance.message);
  }, [siteSettings.maintenance.message]);
  useEffect(() => {
    setBannerText(siteSettings.banner.text);
  }, [siteSettings.banner.text]);

  // Exact total user count for the overview KPI (loaded list is capped).
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const sb = await getSupabase();
        if (!sb) return;
        const { count } = await sb.from("profiles").select("*", { count: "exact", head: true });
        if (alive && typeof count === "number") setTotalUsersExact(count);
      } catch {}
    })();
    return () => {
      alive = false;
    };
  }, []);


  const handleSendAnnouncement = async () => {
    if (!announcementText.trim()) return;
    try {
      await addDoc(collection(db, "global_notifications"), {
        text: announcementText,
        timestamp: Date.now(),
        adminId: user.uid,
      });
      setAnnouncementText("");
      showToast(isAr ? "تم إرسال الإعلان لجميع المستخدمين." : "Announcement dispatched to all users.", "success");
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, "global_notifications");
    }
  };

  const handleEmergencyAlert = async () => {
    if (!announcementText.trim()) return;
    if (
      !(await confirmDialog(
        isAr
          ? "هل أنت متأكد من إطلاق تنبيه طوارئ عام؟ سيتم مقاطعة الجميع!"
          : "Are you sure you want to trigger a GLOBAL EMERGENCY ALERT? This will interrupt everyone!",
        { title: isAr ? "تنبيه طوارئ" : "Emergency alert", danger: true },
      ))
    )
      return;
    try {
      await addDoc(collection(db, "admin_alerts"), {
        message: announcementText,
        adminId: user.uid,
        createdAt: Date.now(),
        expiresAt: Date.now() + 10 * 60 * 1000,
      });
      setAnnouncementText("");
      showToast(isAr ? "تم إطلاق تنبيه الطوارئ!" : "EMERGENCY ALERT dispatched!", "warning");
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, "admin_alerts");
    }
  };

  const handleRetractPost = async (
    kind: "global_notifications" | "admin_alerts" | "app_updates",
    id: string,
  ) => {
    if (
      !(await confirmDialog(
        isAr
          ? "سحب هذا المنشور نهائيًّا؟ سيختفي من جميع المستخدمين فورًا ولا يمكن التراجع."
          : "Retract this post permanently? It will disappear for all users immediately.",
        { title: isAr ? "سحب المنشور" : "Retract post", danger: true },
      ))
    )
      return;
    try {
      await deleteDoc(doc(db, kind, id));
      showToast(isAr ? "تم سحب المنشور وإخفاؤه عن الجميع" : "Post retracted for everyone", "success");
    } catch (e) {
      handleFirestoreError(e, OperationType.DELETE, `${kind}/${id}`);
    }
  };

  useEffect(() => {
    let isMounted = true;
    const fetchData = async () => {
      const now = Date.now();
      if (now - lastAdminFetchTime < 30000 && cachedUsers.length > 0) {
        if (isMounted) {
          setUsers(cachedUsers);
          setSuggestions(cachedSuggestions);
          setExhibitions(cachedExhibitions);
          setDiscussions(cachedDiscussions);
          setSupportTickets(cachedSupportTickets);
          setErrorLogs(cachedErrorLogs);
        }
        return;
      }

      try {
        const usersSnap = await getDocs(
          query(
            collection(db, "profiles"),
            orderBy("lastActiveTime", "desc"),
            limit(100),
          ),
        );
        const fetchedUsers = usersSnap.docs.map(
          (doc) => doc.data() as UserData,
        );
        if (isMounted) setUsers(fetchedUsers);

        const suggestionsSnap = await getDocs(
          query(
            collection(db, "suggestions"),
            orderBy("timestamp", "desc"),
            limit(50),
          ),
        );
        const fetchedSuggestions = suggestionsSnap.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        }));
        if (isMounted) setSuggestions(fetchedSuggestions);

        const exhibitionsSnap = await getDocs(
          query(
            collection(db, "exhibitions"),
            orderBy("timestamp", "desc"),
            limit(50),
          ),
        );
        const fetchedExhibitions = exhibitionsSnap.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        }));
        if (isMounted) setExhibitions(fetchedExhibitions);

        const discussionsSnap = await getDocs(
          query(
            collection(db, "discussions"),
            orderBy("timestamp", "desc"),
            limit(50),
          ),
        );
        const fetchedDiscussions = discussionsSnap.docs.map(
          (doc) => ({ id: doc.id, ...doc.data() }) as Discussion,
        );
        if (isMounted) setDiscussions(fetchedDiscussions);

        const supportSnap = await getDocs(
          query(
            collection(db, "support_tickets"),
            orderBy("updatedAt", "desc"),
            limit(50),
          ),
        );
        const fetchedSupportTickets = supportSnap.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        }));
        if (isMounted) setSupportTickets(fetchedSupportTickets);

        const errorSnap = await getDocs(
          query(
            collection(db, "errors"),
            orderBy("ts", "desc"),
            limit(50),
          ),
        );
        const fetchedErrorLogs = errorSnap.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        }));
        if (isMounted) setErrorLogs(fetchedErrorLogs);
        cachedErrorLogs = fetchedErrorLogs;

        // Update in-memory session cache
        lastAdminFetchTime = now;
        cachedUsers = fetchedUsers;
        cachedSuggestions = fetchedSuggestions;
        cachedExhibitions = fetchedExhibitions;
        cachedDiscussions = fetchedDiscussions;
        cachedSupportTickets = fetchedSupportTickets;
      } catch (e) {
        console.warn(e);
      }
    };
    fetchData();

    return () => {
      isMounted = false;
    };
  }, []);

  const activeUsers = users.filter(
    (u) => Date.now() - (u.lastActiveTime || 0) < 300000,
  ).length;
  const totalUsers = users.length;
  const sysHealth = activeUsers > 50 ? 85 : 98;
  const openTickets = supportTickets.filter((t) => t.status === "open").length;
  const openSuggestions = suggestions.length;
  const bannedCount = users.filter((u) => (u as any).banned).length;
  const pendingSuggestions = suggestions.filter((sug) => !sug.reply).length;
  const errorsLast24h = errorLogs.filter(
    (e) => Date.now() - Number(e.ts || 0) < 24 * 60 * 60 * 1000
  ).length;
  const searchQ = userSearch.trim().toLowerCase();
  const visibleUsers = searchQ
    ? users.filter(
        (u) =>
          (u.displayName || "").toLowerCase().includes(searchQ) ||
          (u.uid || "").includes(searchQ) ||
          ((u as any).email || "").toLowerCase().includes(searchQ)
      )
    : users;

  const handleSuggestionReply = async (id: string) => {
    if (!suggestionReplyText.trim()) return;
    try {
      await updateDoc(doc(db, "suggestions", id), {
        reply: suggestionReplyText.trim(),
        repliedAt: serverTimestamp(),
      });
      const updatedSuggestions = suggestions.map((s) =>
        s.id === id ? { ...s, reply: suggestionReplyText.trim() } : s,
      );
      setSuggestions(updatedSuggestions);
      cachedSuggestions = updatedSuggestions;
      setReplySuggestionId(null);
      setSuggestionReplyText("");
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, `suggestions/${id}`);
    }
  };

  const handleBanUser = async (uid: string, currentStatus: boolean) => {
    const nextBanned = !currentStatus;
    if (nextBanned) {
      if (
        !(await confirmDialog(
          isAr
            ? "هل أنت متأكد من حظر هذا المستخدم؟ لن يتمكن من دخول المنصة."
            : "Are you sure you want to ban this user? They will lose platform access.",
          { title: isAr ? "حظر مستخدم" : "Ban user", danger: true },
        ))
      )
        return;
    }
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "users", uid), { banned: nextBanned });
      batch.update(doc(db, "profiles", uid), { banned: nextBanned });
      await batch.commit();
      setUsers((prev) => {
        const next = prev.map((u) =>
          u.uid === uid ? { ...u, banned: nextBanned } as UserData : u,
        );
        cachedUsers = next;
        return next;
      });
      // Invalidate the cache timestamp to ensure the user list is re-fetched next time
      lastAdminFetchTime = 0;
      showToast(
        nextBanned
          ? isAr
            ? "تم حظر المستخدم."
            : "User banned."
          : isAr
            ? "تم فك حظر المستخدم."
            : "User unbanned.",
        "success",
      );
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, `users/${uid}`);
    }
  };

  // Promote/demote through the server RPC (migration 000024). The RPC is
  // the only sanctioned writer of role — it syncs users+profiles+admins
  // atomically and refuses self-demotion / last-admin / owner accounts.
  const handleSetUserRole = async (target: UserData) => {
    const promoting = target.role !== "admin";
    const confirmed = await confirmDialog(
      promoting
        ? isAr
          ? `جعل ${target.displayName} أدمن؟ سيحصل على وصول كامل للوحة التحكم.`
          : `Make ${target.displayName} an admin? They will get full panel access.`
        : isAr
          ? `إزالة الأدمن عن ${target.displayName}؟ سيفقد الوصول للوحة فورًا.`
          : `Remove admin from ${target.displayName}? They lose panel access immediately.`,
      {
        title: promoting
          ? isAr
            ? "جعل أدمن"
            : "Make admin"
          : isAr
            ? "إزالة أدمن"
            : "Remove admin",
        danger: !promoting,
      },
    );
    if (!confirmed) return;
    const { success, error } = await callRpc("set_user_role", {
      p_uid: target.uid,
      p_role: promoting ? "admin" : "user",
    });
    if (!success) {
      const raw = String((error as any)?.message || "");
      const friendly = raw.includes("PGRST202") || raw.includes("42883")
        ? isAr
          ? "هجرة set_user_role غير مطبقة بعد على السيرفر"
          : "set_user_role migration not applied yet"
        : raw.includes("cannot_demote_self")
          ? isAr
            ? "لا يمكنك إزالة صلاحية الأدمن عن نفسك"
            : "You cannot demote yourself"
          : raw.includes("protected_account")
            ? isAr
              ? "هذا الحساب محمي ولا يزال منه الأدمن من اللوحة"
              : "This account is protected from demotion"
            : raw.includes("last_admin")
              ? isAr
                ? "لا يمكن إزالة آخر أدمن من المنصة"
                : "Cannot remove the last admin"
              : raw.includes("forbidden")
                ? isAr
                  ? "صلاحيتك لا تسمح بهذا الإجراء"
                  : "Your permissions do not allow this"
                : isAr
                  ? "فشل تغيير الدور"
                  : "Failed to change role";
      showToast(friendly, "error");
      return;
    }
    setUsers((prev) => {
      const next = prev.map((u) =>
        u.uid === target.uid ? { ...u, role: promoting ? "admin" : "user" } as UserData : u,
      );
      cachedUsers = next;
      return next;
    });
    lastAdminFetchTime = 0;
    showToast(
      promoting
        ? isAr
          ? "صار المستخدم أدمن."
          : "User is now an admin."
        : isAr
          ? "أُزيلت صلاحية الأدمن."
          : "Admin rights removed.",
      "success",
    );
  };

  const handleDeleteDoc = async (col: string, id: string) => {
    if (
      !(await confirmDialog(
        isAr
          ? "هل أنت متأكد من حذف هذا العنصر نهائياً؟ لا يمكن التراجع."
          : "Are you sure you want to permanently delete this item? This cannot be undone.",
        { title: isAr ? "حذف نهائي" : "Permanent delete", danger: true },
      ))
    )
      return;
    try {
      await deleteDoc(doc(db, col, id));
      // Update local state and the corresponding cached arrays directly to avoid redundant bulk reads
      if (col === "suggestions") {
        setSuggestions((prev) => {
          const next = prev.filter((item) => item.id !== id);
          cachedSuggestions = next;
          return next;
        });
      } else if (col === "exhibitions") {
        setExhibitions((prev) => {
          const next = prev.filter((item) => item.id !== id);
          cachedExhibitions = next;
          return next;
        });
      } else if (col === "discussions") {
        setDiscussions((prev) => {
          const next = prev.filter((item) => item.id !== id);
          cachedDiscussions = next;
          return next;
        });
      } else if (col === "support_tickets") {
        setSupportTickets((prev) => {
          const next = prev.filter((item) => item.id !== id);
          cachedSupportTickets = next;
          return next;
        });
      } else if (col === "errors") {
        setErrorLogs((prev) => {
          const next = prev.filter((item) => item.id !== id);
          cachedErrorLogs = next;
          return next;
        });
      }
    } catch (e) {
      handleFirestoreError(e, OperationType.DELETE, `${col}/${id}`);
    }
  };

  const handleClearErrorLog = async () => {
    if (!(await confirmDialog(
      isAr
        ? "هل أنت متأكد من مسح سجل الأخطاء بالكامل؟"
        : "Are you sure you want to clear the entire error log?",
      { title: isAr ? "مسح سجل الأخطاء" : "Clear error log", danger: true },
    ))) return;
    try {
      await Promise.allSettled(
        errorLogs.map((e) => deleteDoc(doc(db, "errors", e.id))),
      );
      setErrorLogs([]);
      cachedErrorLogs = [];
      showToast(isAr ? "تم مسح سجل الأخطاء." : "Error log cleared.", "success");
    } catch (e) {
      handleFirestoreError(e, OperationType.DELETE, "errors/*");
    }
  };

  // --- Site-basics settings (Phase B) -------------------------------------
  const saveSetting = async (
    key: "maintenance" | "banner" | "features",
    value: any
  ): Promise<boolean> => {
    const ok = await saveSiteSetting(key, value, user.uid);
    showToast(
      ok
        ? isAr
          ? "تم حفظ الإعداد"
          : "Setting saved"
        : isAr
          ? "تعذّر الحفظ — جرّب مرة أخرى"
          : "Save failed — try again",
      ok ? "success" : "error"
    );
    return ok;
  };

  const toggleFeature = (feature: FeatureKey, next: boolean) =>
    saveSetting("features", { ...siteSettings.features, [feature]: next });

  const toggleMaintenance = async () => {
    const next = !siteSettings.maintenance.enabled;
    if (next) {
      if (!maintenanceMessage.trim()) {
        showToast(
          isAr ? "اكتب رسالة الصيانة أولًا" : "Write the maintenance message first",
          "warning"
        );
        return;
      }
      if (
        !(await confirmDialog(
          isAr
            ? "تفعيل وضع الصيانة سيمنع دخول كل المستخدمين (عدا الأدمنز) فورًا. متأكد؟"
            : "Enabling maintenance blocks every user except admins, immediately. Sure?",
          { title: isAr ? "وضع الصيانة" : "Maintenance mode", danger: true }
        ))
      )
        return;
    }
    await saveSetting("maintenance", {
      enabled: next,
      message: maintenanceMessage,
    });
  };

  const formatErrorTime = (ts: any): string => {
    if (!ts) return "—";
    const n = typeof ts === "number" ? ts : Number(ts);
    if (!Number.isFinite(n)) return String(ts);
    const diff = Date.now() - n;
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return new Date(n).toLocaleDateString();
  };

  const renderSwitch = (
    on: boolean,
    onToggle: () => void,
    label: string,
    disabled = false
  ) => (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "relative w-14 h-8 rounded-full border transition-colors shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
        on ? "bg-emerald-500/30 border-emerald-400/60" : "bg-white/5 border-white/20"
      )}
    >
      <span
        className={cn(
          "absolute top-1 w-6 h-6 rounded-full bg-white shadow transition-all",
          on ? "end-1" : "start-1"
        )}
      />
    </button>
  );

  // Defense in depth: never render the panel for non-admins, however it was
  // reached (deep link, stale state, future routing changes). Data/actions
  // are also RLS-gated server-side; this keeps the UI itself clean.
  if (user.role !== "admin") return null;

  const adminCard = "bg-[#080b1a]/70 backdrop-blur-xl border border-white/10 rounded-[2rem] p-6";
  const adminInput =
    "w-full bg-[#0a0f25] border border-white/10 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-indigo-400 transition-colors";
  const adminPrimaryBtn =
    "px-5 py-2.5 rounded-xl font-bold text-sm bg-gradient-to-l from-indigo-500 to-fuchsia-500 hover:from-indigo-400 hover:to-fuchsia-400 text-white transition-all inline-flex items-center gap-2 min-h-[44px]";
  const severityChip: Record<string, string> = {
    critical: "bg-red-500/20 text-red-300 border-red-500/40",
    high: "bg-orange-500/20 text-orange-300 border-orange-500/40",
    medium: "bg-yellow-500/20 text-yellow-300 border-yellow-500/40",
    low: "bg-sky-500/20 text-sky-300 border-sky-500/40",
  };
  const tapeKindChip: Record<string, string> = {
    click: "bg-cyan-500/20 text-cyan-300",
    console: "bg-amber-500/20 text-amber-300",
    key: "bg-indigo-500/20 text-indigo-300",
  };
  const adminSections = [
    { id: "overview" as const, label: isAr ? "نظرة عامة" : "Overview", icon: LayoutDashboard },
    { id: "users" as const, label: isAr ? "المستخدمون" : "Users", icon: Users },
    { id: "broadcast" as const, label: isAr ? "البث" : "Broadcast", icon: Radio },
    { id: "system" as const, label: isAr ? "النظام" : "System", icon: Server },
    { id: "settings" as const, label: isAr ? "إعدادات الموقع" : "Site Settings", icon: Settings },
  ];
  const toggleableFeatures: { key: FeatureKey; label: string; desc: string }[] = [
    {
      key: "challenges",
      label: isAr ? "النزالات" : "Challenges",
      desc: isAr ? "إخفاء تبويب النزالات من التنقل ومنع فتحه" : "Hide the Challenges tab and block opening it",
    },
    {
      key: "fleets",
      label: isAr ? "الأساطيل" : "Fleets",
      desc: isAr ? "إخفاء تبويب الأساطيل من التنقل ومنع فتحه" : "Hide the Fleets tab and block opening it",
    },
    {
      key: "discussions",
      label: isAr ? "النقاشات" : "Discussions",
      desc: isAr ? "إخفاء تبويب النقاشات من التنقل ومنع فتحه" : "Hide the Discussions tab and block opening it",
    },
    {
      key: "blackholes",
      label: isAr ? "الثقوب السوداء" : "Black Holes",
      desc: isAr ? "إخفاء تبويب الثقوب السوداء من التنقل ومنع فتحه" : "Hide the Black Holes tab and block opening it",
    },
  ];
  const kpis = [
    {
      label: isAr ? "إجمالي المستخدمين" : "Total Users",
      value: String(totalUsersExact ?? totalUsers),
      icon: Users,
      cls: "text-indigo-300 bg-indigo-500/15 border-indigo-400/30",
    },
    {
      label: isAr ? "نشطون الآن" : "Active Now",
      value: String(activeUsers),
      icon: Activity,
      cls: "text-emerald-300 bg-emerald-500/15 border-emerald-400/30",
    },
    {
      label: isAr ? "محظورون" : "Banned",
      value: String(bannedCount),
      icon: Lock,
      cls: "text-red-300 bg-red-500/15 border-red-400/30",
    },
    {
      label: isAr ? "تذاكر مفتوحة" : "Open Tickets",
      value: String(openTickets),
      icon: MessageSquare,
      cls: "text-amber-300 bg-amber-500/15 border-amber-400/30",
    },
    {
      label: isAr ? "اقتراحات بانتظار رد" : "Pending Suggestions",
      value: String(pendingSuggestions),
      icon: MessageCircle,
      cls: "text-fuchsia-300 bg-fuchsia-500/15 border-fuchsia-400/30",
    },
    {
      label: isAr ? "أخطاء آخر ٢٤ ساعة" : "Errors (24h)",
      value: String(errorsLast24h),
      icon: AlertTriangle,
      cls: "text-orange-300 bg-orange-500/15 border-orange-400/30",
    },
  ];

  return (
    <div className="w-full max-w-7xl mx-auto pb-24 text-white" dir={isAr ? "rtl" : "ltr"}>
      {/* Top bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500/30 to-fuchsia-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0">
            <Shield className="w-6 h-6 text-indigo-300" />
          </div>
          <div>
            <h1 className="text-2xl font-black font-display text-white">
              {isAr ? "لوحة الإدارة" : "Admin Panel"}
            </h1>
            <p className="text-xs text-gray-400">
              {isAr ? "مركز القيادة والتحكم العام" : "Command & Control Center"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs font-mono text-gray-300" dir="ltr">
            {new Date().toLocaleTimeString("en-US", { hour12: false })}
          </span>
          <span className="px-3 py-1.5 rounded-full bg-fuchsia-500/15 border border-fuchsia-400/30 text-xs font-black text-fuchsia-300">
            {isAr ? "أدمن" : "ADMIN"}
          </span>
        </div>
      </header>

      {/* Section navigation */}
      <nav aria-label={isAr ? "أقسام لوحة الإدارة" : "Admin sections"} className="flex gap-2 overflow-x-auto pb-2 mb-6">
        {adminSections.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => setSection(item.id)}
              className={cn(
                "flex items-center gap-2 px-4 py-2.5 rounded-full border text-sm font-bold whitespace-nowrap transition-all min-h-[44px] cursor-pointer",
                active
                  ? "bg-gradient-to-l from-indigo-500 to-fuchsia-500 border-transparent text-white shadow-[0_0_20px_rgba(99,102,241,0.35)]"
                  : "bg-white/5 border-white/10 text-gray-300 hover:bg-white/10 hover:text-white"
              )}
            >
              <Icon size={16} />
              {item.label}
            </button>
          );
        })}
      </nav>

      {section === "overview" && (
        <div className="space-y-6">
          {/* KPI strip */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
            {kpis.map((kpi) => {
              const Icon = kpi.icon;
              return (
                <div key={kpi.label} className={cn(adminCard, "p-5")}>
                  <div className={cn("w-10 h-10 rounded-xl border flex items-center justify-center mb-3", kpi.cls)}>
                    <Icon size={18} />
                  </div>
                  <p className="text-2xl font-black font-display text-white">{kpi.value}</p>
                  <p className="text-[11px] text-gray-500 mt-1">{kpi.label}</p>
                </div>
              );
            })}
          </div>

          {/* Quick actions */}
          <div className={adminCard}>
            <h3 className="text-lg font-black font-display text-white mb-4">
              {isAr ? "إجراءات سريعة" : "Quick Actions"}
            </h3>
            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={() => setSection("broadcast")} className={adminPrimaryBtn}>
                <Radio size={16} /> {isAr ? "بث إعلان" : "Broadcast"}
              </button>
              <button
                type="button"
                onClick={() => setSection("users")}
                className="px-5 py-2.5 rounded-xl font-bold text-sm bg-white/5 border border-white/10 hover:bg-white/10 text-gray-200 transition-all inline-flex items-center gap-2 min-h-[44px]"
              >
                <Users size={16} /> {isAr ? "إدارة المستخدمين" : "Manage Users"}
              </button>
              <button
                type="button"
                onClick={() => setSection("system")}
                className="px-5 py-2.5 rounded-xl font-bold text-sm bg-white/5 border border-white/10 hover:bg-white/10 text-gray-200 transition-all inline-flex items-center gap-2 min-h-[44px]"
              >
                <Server size={16} /> {isAr ? "النظام والأخطاء" : "System & Errors"}
              </button>
              {onOpenSupport && (
                <button
                  type="button"
                  onClick={onOpenSupport}
                  className="px-5 py-2.5 rounded-xl font-bold text-sm bg-white/5 border border-white/10 hover:bg-white/10 text-gray-200 transition-all inline-flex items-center gap-2 min-h-[44px]"
                >
                  <MessageSquare size={16} /> {isAr ? "فتح صفحة الدعم" : "Open Support Page"}
                </button>
              )}
            </div>
            <p className="text-xs text-gray-500 mt-4">
              {isAr
                ? "الدعم والاقتراحات يعيشون بصفحة الدعم الخاصة — اللوحة هنا للتحكم والمراقبة."
                : "Support & suggestions live on their own page — this panel is for control & monitoring."}
            </p>
          </div>

          {/* Recent errors preview */}
          <div className={adminCard}>
            <div className="flex items-center justify-between gap-3 mb-4">
              <h3 className="text-lg font-black font-display text-white flex items-center gap-2">
                <AlertTriangle size={18} className="text-amber-400" />
                {isAr ? "أحدث الأخطاء" : "Latest Errors"}
              </h3>
              <button
                type="button"
                onClick={() => setSection("system")}
                className="text-xs font-bold text-indigo-300 hover:text-indigo-200"
              >
                {isAr ? "عرض الكل" : "View all"}
              </button>
            </div>
            {errorLogs.length === 0 ? (
              <p className="text-sm text-emerald-400 font-bold text-center py-6">
                {isAr ? "لا أخطاء مسجّلة. النظام يعمل بسلاسة" : "No errors logged. System running smooth"}
              </p>
            ) : (
              <div className="space-y-2">
                {errorLogs.slice(0, 5).map((err) => (
                  <div key={err.id} className="flex items-start justify-between gap-3 bg-black/30 border border-red-500/20 rounded-xl p-3">
                    <div className="min-w-0">
                      <span className="inline-block text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 font-bold mb-1">
                        {err.source || "unknown"}
                      </span>
                      <p className="text-xs text-red-100 break-words leading-relaxed" dir="ltr">{err.message}</p>
                    </div>
                    <span className="text-[10px] text-gray-500 shrink-0">{formatErrorTime(err.ts)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === "users" && (
        <div className={adminCard}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h3 className="text-lg font-black font-display text-white flex items-center gap-2">
              <Users size={18} className="text-indigo-300" />
              {isAr ? "المستخدمون" : "Users"}
              <span className="text-xs text-gray-500 font-sans">({visibleUsers.length})</span>
            </h3>
            <div className="relative w-full sm:w-72">
              <Search size={16} className="absolute top-1/2 -translate-y-1/2 start-3 text-gray-500 pointer-events-none" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder={isAr ? "ابحث بالاسم أو المعرف..." : "Search by name or id..."}
                className={cn(adminInput, "ps-9 py-2.5")}
                aria-label={isAr ? "بحث المستخدمين" : "Search users"}
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[680px]">
              <thead>
                <tr className="text-start text-gray-500 text-xs border-b border-white/10">
                  <th scope="col" className="py-2.5 px-3 text-start font-bold">{isAr ? "المستخدم" : "User"}</th>
                  <th scope="col" className="py-2.5 px-3 text-start font-bold">{isAr ? "المستوى" : "Level"}</th>
                  <th scope="col" className="py-2.5 px-3 text-start font-bold">XP</th>
                  <th scope="col" className="py-2.5 px-3 text-start font-bold">{isAr ? "الحالة" : "Status"}</th>
                  <th scope="col" className="py-2.5 px-3 text-start font-bold">{isAr ? "إجراءات" : "Actions"}</th>
                </tr>
              </thead>
              <tbody>
                {visibleUsers.map((u) => {
                  const online = Date.now() - (u.lastActiveTime || 0) < 300000;
                  const banned = !!(u as any).banned;
                  return (
                    <tr key={u.uid} className="border-b border-white/5 hover:bg-white/[0.03] transition-colors">
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="relative shrink-0">
                            <img
                              src={u.photoURL || "https://api.dicebear.com/7.x/bottts/svg?seed=" + u.uid}
                              alt=""
                              className="w-10 h-10 rounded-full border border-white/15 object-cover"
                              referrerPolicy="no-referrer"
                            />
                            {online && <span className="absolute bottom-0 end-0 w-2.5 h-2.5 bg-emerald-400 rounded-full border-2 border-[#080b1a]" />}
                          </div>
                          <div className="min-w-0">
                            <p className="font-bold text-white truncate flex items-center gap-2">
                              {u.displayName}
                              {u.role === "admin" && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-fuchsia-500/20 border border-fuchsia-400/30 text-fuchsia-300 font-bold shrink-0">
                                  {isAr ? "أدمن" : "ADMIN"}
                                </span>
                              )}
                              {banned && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 border border-red-400/30 text-red-300 font-bold shrink-0">
                                  {isAr ? "محظور" : "BANNED"}
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-gray-500 truncate">
                              {u.currentActivity || (online ? (isAr ? "متصل الآن" : "Online") : isAr ? "خامل" : "Idle")}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-gray-200 font-bold">LVL {getLevelFromXp(u.xp || 0)}</td>
                      <td className="py-3 px-3 text-gray-300 tabular-nums">{(u.xp || 0).toLocaleString()}</td>
                      <td className="py-3 px-3">
                        <span className={cn("text-[11px] font-bold px-2 py-1 rounded-full border", online ? "text-emerald-300 bg-emerald-500/10 border-emerald-400/30" : "text-gray-400 bg-white/5 border-white/10")}>
                          {online ? (isAr ? "متصل" : "Online") : (isAr ? "غير متصل" : "Offline")}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2">
                          {onSelectUser && (
                            <button
                              type="button"
                              onClick={() => onSelectUser(u.uid)}
                              title={isAr ? "عرض البروفايل" : "View profile"}
                              aria-label={isAr ? "عرض البروفايل" : "View profile"}
                              className="p-2.5 rounded-xl bg-white/5 border border-white/10 text-gray-300 hover:bg-white/10 hover:text-white transition-all min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer"
                            >
                              <Eye size={16} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditingUser(u)}
                            title={isAr ? "تعديل المستخدم" : "Edit user"}
                            aria-label={isAr ? "تعديل المستخدم" : "Edit user"}
                            className="p-2.5 rounded-xl bg-indigo-500/15 border border-indigo-400/30 text-indigo-300 hover:bg-indigo-500/25 transition-all min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer"
                          >
                            <Settings size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleBanUser(u.uid, banned)}
                            title={banned ? (isAr ? "فك الحظر" : "Unban") : (isAr ? "حظر المستخدم" : "Ban user")}
                            aria-label={banned ? (isAr ? "فك الحظر" : "Unban") : (isAr ? "حظر المستخدم" : "Ban user")}
                            className={cn(
                              "p-2.5 rounded-xl border transition-all min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer",
                              banned
                                ? "bg-emerald-500/15 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/25"
                                : "bg-red-500/10 border-red-400/30 text-red-300 hover:bg-red-500/20"
                            )}
                          >
                            {banned ? <Unlock size={16} /> : <Lock size={16} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSetUserRole(u)}
                            title={
                              u.role === "admin"
                                ? isAr
                                  ? "إزالة صلاحية الأدمن"
                                  : "Remove admin rights"
                                : isAr
                                  ? "جعل أدمن"
                                  : "Make admin"
                            }
                            aria-label={
                              u.role === "admin"
                                ? isAr
                                  ? "إزالة صلاحية الأدمن"
                                  : "Remove admin rights"
                                : isAr
                                  ? "جعل أدمن"
                                  : "Make admin"
                            }
                            className={cn(
                              "px-2.5 rounded-xl border text-[11px] font-black transition-all min-w-[40px] min-h-[40px] flex items-center justify-center gap-1 cursor-pointer",
                              u.role === "admin"
                                ? "bg-fuchsia-500/15 border-fuchsia-400/30 text-fuchsia-200 hover:bg-fuchsia-500/25"
                                : "bg-white/5 border-white/10 text-gray-300 hover:bg-white/10 hover:text-white",
                            )}
                          >
                            <Shield size={15} />
                            {u.role === "admin"
                              ? isAr
                                ? "إزالة أدمن"
                                : "Demote"
                              : isAr
                                ? "جعل أدمن"
                                : "Promote"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {visibleUsers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-sm text-gray-500">
                      {isAr ? "لا مستخدمين مطابقين للبحث" : "No users match the search"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {users.length >= 100 && (
            <p className="text-[11px] text-gray-500 mt-3">
              {isAr ? "يعرض أحدث ١٠٠ مستخدم فقط — ابحث للوصول لغيرهم." : "Showing the latest 100 users — search to find others."}
            </p>
          )}
        </div>
      )}

      {section === "broadcast" && (
        <div className="space-y-6">
          <div className={adminCard}>
            <h3 className="text-lg font-black font-display text-white flex items-center gap-2 mb-2">
              <Radio size={18} className="text-amber-300" />
              {isAr ? "إعلان عام وتنبيه طارئ" : "Announcement & Emergency Alert"}
            </h3>
            <p className="text-xs text-gray-500 mb-4">
              {isAr
                ? "الإعلان العادي يصل بمنطقة الإشعارات. التنبيه الطارئ يقاطع شاشة الجميع فورًا لمدة ١٠ دقائق."
                : "A normal announcement lands in notifications. An emergency alert interrupts everyone's screen for 10 minutes."}
            </p>
            <textarea
              value={announcementText}
              onChange={(e) => setAnnouncementText(e.target.value)}
              placeholder={isAr ? "اكتب الرسالة..." : "Write the message..."}
              className={cn(adminInput, "min-h-[90px] resize-y mb-4")}
              aria-label={isAr ? "نص الرسالة" : "Message text"}
            />
            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={handleSendAnnouncement} className={adminPrimaryBtn}>
                <Radio size={16} /> {isAr ? "إرسال إعلان للجميع" : "Send announcement"}
              </button>
              <button
                type="button"
                onClick={handleEmergencyAlert}
                className="px-5 py-2.5 rounded-xl font-bold text-sm bg-red-500/15 border border-red-400/40 text-red-300 hover:bg-red-500/25 transition-all inline-flex items-center gap-2 min-h-[44px]"
              >
                <AlertTriangle size={16} /> {isAr ? "إطلاق تنبيه طارئ" : "Trigger emergency alert"}
              </button>
            </div>
          </div>

          <div className={adminCard}>
            <h3 className="text-lg font-black font-display text-white flex items-center gap-2 mb-2">
              <Radio size={18} className="text-cyan-300" />
              {isAr ? "المنشورات الأخيرة — السحب والحذف" : "Recent posts — retract & delete"}
            </h3>
            <p className="text-xs text-gray-500 mb-4">
              {isAr
                ? "حذف أي منشور هنا يخفيه فورًا من جميع المستخدمين."
                : "Deleting any post here hides it immediately for all users."}
            </p>
            {[
              { titleAr: "إعلانات عامة", titleEn: "Announcements", items: recentBroadcasts, textOf: (d: any) => d.text || "", dateOf: (d: any) => d.timestamp, kind: "global_notifications" as const },
              { titleAr: "تنبيهات طارئة", titleEn: "Emergency alerts", items: recentAlerts, textOf: (d: any) => d.message || "", dateOf: (d: any) => d.createdAt, kind: "admin_alerts" as const },
              { titleAr: "تحديثات المنصة", titleEn: "Platform updates", items: recentUpdates, textOf: (d: any) => d.title || "", dateOf: (d: any) => d.timestamp, kind: "app_updates" as const },
            ].map((group) => (
              <div key={group.kind} className="mb-5 last:mb-0">
                <h4 className="text-xs font-black text-gray-400 mb-2">{isAr ? group.titleAr : group.titleEn}</h4>
                {group.items.length === 0 ? (
                  <p className="text-[11px] text-gray-600 py-2">{isAr ? "لا منشورات بعد." : "No posts yet."}</p>
                ) : (
                  group.items.map((d: any) => (
                    <div key={d.id} className="flex items-center gap-3 py-2.5 border-b border-white/5 last:border-0">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-gray-200 truncate">{group.textOf(d)}</p>
                        <p className="text-[11px] text-gray-500">{new Date(group.dateOf(d) || Date.now()).toLocaleString(isAr ? "ar-EG" : "en-GB", { hour12: false })}</p>
                      </div>
                      <button type="button" onClick={() => handleRetractPost(group.kind, d.id)} aria-label={isAr ? "سحب المنشور" : "Retract post"} className="shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/25 transition-all hover:scale-110 active:scale-90">
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {section === "system" && (
        <div className="space-y-6">
          {/* Central error queue */}
          <div className={adminCard}>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h3 className="text-lg font-black font-display text-white flex items-center gap-2">
                <AlertTriangle size={18} className="text-amber-400" />
                {isAr ? "فلتر الأخطاء المركزي" : "Central Error Queue"}
                {queue.length > 0 && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/30 text-amber-300 font-bold">
                    {queue.length}
                  </span>
                )}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {(["critical", "high", "medium", "low"] as const).map((sev) =>
                  queue.some((e) => e.severity === sev) ? (
                    <span key={sev} className={cn("text-[10px] px-2 py-1 rounded-full border font-bold", severityChip[sev])}>
                      {sev} {queue.filter((e) => e.severity === sev).length}
                    </span>
                  ) : null
                )}
                <button
                  type="button"
                  onClick={() => { clearQueue(); showToast("تم مسح فلتر الأخطاء", "success"); }}
                  disabled={queue.length === 0}
                  className="text-[11px] font-bold px-3 py-2 rounded-lg bg-red-500/15 border border-red-400/30 text-red-300 hover:bg-red-500/25 transition-colors disabled:opacity-30 min-h-[36px]"
                >
                  {isAr ? "مسح الفلتر" : "Clear filter"}
                </button>
                <button
                  type="button"
                  onClick={() => downloadQueue()}
                  disabled={queue.length === 0}
                  className="text-[11px] font-bold px-3 py-2 rounded-lg bg-sky-500/15 border border-sky-400/30 text-sky-300 hover:bg-sky-500/25 transition-colors disabled:opacity-30 min-h-[36px]"
                >
                  {isAr ? "تنزيل تقرير" : "Download report"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = !errorNotify;
                    const ok = setErrorNotificationsEnabled(next);
                    if (ok) {
                      setErrorNotify(next);
                      showToast(next ? "سأصلك إشعار فوري عند أي خطأ حرج/عالٍ" : "أُطفئت إشعارات الأخطاء", "success");
                    }
                  }}
                  className={cn(
                    "text-[11px] font-bold px-3 py-2 rounded-lg border transition-colors min-h-[36px]",
                    errorNotify
                      ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-200"
                      : "bg-white/5 border-white/10 text-gray-300 hover:bg-white/10"
                  )}
                >
                  {errorNotify ? (isAr ? "الإشعارات مفعّلة" : "Notifications ON") : (isAr ? "فعّل إشعارات الأخطاء" : "Enable error alerts")}
                </button>
              </div>
            </div>
            <div className="space-y-2 max-h-96 overflow-y-auto custom-scrollbar">
              {queue.length === 0 ? (
                <p className="text-center py-8 text-sm font-bold text-emerald-400">
                  {isAr ? "الفلتر نظيف — كل شيء تحت السيطرة" : "Queue is clean — all under control"}
                </p>
              ) : (
                queue.map((e) => (
                  <div key={e.id} className={cn("bg-black/30 border rounded-xl p-3", e.dismissed ? "opacity-40 border-white/10" : "border-amber-400/20")}>
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setExpandedErrorId(expandedErrorId === e.id ? null : e.id)}
                        className="flex-1 min-w-0 text-start cursor-pointer"
                      >
                        <span className="flex items-center gap-2 flex-wrap mb-1">
                          <span className={cn("text-[10px] uppercase px-1.5 py-0.5 rounded font-bold border", severityChip[e.severity] || severityChip.low)}>{e.severity}</span>
                          <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-gray-300 font-bold">{e.source}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-yellow-500/20 text-yellow-300 font-bold">×{e.count}</span>
                          <span className="text-[10px] text-gray-500">{formatErrorTime(e.lastAt)}</span>
                          {e.dismissed && <span className="text-[10px] text-gray-500">({isAr ? "مخفِ" : "dismissed"})</span>}
                        </span>
                        <span className="block text-xs text-amber-50 break-words leading-relaxed" dir="ltr">{e.message}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => dismissError(e.id)}
                        title={isAr ? "إخفاء" : "Dismiss"}
                        aria-label={isAr ? "إخفاء" : "Dismiss"}
                        className="p-2 rounded-lg text-gray-500 hover:text-amber-300 hover:bg-white/5 shrink-0 transition-colors cursor-pointer"
                      >
                        <Eye size={14} />
                      </button>
                    </div>
                    {expandedErrorId === e.id && (
                      <div className="mt-2 pt-2 border-t border-white/10 space-y-1">
                        {e.stack && (
                          <pre className="p-2 bg-black/50 rounded-lg text-[10px] text-orange-300 overflow-x-auto whitespace-pre-wrap max-h-40 overflow-y-auto custom-scrollbar" dir="ltr">{e.stack}</pre>
                        )}
                        {e.context && (
                          <pre className="text-[10px] text-gray-400 overflow-x-auto whitespace-pre-wrap" dir="ltr">{JSON.stringify(e.context, null, 2)}</pre>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Session tape (this browser) */}
          <div className={adminCard}>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h3 className="text-lg font-black font-display text-white flex items-center gap-2">
                <Video size={18} className="text-cyan-300" />
                {isAr ? "شريط الجلسة — هذا المتصفح" : "Session Tape — This Browser"}
              </h3>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-gray-500">{sessionEvts.length} {isAr ? "حدث" : "events"}</span>
                <button
                  type="button"
                  onClick={() => { clearSessionTape(); showToast("تم مسح شريط الجلسة", "success"); }}
                  disabled={sessionEvts.length === 0}
                  className="text-[11px] font-bold px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-gray-300 hover:bg-white/10 transition-colors disabled:opacity-30 min-h-[36px]"
                >
                  {isAr ? "مسح الشريط" : "Clear tape"}
                </button>
              </div>
            </div>
            <p className="text-[11px] text-gray-500 mb-3">
              {isAr
                ? "يسجّل أحداث متصفحك الحالي (نقرات وتنقّل وتنبيهات) — ليس تتبعًا لمستخدمين آخرين."
                : "Records this browser's events (clicks, navigation, warnings) — not other users."}
            </p>
            <div className="space-y-1.5 max-h-80 overflow-y-auto custom-scrollbar">
              {sessionEvts.length === 0 ? (
                <p className="text-center py-8 text-xs font-bold text-gray-400">
                  {isAr ? "الشريط فاضي حاليًا — أي كبسة أو تنقل أو تنبيه رح يُسجّل لحظيًا." : "Tape is empty — clicks, navigation and warnings will be recorded live."}
                </p>
              ) : (
                [...sessionEvts].reverse().map((ev, i) => (
                  <div key={String(ev.at) + "-" + i} className="flex items-start gap-2 bg-black/30 border border-white/5 rounded-lg p-2 text-[11px]">
                    <span className="text-[10px] text-gray-500 mt-0.5 shrink-0 tabular-nums">{formatErrorTime(ev.at)}</span>
                    <span className={cn("text-[10px] uppercase px-1.5 py-0.5 rounded shrink-0 font-bold", tapeKindChip[ev.kind] || "bg-gray-600/20 text-gray-300")}>{ev.kind}</span>
                    <span className="text-gray-300 break-words leading-relaxed" dir="auto">{ev.detail}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Error log */}
          <div className={adminCard}>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h3 className="text-lg font-black font-display text-white flex items-center gap-2">
                <AlertTriangle size={18} className="text-red-400" />
                {isAr ? "سجل الأخطاء" : "Error Log"}
              </h3>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-gray-500">{errorLogs.length} {isAr ? "خطأ مسجّل" : "logged"}</span>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="text-[11px] font-bold px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-gray-300 hover:bg-white/10 transition-colors min-h-[36px]"
                >
                  {isAr ? "تحديث" : "Refresh"}
                </button>
                <button
                  type="button"
                  onClick={handleClearErrorLog}
                  disabled={errorLogs.length === 0}
                  className="text-[11px] font-bold px-3 py-2 rounded-lg bg-red-500/15 border border-red-400/30 text-red-300 hover:bg-red-500/25 transition-colors disabled:opacity-30 min-h-[36px]"
                >
                  {isAr ? "مسح السجل" : "Clear log"}
                </button>
              </div>
            </div>
            <div className="space-y-2 max-h-96 overflow-y-auto custom-scrollbar">
              {errorLogs.length === 0 ? (
                <p className="text-center py-8 text-sm font-bold text-emerald-400">
                  {isAr ? "لا أخطاء مسجّلة — النظام يعمل بسلاسة" : "No errors logged — system running smooth"}
                </p>
              ) : (
                errorLogs.map((err) => (
                  <div key={err.id} className="bg-black/30 border border-red-500/20 rounded-xl p-3">
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setExpandedErrorId(expandedErrorId === err.id ? null : err.id)}
                        className="flex-1 min-w-0 text-start cursor-pointer"
                      >
                        <span className="flex items-center gap-2 flex-wrap mb-1">
                          <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 font-bold">{err.source || "unknown"}</span>
                          {err.count > 1 && <span className="text-[10px] px-1.5 py-0.5 rounded bg-yellow-500/20 text-yellow-300 font-bold">×{err.count}</span>}
                          <span className="text-[10px] text-gray-500">{formatErrorTime(err.ts)}</span>
                          {err.userName && <span className="text-[10px] text-cyan-400 truncate">{err.userName}</span>}
                        </span>
                        <span className="block text-xs text-red-100 break-words leading-relaxed" dir="ltr">{err.message}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDoc("errors", err.id)}
                        title={isAr ? "حذف" : "Delete"}
                        aria-label={isAr ? "حذف" : "Delete"}
                        className="p-2 rounded-lg text-red-400 hover:bg-red-500/15 shrink-0 transition-colors cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    {expandedErrorId === err.id && (
                      <div className="mt-2 pt-2 border-t border-white/10 space-y-1">
                        {err.url && <div className="text-[10px] text-gray-500 truncate" dir="ltr">{err.url}</div>}
                        {err.uid && <div className="text-[10px] text-gray-500 truncate" dir="ltr">uid: {err.uid}</div>}
                        {err.stack && (
                          <pre className="p-2 bg-black/50 rounded-lg text-[10px] text-orange-300 overflow-x-auto whitespace-pre-wrap max-h-40 overflow-y-auto custom-scrollbar" dir="ltr">{err.stack}</pre>
                        )}
                        {err.context && (
                          <pre className="p-2 bg-black/50 rounded-lg text-[10px] text-cyan-300 overflow-x-auto whitespace-pre-wrap max-h-40 overflow-y-auto custom-scrollbar" dir="ltr">{JSON.stringify(err.context, null, 2)}</pre>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Content moderation */}
          <div className={adminCard}>
            <h3 className="text-lg font-black font-display text-white flex items-center gap-2 mb-4">
              <Eye size={18} className="text-indigo-300" />
              {isAr ? "إشراف المحتوى" : "Content Moderation"}
            </h3>
            <h4 className="text-sm font-bold text-gray-200 mb-2 flex items-center gap-2">
              <ImageIcon size={15} className="text-fuchsia-300" />
              {isAr ? "صور المعرض" : "Gallery media"} ({exhibitions.length})
            </h4>
            {exhibitions.length === 0 ? (
              <p className="text-xs text-gray-500 mb-5">{isAr ? "لا وسائط حاليًا" : "No media yet"}</p>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2 mb-5 max-h-72 overflow-y-auto custom-scrollbar">
                {exhibitions.map((ex) => (
                  <div key={ex.id} className="relative group aspect-square overflow-hidden rounded-xl border border-white/10 bg-black">
                    <img src={ex.url || undefined} alt="" className="w-full h-full object-cover opacity-70 group-hover:opacity-100 transition-opacity" referrerPolicy="no-referrer" />
                    <button
                      type="button"
                      onClick={() => handleDeleteDoc("exhibitions", ex.id)}
                      title={isAr ? "حذف" : "Delete"}
                      aria-label={isAr ? "حذف" : "Delete"}
                      className="absolute top-1.5 end-1.5 bg-red-900/85 hover:bg-red-700 text-white p-1.5 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <h4 className="text-sm font-bold text-gray-200 mb-2 flex items-center gap-2">
              <MessageCircle size={15} className="text-sky-300" />
              {isAr ? "النقاشات" : "Discussions"} ({discussions.length})
            </h4>
            {discussions.length === 0 ? (
              <p className="text-xs text-gray-500">{isAr ? "لا نقاشات حاليًا" : "No discussions yet"}</p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto custom-scrollbar">
                {discussions.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-3 bg-black/30 border border-white/5 rounded-xl px-3 py-2.5">
                    <span className="text-xs text-gray-200 truncate">{d.title}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteDoc("discussions", d.id)}
                      title={isAr ? "حذف" : "Delete"}
                      aria-label={isAr ? "حذف" : "Delete"}
                      className="p-2 rounded-lg text-red-400 hover:bg-red-500/15 shrink-0 transition-colors cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === "settings" && (
        <div className="space-y-6">
          {siteSettingsLoadState === "missing_table" && (
            <div className="bg-amber-500/10 border border-amber-400/40 rounded-[2rem] p-6">
              <h3 className="text-lg font-black font-display text-amber-200 mb-2">
                {isAr ? "جدول الإعدادات غير مفعّل بعد" : "Settings table not enabled yet"}
              </h3>
              <p className="text-sm text-amber-100/80 leading-relaxed">
                {isAr ? "طبّق هجرة" : "Apply migration"}{" "}
                <code dir="ltr" className="bg-black/40 px-1.5 py-0.5 rounded text-amber-200">20261205000011_site_settings</code>{" "}
                {isAr
                  ? "من Supabase SQL Editor ثم حدّث الصفحة. لحدّها الموقع يشتغل بالوضع الافتراضي الآمن (كل المزايا شغالة)."
                  : "in the Supabase SQL Editor, then reload. Until then the site runs on safe defaults (everything on)."}
              </p>
            </div>
          )}

          <div className={cn("space-y-6", siteSettingsLoadState === "missing_table" && "opacity-50 pointer-events-none")}>
            {/* Maintenance */}
            <div className={adminCard}>
              <div className="flex items-start justify-between gap-4 mb-4">
                <div>
                  <h3 className="text-lg font-black font-display text-white flex items-center gap-2">
                    <ShieldAlert size={18} className="text-amber-300" />
                    {isAr ? "وضع الصيانة" : "Maintenance Mode"}
                  </h3>
                  <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">
                    {isAr
                      ? "عند التفعيل، كل المستخدمين (بما فيهم الضيوف) بيشوفوا رسالة الصيانة وما بيقدروا يدخلوا الموقع. الأدمنز دائمًا بيقدروا يدخلوا — ما في قفل عليك."
                      : "When on, everyone (guests included) sees the maintenance message and cannot enter. Admins can always enter — you can never lock yourself out."}
                  </p>
                </div>
                {renderSwitch(
                  siteSettings.maintenance.enabled,
                  toggleMaintenance,
                  isAr ? "وضع الصيانة" : "Maintenance mode"
                )}
              </div>
              <label className="block text-xs font-bold text-gray-300 mb-1.5" htmlFor="admin-maintenance-msg">
                {isAr ? "رسالة الصيانة" : "Maintenance message"}
              </label>
              <textarea
                id="admin-maintenance-msg"
                value={maintenanceMessage}
                onChange={(e) => setMaintenanceMessage(e.target.value)}
                placeholder={isAr ? "مثال: نعمل على تحسينات جوهرية ونرجع بعد قليل" : "e.g. We're applying core improvements and will be right back"}
                className={cn(adminInput, "min-h-[70px] resize-y")}
              />
            </div>

            {/* Global banner */}
            <div className={adminCard}>
              <div className="flex items-start justify-between gap-4 mb-4">
                <div>
                  <h3 className="text-lg font-black font-display text-white flex items-center gap-2">
                    <Radio size={18} className="text-indigo-300" />
                    {isAr ? "الإشعار العالمي" : "Global Banner"}
                  </h3>
                  <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">
                    {isAr
                      ? "شريط ثابت يظهر أعلى الموقع لكل المستخدمين عند التفعيل."
                      : "A persistent bar shown at the top of the site for everyone when enabled."}
                  </p>
                </div>
                {renderSwitch(
                  siteSettings.banner.enabled,
                  () => saveSetting("banner", { enabled: !siteSettings.banner.enabled, text: bannerText }),
                  isAr ? "الإشعار العالمي" : "Global banner"
                )}
              </div>
              <label className="block text-xs font-bold text-gray-300 mb-1.5" htmlFor="admin-banner-text">
                {isAr ? "نص الإشعار" : "Banner text"}
              </label>
              <div className="flex flex-wrap gap-3">
                <input
                  id="admin-banner-text"
                  type="text"
                  value={bannerText}
                  onChange={(e) => setBannerText(e.target.value)}
                  placeholder={isAr ? "مثال: فعالية نهاية الأسبوع — ضغط القراءة مضاعف" : "e.g. Weekend event — double reading XP"}
                  className={cn(adminInput, "flex-1 min-w-[220px]")}
                />
                <button
                  type="button"
                  onClick={() => saveSetting("banner", { enabled: siteSettings.banner.enabled, text: bannerText })}
                  className={adminPrimaryBtn}
                >
                  {isAr ? "حفظ النص" : "Save text"}
                </button>
              </div>
            </div>

            {/* Feature toggles */}
            <div className={adminCard}>
              <h3 className="text-lg font-black font-display text-white flex items-center gap-2 mb-2">
                <Settings size={18} className="text-fuchsia-300" />
                {isAr ? "المزايا" : "Features"}
              </h3>
              <p className="text-xs text-gray-500 mb-4 leading-relaxed">
                {isAr
                  ? "إطفاء ميزة يخفي تبويبها من التنقل ويمنع فتحها فورًا. الأساسيات (الرئيسية، الجدول، الصدارة، البروفايل، الدعم) تبقى شغالة دائمًا."
                  : "Turning a feature off hides its tab and blocks opening it right away. Core tabs (Home, Schedule, Leaderboard, Profile, Support) always stay on."}
              </p>
              <div className="space-y-3">
                {toggleableFeatures.map((f) => (
                  <div key={f.key} className="flex items-center justify-between gap-4 bg-black/30 border border-white/5 rounded-2xl p-4">
                    <div className="min-w-0">
                      <p className="font-bold text-white text-sm">{f.label}</p>
                      <p className="text-[11px] text-gray-500 mt-0.5">{f.desc}</p>
                    </div>
                    {renderSwitch(
                      siteSettings.features[f.key],
                      () => toggleFeature(f.key, !siteSettings.features[f.key]),
                      f.label
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Editor modal */}
      <AnimatePresence>
        {editingUser && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-[#080b1a] border border-indigo-400/30 rounded-[2rem] p-6 shadow-[0_0_60px_rgba(99,102,241,0.25)] w-full max-w-md space-y-4 max-h-[90dvh] overflow-y-auto"
              dir={isAr ? "rtl" : "ltr"}
            >
              <div className="flex justify-between items-center border-b border-white/10 pb-3">
                <h3 className="font-black font-display text-white">
                  {isAr ? "تعديل" : "Edit"}: {editingUser.displayName}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  aria-label={isAr ? "إغلاق" : "Close"}
                  className="p-2 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-gray-300 mb-1.5" htmlFor="admin-edit-xp">
                    {isAr ? "نقاط الخبرة (XP)" : "XP Value"}
                  </label>
                  <input
                    id="admin-edit-xp"
                    type="number"
                    value={editingUser.xp}
                    onChange={(e) => setEditingUser({ ...editingUser, xp: parseInt(e.target.value) || 0 })}
                    className={adminInput}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-300 mb-1.5" htmlFor="admin-edit-level">
                    {isAr ? "المستوى (يُحسب تلقائيًا من الـXP)" : "Level (derived from XP automatically)"}
                  </label>
                  <input
                    id="admin-edit-level"
                    type="number"
                    value={getLevelFromXp(editingUser.xp || 0)}
                    readOnly
                    aria-readonly="true"
                    className={adminInput + " opacity-70 cursor-not-allowed"}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-300 mb-1.5" htmlFor="admin-edit-sessions">
                    {isAr ? "جلسات التركيز الكلية" : "Total Focus Sessions"}
                  </label>
                  <input
                    id="admin-edit-sessions"
                    type="number"
                    value={editingUser.totalFocusSessions || 0}
                    onChange={(e) => setEditingUser({ ...editingUser, totalFocusSessions: parseInt(e.target.value) || 0 })}
                    className={adminInput}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-300 mb-1.5" htmlFor="admin-edit-activity">
                    {isAr ? "الحالة الحالية (نشاط)" : "Status Override (Activity)"}
                  </label>
                  <input
                    id="admin-edit-activity"
                    type="text"
                    value={editingUser.currentActivity || ""}
                    onChange={(e) => setEditingUser({ ...editingUser, currentActivity: e.target.value })}
                    className={adminInput}
                  />
                </div>
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    await adminSetXP(
                      editingUser.uid,
                      editingUser.xp,
                      undefined,
                      editingUser.currentActivity,
                      editingUser.totalFocusSessions
                    );
                    setEditingUser(null);
                  }}
                  className={cn(adminPrimaryBtn, "flex-1 justify-center")}
                >
                  {isAr ? "حفظ التعديلات" : "Save changes"}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 rounded-xl border border-white/10 text-gray-300 hover:bg-white/10 transition-all text-sm font-bold min-h-[44px]"
                >
                  {isAr ? "إلغاء" : "Cancel"}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
