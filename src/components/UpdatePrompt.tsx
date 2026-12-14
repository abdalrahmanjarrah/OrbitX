import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { RefreshCw, X } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";

// Shows when the server publishes a new build while this tab is still on
// the old one. The button hard-reloads; after reload the new service
// worker controls the page from navigation, no update is pending, and
// this stays hidden.
//
// Detection: our service worker skipWaits + claims clients, so a new
// build announces itself by (a) an installing worker and (b) a
// controllerchange. The first claim ever (fresh install) must NOT show
// the prompt, so we remember whether this tab was ever controlled:
// the first controllerchange only sets that flag, later ones show.
export default function UpdatePrompt() {
  const { isAr } = useLanguage();
  const [show, setShow] = useState(false);
  const dismissedRef = useRef(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    let registration: ServiceWorkerRegistration | null = null;
    let cancelled = false;
    let hadController = !!navigator.serviceWorker.controller;

    const maybeShow = () => {
      if (!cancelled && !dismissedRef.current) setShow(true);
    };

    const onControllerChange = () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      // A new worker just took control: reload once automatically instead of
      // waiting for a tap on the prompt. Users who ignore the prompt stay on
      // the old build (with its old precached assets) and can wedge on a
      // loading screen. The session flag keeps this to one reload per tab
      // session; after that, fall back to showing the prompt.
      try {
        if (sessionStorage.getItem("orbitx-sw-auto-reloaded")) {
          maybeShow();
          return;
        }
        sessionStorage.setItem("orbitx-sw-auto-reloaded", "1");
      } catch {
        maybeShow();
        return;
      }
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    const watchInstalling = (worker: ServiceWorker | null) => {
      if (!worker) return;
      const check = () => {
        if (
          hadController &&
          (worker.state === "installed" ||
            worker.state === "activating" ||
            worker.state === "activated")
        ) {
          maybeShow();
        }
      };
      check();
      worker.addEventListener("statechange", check);
    };

    const checkForUpdate = () => {
      registration?.update().catch(() => {});
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") checkForUpdate();
    };

    navigator.serviceWorker.ready
      .then((r) => {
        if (cancelled) return;
        registration = r;
        if (navigator.serviceWorker.controller) hadController = true;
        if (registration.waiting && hadController) maybeShow();
        if (registration.installing) watchInstalling(registration.installing);
        registration.addEventListener("updatefound", () =>
          watchInstalling(registration?.installing ?? null),
        );
        checkForUpdate();
      })
      .catch(() => {});

    const timer = window.setInterval(checkForUpdate, 5 * 60 * 1000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  const hardReload = async () => {
    try {
      const registration = await navigator.serviceWorker.ready;
      registration.waiting?.postMessage({ type: "SKIP_WAITING" });
    } catch {
      // Reload anyway — the new worker has usually claimed us already.
    }
    window.location.reload();
  };

  const dismiss = () => {
    dismissedRef.current = true;
    setShow(false);
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 16 }}
          className="fixed bottom-4 start-4 z-[90] w-[calc(100vw-2rem)] max-w-xs rounded-2xl border border-white/10 bg-[#0d0f1e]/95 p-4 shadow-2xl backdrop-blur-md"
          role="alert"
        >
          <button
            type="button"
            onClick={dismiss}
            aria-label={isAr ? "إغلاق" : "Dismiss"}
            className="absolute top-2 end-2 p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X size={14} />
          </button>
          <p className="font-black text-white text-sm pe-6">
            {isAr ? "تحديث جديد متوفر للموقع" : "A new site update is ready"}
          </p>
          <p className="text-xs text-gray-400 leading-relaxed mt-1">
            {isAr
              ? "حمّل أحدث نسخة بتحديث كامل للصفحة."
              : "Get the latest version with a full page refresh."}
          </p>
          <button
            type="button"
            onClick={hardReload}
            className="mt-3 w-full flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-black bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-[#101223] transition-all"
          >
            <RefreshCw size={14} />
            {isAr ? "حدّث الآن" : "Update now"}
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
