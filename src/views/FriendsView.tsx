import React, { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  Users,
  UserPlus,
  Search,
  Check,
  X,
  Ban,
  ShieldAlert,
  Globe,
  MessageSquare,
  UserCheck,
  Clock,
} from "lucide-react";
import { db, getDocs } from "../firebase";
import { collection, query, where, orderBy, limit } from "firebase/firestore";
import { UserData } from "../shared";
import { useLanguage } from "../context/LanguageContext";
import { showToast } from "../lib/cosmicUI";
import { getLevelFromXp } from "../lib/levelConfig";
import { cn } from "../lib/utils";
import {
  acceptFriendRequest,
  blockUser,
  cancelSentFriendRequest,
  computeMutualFriendIds,
  declineFriendRequest,
  filterProfilesByName,
  getLocalBlockedIds,
  isAcceptedFriendship,
  isOnlineNow,
  sendFriendRequest,
  unblockUser,
  unfriendUsers,
  type FriendActor,
} from "../lib/friends";

interface FriendsViewProps {
  user: UserData;
  onSelectUser: (uid: string) => void;
}

const ONLINE_WINDOW_MS = 300_000;

export const FriendsView: React.FC<FriendsViewProps> = ({ user, onSelectUser }) => {
  const { isAr } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [profilesByUid, setProfilesByUid] = useState<Map<string, UserData>>(new Map());
  const [friendStatusById, setFriendStatusById] = useState<Map<string, string>>(new Map());
  const [incoming, setIncoming] = useState<any[]>([]);
  const [mutualsByFriend, setMutualsByFriend] = useState<Map<string, string[]>>(new Map());
  const [blockedIds, setBlockedIds] = useState<string[]>(
    () => (user as any)?.blockedUserIds ?? getLocalBlockedIds(user.uid),
  );
  const [searchText, setSearchText] = useState("");
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [expandedMutualFor, setExpandedMutualFor] = useState<string | null>(null);

  const me: FriendActor = useMemo(
    () => ({ uid: user.uid, displayName: user.displayName, photoURL: user.photoURL || null }),
    [user.uid, user.displayName, user.photoURL],
  );
  const blockedSet = useMemo(() => new Set(blockedIds), [blockedIds]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [profilesSnap, myFriendsSnap] = await Promise.all([
        getDocs(collection(db, "profiles")),
        getDocs(collection(db, "users", user.uid, "friends")),
      ]);

      const profiles = new Map<string, UserData>();
      profilesSnap.docs.forEach((d: any) => {
        const data = d.data() as UserData;
        const uid = (data as any).uid || d.id;
        if (uid) profiles.set(uid, { ...data, uid });
      });
      setProfilesByUid(profiles);

      const statusById = new Map<string, string>();
      myFriendsSnap.docs.forEach((d: any) => {
        const data = d.data() as any;
        const fid = data.id || d.id;
        // Legacy rows have no status and are accepted friendships.
        const status = isAcceptedFriendship(data.status) ? "accepted" : data.status;
        if (fid && status) statusById.set(fid, status);
      });
      setFriendStatusById(statusById);

      const incomingSnap = await getDocs(
        query(
          collection(db, "users", user.uid, "notifications"),
          where("type", "==", "friend_request"),
          orderBy("timestamp", "desc"),
          limit(50),
        ),
      ).catch(() => null);
      setIncoming(
        incomingSnap
          ? incomingSnap.docs
              .map((d: any) => ({ id: d.id, ...d.data() }))
              .filter((n: any) => n.senderId && !blockedSet.has(n.senderId))
          : [],
      );

      // Mutual friends: intersect each accepted friend's accepted list with mine.
      const myAccepted = new Set(
        [...statusById.entries()].filter(([, s]) => s === "accepted").map(([id]) => id),
      );
      const mutualEntries = await Promise.all(
        [...myAccepted].map(async (fid) => {
          try {
            const snap = await getDocs(collection(db, "users", fid, "friends"));
            const theirs = new Set<string>();
            snap.docs.forEach((d: any) => {
              const data = d.data() as any;
              const tid = data.id || d.id;
              if (tid && data.status === "accepted") theirs.add(tid);
            });
            return [fid, computeMutualFriendIds(myAccepted, theirs)] as const;
          } catch {
            return [fid, [] as string[]] as const;
          }
        }),
      );
      setMutualsByFriend(new Map(mutualEntries));
    } catch (e) {
      console.error("Failed loading friends data:", e);
    } finally {
      setLoading(false);
    }
  }, [user.uid, blockedSet]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const runBusy = async (key: string, action: () => Promise<void>) => {
    if (busyIds.has(key)) return;
    setBusyIds((prev) => new Set(prev).add(key));
    try {
      await action();
    } catch (e) {
      console.error(e);
      showToast(isAr ? "حدث خطأ، حاول مرة أخرى" : "Something went wrong, try again", "error");
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      setConfirmKey(null);
    }
  };

  const acceptedFriends = useMemo(() => {
    const now = Date.now();
    return [...friendStatusById.entries()]
      .filter(([id, status]) => status === "accepted" && profilesByUid.has(id) && !blockedSet.has(id))
      .map(([id]) => profilesByUid.get(id)!)
      .sort((a, b) => {
        const aOnline = isOnlineNow(a.lastActiveTime, now) ? 0 : 1;
        const bOnline = isOnlineNow(b.lastActiveTime, now) ? 0 : 1;
        if (aOnline !== bOnline) return aOnline - bOnline;
        return (a.displayName || "").localeCompare(b.displayName || "");
      });
  }, [friendStatusById, profilesByUid, blockedSet]);

  const sentPending = useMemo(
    () =>
      [...friendStatusById.entries()]
        .filter(([id, status]) => status === "pending" && profilesByUid.has(id))
        .map(([id]) => profilesByUid.get(id)!),
    [friendStatusById, profilesByUid],
  );

  const onlineFriendCount = useMemo(
    () => acceptedFriends.filter((f) => isOnlineNow(f.lastActiveTime, Date.now())).length,
    [acceptedFriends],
  );

  const discoverProfiles = useMemo(() => {
    const all = [...profilesByUid.values()].sort(
      (a, b) => (b.lastActiveTime || 0) - (a.lastActiveTime || 0),
    );
    const searching = searchText.trim().length > 0;
    const exclude = new Set<string>([user.uid, ...blockedIds]);
    if (!searching) {
      for (const [id, status] of friendStatusById) {
        if (status === "accepted" || status === "pending") exclude.add(id);
      }
    }
    return filterProfilesByName(all, searchText, exclude).slice(0, searching ? 20 : 12);
  }, [profilesByUid, searchText, blockedIds, friendStatusById, user.uid]);

  const blockedProfiles = useMemo(
    () => blockedIds.map((id) => profilesByUid.get(id)).filter(Boolean) as UserData[],
    [blockedIds, profilesByUid],
  );

  const handleSend = (target: UserData) =>
    runBusy(`send:${target.uid}`, async () => {
      await sendFriendRequest(me, target.uid);
      showToast(isAr ? "تم إرسال طلب الصداقة!" : "Friend request sent!", "success");
      await loadAll();
    });

  const handleCancelSent = (target: UserData) =>
    runBusy(`cancel:${target.uid}`, async () => {
      await cancelSentFriendRequest(user.uid, target.uid);
      showToast(isAr ? "أُلغي الطلب" : "Request cancelled", "info");
      await loadAll();
    });

  const handleAccept = (notif: any) =>
    runBusy(`accept:${notif.id}`, async () => {
      await acceptFriendRequest(me, notif.senderId, notif.id);
      showToast(isAr ? "أنتم الآن رفقاء فضاء! 🚀" : "Now space companions! 🚀", "success");
      await loadAll();
    });

  const handleDecline = (notif: any) =>
    runBusy(`decline:${notif.id}`, async () => {
      await declineFriendRequest(me, notif.senderId, notif.id);
      await loadAll();
    });

  const handleUnfriend = (target: UserData) =>
    runBusy(`unfriend:${target.uid}`, async () => {
      await unfriendUsers(user.uid, target.uid);
      showToast(isAr ? "تم إلغاء الصداقة" : "Friendship removed", "info");
      await loadAll();
    });

  const handleBlock = (target: UserData) =>
    runBusy(`block:${target.uid}`, async () => {
      const next = await blockUser(me, target.uid, blockedIds);
      setBlockedIds(next);
      showToast(isAr ? "تم حظر المستخدم" : "User blocked", "warning");
      await loadAll();
    });

  const handleUnblock = (targetUid: string) =>
    runBusy(`unblock:${targetUid}`, async () => {
      setBlockedIds(unblockUser(user.uid, targetUid, blockedIds));
      showToast(isAr ? "تم فك الحظر" : "User unblocked", "success");
      await loadAll();
    });

  const now = Date.now();

  const Avatar = ({ profile, sizeClass = "h-12 w-12" }: { profile: UserData; sizeClass?: string }) => {
    const online = isOnlineNow(profile.lastActiveTime, now);
    return (
      <div className="relative shrink-0">
        {profile.photoURL ? (
          <img
            src={profile.photoURL}
            alt={profile.displayName || ""}
            referrerPolicy="no-referrer"
            className={cn(sizeClass, "rounded-2xl object-cover border border-white/10")}
          />
        ) : (
          <div
            className={cn(
              sizeClass,
              "rounded-2xl bg-indigo-600/40 border border-indigo-400/30 flex items-center justify-center text-lg font-black text-indigo-200",
            )}
          >
            {(profile.displayName || "؟").charAt(0)}
          </div>
        )}
        <span
          className={cn(
            "absolute -bottom-0.5 -end-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#0b0c1a]",
            online ? "bg-emerald-400" : "bg-gray-500",
          )}
          aria-label={online ? (isAr ? "متصل الآن" : "Online now") : undefined}
        />
      </div>
    );
  };

  const ProfileMeta = ({ profile }: { profile: UserData }) => {
    const online = isOnlineNow(profile.lastActiveTime, now);
    return (
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-black text-white">{profile.displayName || "—"}</span>
          <span className="shrink-0 rounded-full bg-white/5 border border-white/10 px-2 py-0.5 text-[10px] font-bold text-indigo-200">
            Lv {getLevelFromXp(profile.xp || 0)}
          </span>
        </div>
        <div className="truncate text-xs text-gray-400">
          {online
            ? isAr
              ? "متصل الآن"
              : "Online now"
            : isAr
              ? "غير متصل"
              : "Offline"}
        </div>
      </div>
    );
  };

  const actionBtn =
    "min-h-11 px-3 rounded-xl text-xs font-black flex items-center gap-1.5 transition-transform hover:scale-105 active:scale-95 focus-visible:ring-2 focus-visible:ring-indigo-300 disabled:opacity-50 disabled:pointer-events-none";
  const confirmRow = (key: string, label: string, onConfirm: () => void) => (
    <div className="flex items-center gap-2">
      <span className="text-[11px] font-bold text-rose-300">{label}</span>
      <button
        onClick={onConfirm}
        className={cn(actionBtn, "bg-rose-600 hover:bg-rose-500 text-white")}
      >
        {isAr ? "تأكيد" : "Confirm"}
      </button>
      <button
        onClick={() => setConfirmKey(null)}
        className={cn(actionBtn, "bg-white/5 border border-white/10 text-gray-200")}
      >
        {isAr ? "تراجع" : "Cancel"}
      </button>
    </div>
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-indigo-300 font-bold">
        {isAr ? "جارٍ تحميل الأصدقاء…" : "Loading friends…"}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 pb-28 md:pb-10">
      {/* Header + real stats */}
      <div className="rounded-3xl border border-white/10 bg-space-dark/40 backdrop-blur-md p-5 md:p-6">
        <div className="flex items-center gap-3 mb-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-l from-indigo-600 to-fuchsia-600 text-white">
            <Users size={22} />
          </div>
          <div>
            <h2 className="text-xl font-black text-white">{isAr ? "الأصدقاء" : "Friends"}</h2>
            <p className="text-xs text-gray-400">
              {isAr ? "رفقاء المدار — أصدقاؤك وطلباتك" : "Your orbit companions and requests"}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
          {[
            { label: isAr ? "الأصدقاء" : "Friends", value: acceptedFriends.length },
            { label: isAr ? "متصلون الآن" : "Online now", value: onlineFriendCount },
            { label: isAr ? "طلبات واردة" : "Incoming", value: incoming.length },
            { label: isAr ? "محظورون" : "Blocked", value: blockedIds.length },
          ].map((s) => (
            <div key={s.label} className="rounded-2xl bg-white/[0.04] border border-white/10 py-3">
              <div className="text-2xl font-black text-white font-mono">{s.value}</div>
              <div className="text-[11px] font-bold text-gray-400">{s.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Incoming requests */}
      {incoming.length > 0 && (
        <section>
          <h3 className="mb-3 flex items-center gap-2 text-base font-black text-white">
            <MessageSquare size={18} className="text-amber-300" />
            {isAr ? "طلبات واردة" : "Incoming requests"}
            <span className="rounded-full bg-amber-400/15 border border-amber-400/30 px-2 py-0.5 text-[11px] font-bold text-amber-200">
              {incoming.length}
            </span>
          </h3>
          <div className="space-y-2">
            {incoming.map((n: any) => {
              const sender = profilesByUid.get(n.senderId);
              return (
                <motion.div
                  key={n.id}
                  whileHover={{ scale: 1.01 }}
                  className="flex items-center gap-3 rounded-2xl border border-white/10 bg-space-dark/40 backdrop-blur-md p-3"
                >
                  {sender ? (
                    <Avatar profile={sender} />
                  ) : (
                    <div className="h-12 w-12 shrink-0 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-gray-300 font-black">
                      {(n.senderName || "؟").charAt(0)}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-black text-white">{n.senderName || sender?.displayName || "—"}</div>
                    <div className="truncate text-xs text-gray-400">{n.content || ""}</div>
                  </div>
                  <button
                    disabled={busyIds.has(`accept:${n.id}`)}
                    onClick={() => handleAccept(n)}
                    className={cn(actionBtn, "bg-emerald-500 hover:bg-emerald-400 text-white")}
                  >
                    <Check size={16} /> {isAr ? "قبول" : "Accept"}
                  </button>
                  <button
                    disabled={busyIds.has(`decline:${n.id}`)}
                    onClick={() => handleDecline(n)}
                    className={cn(actionBtn, "bg-white/5 border border-white/10 text-gray-200")}
                  >
                    <X size={16} /> {isAr ? "رفض" : "Decline"}
                  </button>
                </motion.div>
              );
            })}
          </div>
        </section>
      )}

      {/* Search / discover — the only search now that the standalone tab is gone */}
      <div>
        <label htmlFor="friends-search" className="sr-only">
          {isAr ? "ابحث عن رائد فضاء بالاسم" : "Search astronauts by name"}
        </label>
        <div className="relative">
          <Search size={18} className="absolute top-1/2 -translate-y-1/2 start-4 text-gray-400" />
          <input
            id="friends-search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={isAr ? "ابحث عن رائد فضاء بالاسم…" : "Search astronauts by name…"}
            className="w-full min-h-12 rounded-2xl bg-space-dark/60 border border-white/10 ps-11 pe-4 text-white placeholder:text-gray-500 outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          />
        </div>
      </div>

      {/* My friends */}
      <section>
        <h3 className="mb-3 flex items-center gap-2 text-base font-black text-white">
          <UserCheck size={18} className="text-emerald-300" />
          {isAr ? "أصدقائي" : "My friends"}
        </h3>
        {acceptedFriends.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-6 text-center text-sm text-gray-400">
            {isAr ? "لا أصدقاء بعد — ابحث عن رائد فضاء وأضفه من الأسفل." : "No friends yet — search below and add someone."}
          </div>
        ) : (
          <div className="space-y-2">
            {acceptedFriends.map((friend) => {
              const mutuals = mutualsByFriend.get(friend.uid) || [];
              const expanded = expandedMutualFor === friend.uid;
              return (
                <motion.div
                  key={friend.uid}
                  whileHover={{ scale: 1.005 }}
                  className="rounded-2xl border border-white/10 bg-space-dark/40 backdrop-blur-md p-3"
                >
                  <div className="flex items-center gap-3">
                    <Avatar profile={friend} />
                    <ProfileMeta profile={friend} />
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                      <button
                        onClick={() => onSelectUser(friend.uid)}
                        className={cn(actionBtn, "bg-indigo-500 hover:bg-indigo-400 text-white")}
                      >
                        {isAr ? "الملف" : "Profile"}
                      </button>
                      {mutuals.length > 0 && (
                        <button
                          onClick={() => setExpandedMutualFor(expanded ? null : friend.uid)}
                          className={cn(actionBtn, "bg-white/5 border border-white/10 text-gray-200")}
                          aria-expanded={expanded}
                        >
                          {isAr ? `${mutuals.length} مشترك` : `${mutuals.length} mutual`}
                        </button>
                      )}
                    </div>
                  </div>
                  {expanded && mutuals.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-white/10 pt-3">
                      {mutuals.map((mid) => {
                        const mp = profilesByUid.get(mid);
                        return mp ? (
                          <button
                            key={mid}
                            onClick={() => onSelectUser(mid)}
                            className="flex min-h-11 items-center gap-2 rounded-full bg-white/5 border border-white/10 px-3 text-xs font-bold text-gray-100 transition-transform hover:scale-105 active:scale-95 focus-visible:ring-2 focus-visible:ring-indigo-300"
                          >
                            {mp.photoURL ? (
                              <img src={mp.photoURL} alt="" referrerPolicy="no-referrer" className="h-7 w-7 rounded-full object-cover" />
                            ) : (
                              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-600/40 font-black">
                                {(mp.displayName || "؟").charAt(0)}
                              </span>
                            )}
                            {mp.displayName}
                          </button>
                        ) : null;
                      })}
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
                    {confirmKey === `unfriend:${friend.uid}` ? (
                      confirmRow(`unfriend:${friend.uid}`, isAr ? "إلغاء الصداقة؟" : "Remove friend?", () => handleUnfriend(friend))
                    ) : confirmKey === `block:${friend.uid}` ? (
                      confirmRow(`block:${friend.uid}`, isAr ? "حظر هذا المستخدم؟" : "Block this user?", () => handleBlock(friend))
                    ) : (
                      <>
                        <button
                          onClick={() => setConfirmKey(`unfriend:${friend.uid}`)}
                          className={cn(actionBtn, "bg-white/5 border border-white/10 text-gray-200")}
                        >
                          {isAr ? "إلغاء الصداقة" : "Unfriend"}
                        </button>
                        <button
                          onClick={() => setConfirmKey(`block:${friend.uid}`)}
                          className={cn(actionBtn, "bg-rose-500/10 border border-rose-400/30 text-rose-200")}
                        >
                          <Ban size={15} /> {isAr ? "حظر" : "Block"}
                        </button>
                      </>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}
      </section>

      {/* Sent pending */}
      {sentPending.length > 0 && (
        <section>
          <h3 className="mb-3 flex items-center gap-2 text-base font-black text-white">
            <Clock size={18} className="text-sky-300" />
            {isAr ? "طلباتي المرسلة" : "Sent requests"}
          </h3>
          <div className="space-y-2">
            {sentPending.map((target) => (
              <div
                key={target.uid}
                className="flex items-center gap-3 rounded-2xl border border-white/10 bg-space-dark/40 backdrop-blur-md p-3"
              >
                <Avatar profile={target} />
                <ProfileMeta profile={target} />
                <span className="shrink-0 rounded-full bg-sky-400/10 border border-sky-400/30 px-2.5 py-1 text-[11px] font-bold text-sky-200">
                  {isAr ? "بانتظار الرد" : "Pending"}
                </span>
                <button
                  disabled={busyIds.has(`cancel:${target.uid}`)}
                  onClick={() => handleCancelSent(target)}
                  className={cn(actionBtn, "bg-white/5 border border-white/10 text-gray-200")}
                >
                  {isAr ? "إلغاء الطلب" : "Cancel"}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Discover / search results */}
      <section>
        <h3 className="mb-3 flex items-center gap-2 text-base font-black text-white">
          <Globe size={18} className="text-fuchsia-300" />
          {searchText.trim()
            ? isAr
              ? "نتائج البحث"
              : "Search results"
            : isAr
              ? "اكتشف رواد فضاء"
              : "Discover astronauts"}
        </h3>
        {discoverProfiles.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-6 text-center text-sm text-gray-400">
            {searchText.trim()
              ? isAr
                ? "لا نتائج مطابقة لبحثك."
                : "No matches for your search."
              : isAr
                ? "لا أحد جديد حاليًا."
                : "Nobody new right now."}
          </div>
        ) : (
          <div className="space-y-2">
            {discoverProfiles.map((target) => {
              const status = friendStatusById.get(target.uid);
              return (
                <motion.div
                  key={target.uid}
                  whileHover={{ scale: 1.005 }}
                  className="flex items-center gap-3 rounded-2xl border border-white/10 bg-space-dark/40 backdrop-blur-md p-3"
                >
                  <Avatar profile={target} />
                  <ProfileMeta profile={target} />
                  {status === "accepted" ? (
                    <button
                      onClick={() => onSelectUser(target.uid)}
                      className={cn(actionBtn, "bg-emerald-500/15 border border-emerald-400/30 text-emerald-200")}
                    >
                      <Check size={16} /> {isAr ? "صديق" : "Friend"}
                    </button>
                  ) : status === "pending" ? (
                    <button
                      disabled={busyIds.has(`cancel:${target.uid}`)}
                      onClick={() => handleCancelSent(target)}
                      className={cn(actionBtn, "bg-sky-400/10 border border-sky-400/30 text-sky-200")}
                    >
                      <Clock size={15} /> {isAr ? "تم الإرسال" : "Sent"}
                    </button>
                  ) : (
                    <button
                      disabled={busyIds.has(`send:${target.uid}`)}
                      onClick={() => handleSend(target)}
                      className={cn(actionBtn, "bg-indigo-500 hover:bg-indigo-400 text-white")}
                    >
                      <UserPlus size={16} /> {isAr ? "إضافة صديق" : "Add friend"}
                    </button>
                  )}
                </motion.div>
              );
            })}
          </div>
        )}
      </section>

      {/* Blocked */}
      {blockedProfiles.length > 0 && (
        <section>
          <h3 className="mb-3 flex items-center gap-2 text-base font-black text-white">
            <ShieldAlert size={18} className="text-rose-300" />
            {isAr ? "المحظورون" : "Blocked"}
          </h3>
          <div className="space-y-2">
            {blockedProfiles.map((target) => (
              <div
                key={target.uid}
                className="flex items-center gap-3 rounded-2xl border border-rose-400/20 bg-rose-950/20 backdrop-blur-md p-3"
              >
                <Avatar profile={target} />
                <ProfileMeta profile={target} />
                <button
                  disabled={busyIds.has(`unblock:${target.uid}`)}
                  onClick={() => handleUnblock(target.uid)}
                  className={cn(actionBtn, "bg-white/5 border border-white/10 text-gray-100")}
                >
                  {isAr ? "فك الحظر" : "Unblock"}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export default FriendsView;
