import React, { useCallback, useEffect, useState } from "react";
import { useAuthState } from "react-firebase-hooks/auth";
import { doc } from "firebase/firestore";
import { ShieldAlert, Lock, LogIn, ArrowLeft, LogOut } from "lucide-react";
import { auth, db, getDoc, signInWithGoogle, logout } from "../firebase";
import { callRpc, isAdminUser } from "../supabaseAdapter";
import { UserData } from "../shared";
import { useLanguage } from "../context/LanguageContext";
import AdminView from "./AdminView";
import UserModal from "./UserModal";

type GateState = "checking" | "signed-out" | "denied" | "pin" | "open";

const unlockKey = (uid: string) => `orbitx_admin_unlocked:${uid}`;

/**
 * Standalone admin console gate (ADMIN_CONSOLE_PATH). The panel is no
 * longer part of the main site shell or navigation. Entry requires, in
 * order: a signed-in admin account, then the server-verified PIN
 * (migration 000023). Data protection underneath stays server-side
 * (is_admin_user RLS/RPCs) exactly as before.
 */
export default function AdminConsoleGate() {
  const { isAr } = useLanguage();
  const [firebaseUser, authLoading] = useAuthState(auth);
  const [state, setState] = useState<GateState>("checking");
  const [adminUser, setAdminUser] = useState<UserData | null>(null);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (authLoading) return;
      if (!firebaseUser) {
        setState("signed-out");
        return;
      }
      if (firebaseUser.isAnonymous) {
        setState("denied");
        return;
      }
      setState("checking");
      try {
        const snap = await getDoc(doc(db, "users", firebaseUser.uid));
        const data = snap.exists() ? (snap.data() as UserData) : null;
        if (data?.banned) {
          setState("denied");
          return;
        }
        const byRole = data?.role === "admin";
        const byServer = byRole ? true : await isAdminUser(firebaseUser.email);
        if (cancelled) return;
        if (!byRole && !byServer) {
          setState("denied");
          return;
        }
        // A server-verified admin without a users row must not hang the
        // gate on "checking" forever: fall back to auth identity.
        const fallbackAdmin = {
          uid: firebaseUser.uid,
          displayName: firebaseUser.displayName || "Admin",
          email: firebaseUser.email || "",
          photoURL: firebaseUser.photoURL || "",
        } as unknown as UserData;
        setAdminUser(data ? { ...data, role: "admin" } : fallbackAdmin);
        const unlocked =
          sessionStorage.getItem(unlockKey(firebaseUser.uid)) === "1";
        setState(unlocked ? "open" : "pin");
      } catch {
        if (!cancelled) setState("denied");
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [firebaseUser, authLoading]);

  const submitPin = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!firebaseUser || verifying) return;
      setVerifying(true);
      setPinError(false);
      try {
        const { success, data } = await callRpc("verify_admin_pin", { p_pin: pin });
        if (success && data === true) {
          sessionStorage.setItem(unlockKey(firebaseUser.uid), "1");
          setPin("");
          setState("open");
        } else {
          setPinError(true);
          setPin("");
        }
      } catch {
        setPinError(true);
      } finally {
        setVerifying(false);
      }
    },
    [firebaseUser, pin, verifying],
  );

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-[#05060f] text-white flex items-center justify-center p-4">
      <div className="w-full max-w-md">{children}</div>
    </div>
  );

  if (state === "open" && adminUser) {
    return (
      <div className="min-h-screen bg-[#05060f] text-white">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10">
          <span className="text-xs font-bold text-amber-300">
            {isAr ? "وحدة تحكم مستقلة — خارج الموقع الأساسي" : "Standalone console — outside the main site"}
          </span>
          <div className="flex items-center gap-2">
            <a
              href="/"
              className="min-h-11 px-3 rounded-xl bg-white/5 border border-white/10 text-xs font-bold flex items-center gap-1.5 hover:bg-white/10 active:scale-95 transition-transform focus-visible:ring-2 focus-visible:ring-indigo-300"
            >
              <ArrowLeft size={15} /> {isAr ? "عودة للموقع" : "Back to site"}
            </a>
            <button
              onClick={() => logout().catch(() => {})}
              className="min-h-11 px-3 rounded-xl bg-white/5 border border-white/10 text-xs font-bold flex items-center gap-1.5 hover:bg-white/10 active:scale-95 transition-transform focus-visible:ring-2 focus-visible:ring-indigo-300"
            >
              <LogOut size={15} /> {isAr ? "خروج" : "Sign out"}
            </button>
          </div>
        </div>
        <AdminView user={adminUser} onSelectUser={setSelectedUserId} />
        {selectedUserId && (
          <UserModal
            userId={selectedUserId}
            currentUserId={adminUser.uid}
            currentUser={adminUser}
            onClose={() => setSelectedUserId(null)}
          />
        )}
      </div>
    );
  }

  if (state === "signed-out") {
    return shell(
      <div className="rounded-3xl border border-white/10 bg-space-dark/60 backdrop-blur-xl p-8 text-center" dir={isAr ? "rtl" : "ltr"}>
        <ShieldAlert size={40} className="mx-auto mb-4 text-amber-300" />
        <h1 className="text-xl font-black mb-2">
          {isAr ? "وحدة تحكم الإدارة" : "Admin Console"}
        </h1>
        <p className="text-sm text-gray-400 mb-6">
          {isAr
            ? "هذه الصفحة لأدمن الموقع فقط. سجّل دخولك بحساب الأدمن للمتابعة."
            : "This page is for site admins only. Sign in with an admin account to continue."}
        </p>
        <button
          onClick={() => signInWithGoogle().catch(() => {})}
          className="w-full min-h-12 rounded-xl bg-gradient-to-l from-indigo-600 to-fuchsia-600 font-black hover:brightness-110 active:scale-95 transition-transform focus-visible:ring-2 focus-visible:ring-white flex items-center justify-center gap-2"
        >
          <LogIn size={18} /> {isAr ? "تسجيل الدخول بجوجل" : "Sign in with Google"}
        </button>
      </div>,
    );
  }

  if (state === "denied") {
    return shell(
      <div className="rounded-3xl border border-rose-400/30 bg-space-dark/60 backdrop-blur-xl p-8 text-center" dir={isAr ? "rtl" : "ltr"}>
        <ShieldAlert size={40} className="mx-auto mb-4 text-rose-300" />
        <h1 className="text-xl font-black mb-2">
          {isAr ? "غير مصرّح لك بالدخول" : "Access denied"}
        </h1>
        <p className="text-sm text-gray-400 mb-6">
          {isAr
            ? "حسابك الحالي ليس أدمن. الدخول لهذه الصفحة مقتصر على إدارة الموقع."
            : "Your current account is not an admin. This page is restricted to site administration."}
        </p>
        <a
          href="/"
          className="w-full min-h-12 rounded-xl bg-white/5 border border-white/10 font-black hover:bg-white/10 active:scale-95 transition-transform focus-visible:ring-2 focus-visible:ring-indigo-300 flex items-center justify-center"
        >
          {isAr ? "عودة للموقع" : "Back to site"}
        </a>
      </div>,
    );
  }

  if (state === "pin") {
    return shell(
      <form
        onSubmit={submitPin}
        className="rounded-3xl border border-white/10 bg-space-dark/60 backdrop-blur-xl p-8 text-center"
        dir={isAr ? "rtl" : "ltr"}
      >
        <Lock size={36} className="mx-auto mb-4 text-amber-300" />
        <h1 className="text-xl font-black mb-2">
          {isAr ? "الرقم السري للدخول" : "Console PIN"}
        </h1>
        <p className="text-sm text-gray-400 mb-6">
          {isAr
            ? `مرحبًا ${adminUser?.displayName || ""} — أنت أدمن. أدخل الرقم السري للمتابعة.`
            : `Welcome ${adminUser?.displayName || ""} — you're an admin. Enter the PIN to continue.`}
        </p>
        <label htmlFor="admin-pin" className="sr-only">
          {isAr ? "الرقم السري" : "PIN"}
        </label>
        <input
          id="admin-pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={pin}
          onChange={(e) => {
            setPin(e.target.value.replace(/\D/g, "").slice(0, 12));
            setPinError(false);
          }}
          placeholder="••••••"
          aria-invalid={pinError}
          className={`w-full min-h-12 rounded-xl bg-black/30 border px-4 text-center font-mono text-xl tracking-[0.4em] text-white outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
            pinError ? "border-rose-400" : "border-white/20"
          }`}
          dir="ltr"
        />
        {pinError && (
          <p className="mt-3 text-sm font-bold text-rose-300" role="alert">
            {isAr ? "رقم سري غير صحيح" : "Incorrect PIN"}
          </p>
        )}
        <button
          type="submit"
          disabled={verifying || pin.length < 4}
          className="mt-5 w-full min-h-12 rounded-xl bg-gradient-to-l from-indigo-600 to-fuchsia-600 font-black hover:brightness-110 active:scale-95 transition-transform disabled:opacity-50 disabled:pointer-events-none focus-visible:ring-2 focus-visible:ring-white"
        >
          {verifying ? (isAr ? "جارٍ التحقق…" : "Verifying…") : isAr ? "فتح اللوحة" : "Open console"}
        </button>
      </form>,
    );
  }

  return shell(
    <p className="text-center text-indigo-300 font-bold">
      {isAr ? "جارٍ التحقق من الصلاحية…" : "Verifying access…"}
    </p>,
  );
}
