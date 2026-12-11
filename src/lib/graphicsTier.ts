// Graphics capability tier for this device/browser.
//
// "blocked" means WebGL is unavailable or software-only (SwiftShader/llvmpipe):
// the classic case is Chrome with hardware acceleration off, where WebGL
// contexts fail and backdrop-blur compositing is brutally slow. Callers use
// this to fall back gracefully (poster instead of the WebGL galaxy, and the
// app-wide low-power mode that drops backdrop blurs).

export type GraphicsTier = "full" | "lite" | "blocked";

let cachedTier: GraphicsTier | null = null;

export function detectGraphicsTier(): GraphicsTier {
  if (cachedTier) return cachedTier;
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") ||
      canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) {
      cachedTier = "blocked";
      return cachedTier;
    }
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL))
      : "";
    if (/swiftshader|llvmpipe|software/i.test(renderer)) {
      cachedTier = "blocked";
      return cachedTier;
    }
    const nav = navigator as Navigator & { deviceMemory?: number };
    // ≤2 threads only: ordinary 4-thread desktops run the galaxy fine
    // and must not be stuck behind the manual-launch gate.
    const weakCore = (navigator.hardwareConcurrency || 8) <= 2;
    // deviceMemory is a coarse, fluctuating bucket (4 or 8 on the same
    // desktop across loads) — only truly tiny values gate to lite.
    const lowMemory =
      typeof nav.deviceMemory === "number" && nav.deviceMemory <= 2;
    const mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
    cachedTier = weakCore || lowMemory || mobile || saveData ? "lite" : "full";
    return cachedTier;
  } catch {
    cachedTier = "blocked";
    return cachedTier;
  }
}

/** True when rendering is software-only/absent → heavy effects must be shed. */
export function isSoftwareOnlyRendering(): boolean {
  return detectGraphicsTier() === "blocked";
}
