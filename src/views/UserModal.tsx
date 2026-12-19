import { playSound } from "../lib/sound";
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, Component } from "react";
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
  Ban,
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
  Search, Globe2, UserCircle,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import StarBackground from "../components/StarBackground";

import { cn } from "../lib/utils";
import { showToast } from "../lib/cosmicUI";
import { blockUser, getLocalBlockedIds, isAcceptedFriendship, unblockUser } from "../lib/friends";
import {
  auth,
  db,
  signInWithGoogle,
  logout,
  handleFirestoreError,
  OperationType,
} from "../firebase";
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
import { UserSearchView } from "../components/UserSearchView";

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


import { SURAHS, BADGES, MeteorEffect, RECITERS, UserData, Fleet, Discussion, Reply, ScheduleItem, Room, Challenge, Message } from '../shared';
import { getLevelFromXp, getLevelProgress, getLevelColor, getXpToNextLevel } from '../lib/levelConfig';
import NotificationsDropdown from './NotificationsDropdown';
import Dashboard from './Dashboard';
import NavPill from './NavPill';
import MobileNavPill from './MobileNavPill';
import DockButton from './DockButton';
import ChallengeModal from './ChallengeModal';
import ArticleModal from './ArticleModal';
import HomeView from './HomeView';
import StationCard from './StationCard';
import ExhibitionGallery from './ExhibitionGallery';
import SuggestionsSection from './SuggestionsSection';
import QuranPlayer from './QuranPlayer';
import PersonalTasks from './PersonalTasks';
import StudyRoomView from './StudyRoomView';
import LeaderboardView from './LeaderboardView';
import FocusHeatmap from './FocusHeatmap';
import ProfileView from './ProfileView';
import DiscussionsView from './DiscussionsView';
import ScheduleView from './ScheduleView';
import BadgeCard from './BadgeCard';
import CosmicDiary from './CosmicDiary';
import NavLink from './NavLink';
import BlackHolesView from './BlackHolesView';
import FleetsView from './FleetsView';

