import React, { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";
import { cn } from "../lib/utils";

/**
 * GalaxyHero — wraps the procedural WebGL Milky Way as an interactive hero.
 *
 * Load-reduction strategy (the scene itself is unchanged):
 *  - A lightweight poster shows instantly; the heavy iframe (and its image
 *    assets) only mounts once the section approaches the viewport.
 *  - A capability probe runs first: with no WebGL (or software-only WebGL,
 *    the usual reason the galaxy never appears on Chrome profiles with
 *    hardware acceleration off) we keep the poster and offer a manual
 *    "launch" instead of silently downloading everything.
 *  - Weaker devices get ?lite=1 (1x pixels, no bloom) inside the scene.
 *  - When the hero scrolls out of view we postMessage the iframe to pause
 *    its render loop, freeing the GPU for the rest of the page.
 */

type GraphicsTier = "full" | "lite" | "blocked";

function detectGraphicsTier(): GraphicsTier {
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") ||
      canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return "blocked";
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL))
      : "";
    if (/swiftshader|llvmpipe|software/i.test(renderer)) return "blocked";
    const nav = navigator as Navigator & { deviceMemory?: number };
    const weakCore = (navigator.hardwareConcurrency || 8) <= 4;
    const lowMemory =
      typeof nav.deviceMemory === "number" && nav.deviceMemory <= 4;
    const mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    return weakCore || lowMemory || mobile ? "lite" : "full";
  } catch {
    return "blocked";
  }
}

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
  const shouldLoad = intersected && tier !== null && !blocked;
  const lite = tier === "lite" || (forced && tier === "blocked");

  // Pause/resume bridge: stop the render loop while the hero is off-screen.
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || !shouldLoad) return;
    const post = (type: "orbitx-galaxy-pause" | "orbitx-galaxy-resume") => {
      try {
        iframeRef.current?.contentWindow?.postMessage({ type }, "*");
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
      const target = win.document.body || win.document.documentElement;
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

  return (
    <div
      ref={sectionRef}
      className={`relative w-full overflow-hidden select-none bg-[#03040a] ${className}`}
      style={{ height }}
    >
      <img
        src={`${BASE_URL}galaxy/poster.jpg`}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 w-full h-full object-cover"
      />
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
          allow="autoplay; fullscreen"
          onLoad={() => setIframeReady(true)}
        />
      )}
      {!shouldLoad && tier === "blocked" && intersected && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/45 px-6 text-center">
          <p className="text-sm text-gray-200 max-w-md leading-relaxed">
            {isAr
              ? "المجرة ثلاثية الأبعاد تحتاج تسريع رسوميات — صورة بانتظارك هنا، أو شغّلها يدويًا إن رغبت."
              : "The 3D galaxy needs graphics acceleration — the poster is here for you, or launch it manually if you wish."}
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
      {!shouldLoad && tier !== "blocked" && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2" role="status" aria-live="polite">
          <div className="flex items-center gap-2.5 px-4 py-2 rounded-full bg-black/55 backdrop-blur-md border border-white/10">
            <span aria-hidden="true" className="w-4 h-4 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin" />
            <span className="text-[11px] text-gray-200 font-mono tracking-widest uppercase whitespace-nowrap">
              {isAr ? "جارٍ تجهيز المجرة…" : "Initializing galaxy…"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
