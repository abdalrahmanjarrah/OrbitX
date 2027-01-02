import { useEffect, useState } from "react";
import { Rocket, UserRound, X } from "lucide-react";
import GalaxyHero from "./GalaxyHero";
import { useLanguage } from "../context/LanguageContext";
import { registerWithEmail, signInWithEmail } from "../firebase";

// Desktop-only entry screen: the galaxy hero fills the window like a game
// title screen, with a single sign-in button in the top-right corner.
// The web keeps the full marketing LandingPage; App.tsx swaps this in
// only when isTauri().
export default function DesktopEntry({
  onLogin,
  onGuest,
}: {
  onLogin: () => void;
  onGuest?: () => void;
}) {
  const { isAr } = useLanguage();
  const [panelOpen, setPanelOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Temporary OAuth diagnostics overlay (remove after the login bug fix).
  const [debugLines, setDebugLines] = useState<string[]>([]);
  useEffect(() => {
    try { localStorage.removeItem("orbitx-oauth-debug"); } catch { /* noop */ }
    const read = () => {
      try { setDebugLines(JSON.parse(localStorage.getItem("orbitx-oauth-debug") || "[]")); } catch { /* noop */ }
    };
    read();
    const t = setInterval(read, 800);
    return () => clearInterval(t);
  }, []);

  const submitEmail = async (mode: "signin" | "register") => {
    setError(null);
    setBusy(true);
    try {
      if (mode === "signin") await signInWithEmail(email, password);
      else await registerWithEmail(email, password);
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative h-[100svh] w-full overflow-hidden bg-[#03040a]" dir={isAr ? "rtl" : "ltr"}>
      <GalaxyHero className="w-full" height="100svh" />

      {/* Top bar: brand on one side, the single entry action top-right */}
      <div className="absolute inset-x-0 top-0 z-20 flex items-start justify-between p-5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/20 border border-indigo-400/30">
            <Rocket className="h-5 w-5 text-indigo-300" />
          </span>
          <span className="text-xl font-black tracking-wide text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.8)]">
            OrbitX
          </span>
        </div>
        <button
          type="button"
          onClick={() => setPanelOpen(true)}
          className="min-h-[44px] rounded-full bg-gradient-to-l from-indigo-500 to-fuchsia-500 px-6 font-bold text-white shadow-lg shadow-indigo-950/50 transition-all hover:from-indigo-400 hover:to-fuchsia-400 active:scale-95"
        >
          {isAr ? "تسجيل دخول" : "Sign in"}
        </button>
      </div>

      {/* Title */}
      <div className="pointer-events-none absolute inset-x-0 bottom-16 z-10 text-center">
        <h1 className="text-4xl md:text-6xl font-black text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.9)]">
          OrbitX
        </h1>
        <p className="mt-2 text-base md:text-lg text-indigo-100/90 drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)]">
          {isAr ? "ابدأ رحلتك بين النجوم" : "Begin your journey among the stars"}
        </p>
      </div>

      {/* Temporary OAuth diagnostics (remove after login bug fix) */}
      {debugLines.length > 0 && (
        <pre className="fixed bottom-2 left-2 z-50 max-w-[440px] whitespace-pre-wrap rounded-lg bg-black/75 p-2 font-mono text-[10px] leading-relaxed text-lime-300">
          {debugLines.join("\n")}
        </pre>
      )}

      {/* Sign-in panel */}
      {panelOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-md">
          <div className="relative w-full max-w-sm rounded-3xl border border-indigo-500/20 bg-[#0a0f25]/95 p-6 shadow-2xl shadow-indigo-950/40">
            <button
              type="button"
              aria-label={isAr ? "إغلاق" : "Close"}
              onClick={() => { setPanelOpen(false); setError(null); }}
              className="absolute end-4 top-4 p-2 text-gray-400 transition-colors hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            <h2 className="mb-5 text-center text-2xl font-black text-white">
              {isAr ? "أهلًا بك في OrbitX" : "Welcome to OrbitX"}
            </h2>

            <button
              type="button"
              onClick={() => { setPanelOpen(false); onLogin(); }}
              className="min-h-[48px] w-full rounded-2xl bg-gradient-to-l from-indigo-500 to-fuchsia-500 font-bold text-white transition-all hover:from-indigo-400 hover:to-fuchsia-400 active:scale-[0.98]"
            >
              {isAr ? "الدخول عبر Google" : "Continue with Google"}
            </button>

            <div className="my-5 flex items-center gap-3 text-xs text-gray-500">
              <span className="h-px flex-1 bg-white/10" />
              {isAr ? "أو بالإيميل" : "or with email"}
              <span className="h-px flex-1 bg-white/10" />
            </div>

            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => { e.preventDefault(); void submitEmail("signin"); }}
            >
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={isAr ? "البريد الإلكتروني" : "Email"}
                className="min-h-[48px] w-full rounded-2xl border border-white/10 bg-white/5 px-4 text-white placeholder:text-gray-500 focus:border-indigo-400 focus:outline-none"
              />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isAr ? "كلمة المرور" : "Password"}
                className="min-h-[48px] w-full rounded-2xl border border-white/10 bg-white/5 px-4 text-white placeholder:text-gray-500 focus:border-indigo-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[48px] w-full rounded-2xl bg-white/10 font-bold text-white transition-all hover:bg-white/15 active:scale-[0.98] disabled:opacity-50"
              >
                {isAr ? "تسجيل الدخول" : "Sign in"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void submitEmail("register")}
                className="min-h-[44px] w-full rounded-2xl font-bold text-indigo-300 transition-colors hover:text-indigo-200 disabled:opacity-50"
              >
                {isAr ? "إنشاء حساب جديد" : "Create new account"}
              </button>
            </form>

            {error && (
              <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-center text-sm text-red-300" role="alert">
                {error}
              </p>
            )}

            {onGuest && (
              <button
                type="button"
                onClick={() => { setPanelOpen(false); onGuest(); }}
                className="mt-5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-white/10 font-bold text-gray-200 transition-all hover:bg-white/5 active:scale-[0.98]"
              >
                <UserRound className="h-5 w-5" />
                {isAr ? "الدخول كضيف" : "Continue as guest"}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