export default function UserModal({
  userId,
  currentUserId,
  currentUser,
  onClose,
}: {
  userId: string;
  currentUserId: string;
  currentUser?: UserData;
  onClose: () => void;
}) {
  const [userData, setUserData] = useState<UserData | null>(null);
  const [isFriend, setIsFriend] = useState(false);
  const [requestSent, setRequestSent] = useState(false);
  const [blockedList, setBlockedList] = useState<string[]>(
    () => (currentUser as any)?.blockedUserIds ?? getLocalBlockedIds(currentUserId),
  );
  const isBlocked = blockedList.includes(userId);
  const [friendBusy, setFriendBusy] = useState(false);
  const [myFleet, setMyFleet] = useState<Fleet | null>(null);
  const [showChallengeModal, setShowChallengeModal] = useState(false);
  const [challengeDuration, setChallengeDuration] = useState(25);

  useEffect(() => {
    let isMounted = true;
    if (currentUser?.fleetId) {
      getDoc(doc(db, "fleets", currentUser.fleetId)).then((snap) => {
        if (isMounted && snap.exists()) {
          setMyFleet({ id: snap.id, ...snap.data() } as Fleet);
        }
      });
    }
    return () => {
      isMounted = false;
    };
  }, [currentUser?.fleetId]);

  const handleInviteToFleet = async () => {
    if (!myFleet || !currentUser?.fleetId) return;
    if (currentUser.isGuest) {
      showToast("وضع المشاهدة — الدعوات تتطلب حساباً مسجلاً.", "warning");
      return;
    }
    try {
      await updateDoc(doc(db, "users", userId), {
        fleetInvites: arrayUnion(myFleet.id),
      });
      showToast("تم إرسال دعوة الانضمام للأسطول!", "success");
    } catch (e) {}
  };

  useEffect(() => {
    let isMounted = true;
    getDoc(doc(db, "profiles", userId)).then((snap) => {
      if (!isMounted) return;
      if (snap.exists()) setUserData(snap.data() as UserData);
      else onClose?.();
    });
    getDoc(doc(db, "users", currentUserId, "friends", userId)).then(async (snap) => {
      if (!isMounted || !snap.exists()) return;
      const data = snap.data() as { status?: string };
      if (isAcceptedFriendship(data.status)) {
        setIsFriend(true);
        return;
      }
      // Pending marker found — unless the recipient declined meanwhile
      // (their decline notification sits in my own inbox). If declined,
      // clear the stale marker so the button offers a fresh send.
      try {
        const declined = await getDocs(
          query(
            collection(db, "users", currentUserId, "notifications"),
            where("senderId", "==", userId),
            where("type", "==", "friend_request_declined"),
            limit(1),
          ),
        );
        if (!isMounted) return;
        if (!declined.empty) {
          deleteDoc(doc(db, "users", currentUserId, "friends", userId)).catch(() => {});
          return;
        }
      } catch {}
      if (isMounted) setRequestSent(true);
    });
    return () => {
      isMounted = false;
    };
  }, [userId, currentUserId]);



  const sendChallengeFromProfile = async () => {
    if (!userData || !currentUser) return;
    if (currentUser.isGuest) {
      showToast("وضع المشاهدة — التحديات تتطلب حساباً مسجلاً.", "warning");
      return;
    }
    try {
      await addDoc(collection(db, "challenges"), {
        challengerId: currentUserId,
        challengerName: currentUser.displayName,
        challengerPhoto: currentUser.photoURL || null,
        challengedId: userId,
        challengedName: userData.displayName,
        challengedPhoto: userData.photoURL || null,
        status: "pending",
        durationMinutes: challengeDuration,
        createdAt: Date.now(),
      });
      await addDoc(collection(db, "users", userId, "notifications"), {
        type: "challenge_invite",
        senderId: currentUserId,
        senderName: currentUser.displayName,
        senderPhoto: currentUser.photoURL,
        challengeDuration: challengeDuration,
        content: `⚡ ${currentUser.displayName} رمى عليك صفخة تحدي: ${challengeDuration} دقيقة تركيز! رد عليه قبل انتهاء الصلاحية.`,
        read: false,
        timestamp: serverTimestamp(),
      }).catch(console.error);
      setShowChallengeModal(false);
      showToast(`صفخة التحدي مرسلة! ${userData.displayName} سيتلقى إشعاراً بدعوتك.`, "success");
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, "challenges");
    }
  };

  const handleToggleBlock = async () => {
    if (!currentUser || friendBusy) return;
    setFriendBusy(true);
    try {
      if (isBlocked) {
        setBlockedList(unblockUser(currentUserId, userId, blockedList));
        showToast("تم فك الحظر", "success");
      } else {
        const next = await blockUser(
          {
            uid: currentUserId,
            displayName: currentUser.displayName,
            photoURL: currentUser.photoURL || null,
          },
          userId,
          blockedList,
        );
        setBlockedList(next);
        setIsFriend(false);
        setRequestSent(false);
        showToast("تم حظر المستخدم", "warning");
      }
    } catch (e) {
      console.error(e);
      showToast("حدث خطأ، حاول مرة أخرى", "error");
    } finally {
      setFriendBusy(false);
    }
  };

  const handleSendFriendRequest = async () => {
    if (!userData || !currentUser || friendBusy) return;
    if (isBlocked) {
      showToast("هذا المستخدم محظور — فك الحظر أولًا", "warning");
      return;
    }
    if (currentUser.isGuest) {
      showToast("وضع المشاهدة — هذه الإجراءات تتطلب حساباً مسجلاً.", "warning");
      return;
    }

    setFriendBusy(true);
    try {
      if (isFriend) {
        const batch = writeBatch(db);
        batch.delete(doc(db, "users", currentUserId, "friends", userId));
        batch.delete(doc(db, "users", userId, "friends", currentUserId));
        batch.update(doc(db, "users", currentUserId), {
          friendsCount: increment(-1),
        });
        batch.update(doc(db, "users", userId), { friendsCount: increment(-1) });
        await batch.commit();
        setIsFriend(false);
        setRequestSent(false);
        showToast("تم إلغاء الصداقة", "info");
      } else if (!requestSent) {
        // Pending marker on MY side (so the button stays "sent" across
        // visits) + the request notification on their side, atomically.
        const batch = writeBatch(db);
        batch.set(doc(db, "users", currentUserId, "friends", userId), {
          status: "pending",
          timestamp: serverTimestamp(),
        });
        batch.set(doc(collection(db, "users", userId, "notifications")), {
          type: "friend_request",
          senderId: currentUserId,
          senderName: currentUser.displayName,
          senderPhoto: currentUser.photoURL,
          content: `يريد ${currentUser.displayName} أن يكون صديقك في الفضاء!`,
          read: false,
          timestamp: serverTimestamp(),
        });
        await batch.commit();
        setRequestSent(true);
        showToast("تم إرسال طلب الصداقة بنجاح!", "success");
      }
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, "friend_request");
    } finally {
      setFriendBusy(false);
    }
  };

  if (!userData) return null;

  return (
    <div className="fixed inset-0 z-[100] bg-[#000108]/90 overflow-y-auto backdrop-blur-xl">
      <div className="w-full min-h-screen p-4 md:p-8 relative">
        <button
          onClick={onClose}
          className="fixed top-6 left-6 p-4 bg-white/5 hover:bg-white/10 border border-white/10 rounded-full transition-colors z-[110] shadow-xl backdrop-blur-md"
        >
          <X size={24} className="text-gray-300" />
        </button>

        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="max-w-6xl mx-auto space-y-6 pt-16 md:pt-4 pb-20"
        >
          {/* The same profile the owner sees on their own account, read-only.
              Visitor actions (friend / challenge / fleet invite) stay on top. */}
          {userId !== currentUserId && !currentUser?.isGuest && isBlocked && (
            <div className="flex flex-wrap justify-center md:justify-end gap-4">
              <span className="px-6 py-2 rounded-xl font-bold text-sm flex items-center gap-2 min-h-[44px] bg-rose-500/10 border border-rose-400/30 text-rose-200">
                <Ban size={16} /> محظور
              </span>
              <button
                onClick={handleToggleBlock}
                disabled={friendBusy}
                className="px-6 py-2 rounded-xl font-bold text-sm flex items-center gap-2 min-h-[44px] bg-white/5 border border-white/10 hover:bg-white/10 transition-all active:scale-95 disabled:opacity-50"
              >
                فك الحظر
              </button>
            </div>
          )}
          {userId !== currentUserId && !currentUser?.isGuest && !isBlocked && (
            <div className="flex flex-wrap justify-center md:justify-end gap-4">
              <button
                onClick={handleSendFriendRequest}
                disabled={friendBusy || (!isFriend && requestSent)}
                className={cn(
                  "px-6 py-2 rounded-xl font-bold transition-all text-sm flex items-center gap-2 min-h-[44px]",
                  isFriend
                    ? "bg-white/5 border border-white/10 hover:bg-white/10"
                    : requestSent
                      ? "bg-white/5 border border-white/10 text-gray-300 cursor-default"
                      : "bg-indigo-500 hover:bg-indigo-700"
                )}
              >
                {isFriend ? <Users size={16} /> : requestSent ? <CheckCircle size={16} /> : <Plus size={16} />}
                {isFriend ? "إلغاء الصداقة" : requestSent ? "تم إرسال الطلب" : "إرسال طلب صداقة"}
              </button>
              <button
                onClick={() => setShowChallengeModal(true)}
                className="px-6 py-2 rounded-xl font-bold transition-all text-sm flex items-center gap-2 bg-gradient-to-l from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 border border-amber-300/30"
              >
                <Swords size={16} /> صفخة تحدي
              </button>
              {myFleet &&
                (myFleet.ownerId === currentUser?.uid ||
                  myFleet.coAdmins?.includes(currentUser?.uid || "")) &&
                !userData.fleetId && (
                  <button
                    onClick={handleInviteToFleet}
                    className="px-6 py-2 rounded-xl font-bold transition-all text-sm flex items-center gap-2 bg-fuchsia-500 hover:bg-fuchsia-600 border border-fuchsia-400/30"
                  >
                    <Shield size={16} /> دعوة للأسطول
                  </button>
                )}
              <button
                onClick={handleToggleBlock}
                disabled={friendBusy}
                className="px-4 py-2 rounded-xl font-bold text-sm flex items-center gap-2 min-h-[44px] bg-rose-500/10 border border-rose-400/30 text-rose-200 hover:bg-rose-500/20 transition-all active:scale-95 disabled:opacity-50"
              >
                <Ban size={15} /> حظر
              </button>
            </div>
          )}
          <ProfileView user={userData} readOnly />
        </motion.div>
      </div>

      {showChallengeModal && userData && (
        <div className="fixed inset-0 z-[120] bg-[#000108]/90 backdrop-blur-xl flex items-center justify-center p-4" onClick={() => setShowChallengeModal(false)}>
          <div
            className="w-full max-w-sm rounded-3xl glass border border-amber-500/30 p-6 text-center space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center shadow-lg shadow-amber-900/40">
              <Swords size={30} className="text-white" />
            </div>
            <div>
              <h3 className="text-xl font-black text-white">صفخة تحدي لـ {userData.displayName}</h3>
              <p className="text-sm text-gray-400 mt-1">
                اختر مدة السباق — خلالها مين منكم بجمع أكتر دقائق تركيز (بأي محطة) هو الفائز.
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { mins: 25, label: "25 دقيقة" },
                { mins: 50, label: "50 دقيقة" },
                { mins: 90, label: "90 دقيقة" },
                { mins: 360, label: "6 ساعات" },
                { mins: 1440, label: "يوم كامل" },
                { mins: 4320, label: "3 أيام" },
              ].map((opt) => (
                <button
                  key={opt.mins}
                  onClick={() => setChallengeDuration(opt.mins)}
                  className={`py-3 rounded-xl font-black text-sm border transition-colors ${
                    challengeDuration === opt.mins
                      ? "bg-amber-500 text-black border-amber-300"
                      : "bg-white/5 text-gray-300 border-white/10 hover:bg-white/10"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              onClick={sendChallengeFromProfile}
              className="w-full py-3 rounded-xl font-black text-sm bg-gradient-to-l from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white flex items-center justify-center gap-2 transition-colors"
            >
              <Swords size={16} /> إرسال الصفخة
            </button>
            <button
              onClick={() => setShowChallengeModal(false)}
              className="w-full py-2 text-xs font-bold text-gray-500 hover:text-gray-300 transition-colors"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
