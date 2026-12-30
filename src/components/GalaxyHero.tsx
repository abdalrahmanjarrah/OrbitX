import React, { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";
import { cn } from "../lib/utils";
import { detectGraphicsTier } from "../lib/graphicsTier";

/**
 * GalaxyHero — wraps the procedural WebGL Milky Way as an interactive hero.
 *
 * Load-reduction strategy (the scene itself is unchanged):
 *  - The heavy iframe (and its image assets) only mounts once the section
 *    approaches the viewport; a loading indicator shows until it is ready
 *    (owner preference over a poster image — assets are light enough now).
 *  - A capability probe runs first: with no WebGL (or software-only WebGL,
 *    the usual reason the galaxy never appears on Chrome profiles with
 *    hardware acceleration off) we offer a manual "launch" instead of
 *    silently downloading everything.
 *  - Weaker devices get ?lite=1 (1x pixels, no bloom) inside the scene.
 *  - When the hero scrolls out of view we postMessage the iframe to pause
 *    its render loop, freeing the GPU for the rest of the page.
 */

type GraphicsTier = "full" | "lite" | "blocked";

export default function GalaxyHero({
  className = "",
  height = "80vh",
}: {
  className?: string;
  height?: string;
}) {
  const sectionRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [intersected, setIntersected] = useState(false);
  const [tier, setTier] = useState<GraphicsTier | null>(null);
  const [forced, setForced] = useState(false);
  const [iframeReady, setIframeReady] = useState(false);
  const { BASE_URL } = import.meta.env;
  const { isAr } = useLanguage();

  useEffect(() => {
    setTier(detectGraphicsTier());
  }, []);

  // Load the galaxy only when this section enters the viewport.
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || intersected) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setIntersected(true);
          observer.disconnect();
        }
      },
      { rootMargin: "600px 0px", threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [intersected]);

  const blocked = tier === "blocked" && !forced;
  // Lite tier (mobile / weak device / save-data): never auto-download the
  // heavy scene — the visitor launches it explicitly, reusing the same
  // manual pattern as the blocked tier. Full tier auto-loads as before.
  const shouldLoad = intersected && tier !== null && !blocked && (tier === "full" || forced);
  const lite = tier === "lite" || (forced && tier === "blocked");

  // Pause/resume bridge: stop the render loop while the hero is off-screen.
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || !shouldLoad) return;
    const post = (type: "orbitx-galaxy-pause" | "orbitx-galaxy-resume") => {
      try {
        iframeRef.current?.contentWindow?.postMessage({ type }, window.location.origin);
      } catch {
        // cross-origin or torn down — nothing to pause
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        post(entries[0].isIntersecting ? "orbitx-galaxy-resume" : "orbitx-galaxy-pause");
      },
      { threshold: 0.02, rootMargin: "0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldLoad]);

  // The interactive WebGL galaxy (same-origin iframe) consumes wheel events for
  // its internal zoom, so the page never scrolls while the cursor is over the
  // hero. We bridge wheel events from inside the iframe back out to the parent
  // page so normal scrolling always works. Drag-to-orbit still works as before.
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!shouldLoad || !iframe) return;

    let cleanupWheel: (() => void) | null = null;
    const onLoad = () => {
      const win = iframe.contentWindow;
      if (!win) return;
      // A failed/blocked frame load exposes a cross-origin error page;
      // touching its document throws, so bail out instead of crashing.
      let target: Element | null = null;
      try {
        target = win.document.body || win.document.documentElement;
      } catch {
        return;
      }
      if (!target) return;
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        window.scrollBy({ top: e.deltaY || e.deltaMode, behavior: "auto" });
      };
      target.addEventListener("wheel", onWheel, { passive: false });
      cleanupWheel = () => target.removeEventListener("wheel", onWheel);
    };
    iframe.addEventListener("load", onLoad);
    return () => {
      iframe.removeEventListener("load", onLoad);
      if (cleanupWheel) cleanupWheel();
    };
  }, [shouldLoad]);

  const showLoading = shouldLoad && !iframeReady;

  return (
    <div
      ref={sectionRef}
      className={`relative w-full overflow-hidden select-none bg-[#03040a] ${className}`}
      style={{ height }}
    >
      {shouldLoad && (
        <iframe
          ref={iframeRef}
          src={`${BASE_URL}galaxy/index.html${lite ? "?lite=1" : ""}`}
          title={isAr ? "مجرة OrbitX التفاعلية" : "OrbitX Interactive Galaxy"}
          className={cn(
            "absolute inset-0 w-full h-full border-0 transition-opacity duration-1000",
            iframeReady ? "opacity-100" : "opacity-0"
          )}
          loading="eager"
          allow="fullscreen"
          onLoad={() => setIframeReady(true)}
        />
      )}
      {!shouldLoad && tier !== null && intersected && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/45 px-6 text-center">
          <p className="text-sm text-gray-200 max-w-md leading-relaxed">
            {tier === "blocked"
              ? isAr
                ? "المجرة ثلاثية الأبعاد تحتاج تسريع رسوميات — يمكنك تشغيلها يدويًا إن رغبت."
                : "The 3D galaxy needs graphics acceleration — you can launch it manually if you wish."
              : isAr
                ? "المجرة ثقيلة على الجوال — شغّلها يدويًا لتوفير البيانات، أو تابع بدونها."
                : "The galaxy is heavy on mobile — launch it manually to save data, or continue without it."}
          </p>
          <button
            type="button"
            onClick={() => setForced(true)}
            className="px-5 py-2.5 rounded-xl font-bold text-sm bg-gradient-to-l from-indigo-500 to-fuchsia-500 hover:from-indigo-400 hover:to-fuchsia-400 text-white transition-all inline-flex items-center gap-2 min-h-[44px] cursor-pointer"
          >
            <Play size={16} />
            {isAr ? "تشغيل المجرة" : "Launch the galaxy"}
          </button>
        </div>
      )}
      {showLoading && (
        <div className="absolute inset-0 flex items-center justify-center" role="status" aria-live="polite">
          <div className="text-center">
            <div aria-hidden="true" className="w-10 h-10 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <span className="text-xs text-gray-400 font-mono tracking-widest uppercase">
              {isAr ? "جارٍ تجهيز المجرة…" : "Initializing galaxy…"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
