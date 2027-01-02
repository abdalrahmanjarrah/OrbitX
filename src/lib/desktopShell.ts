// Desktop shell entry (Tauri only, dynamic-imported from main.tsx so the
// web bundle never pulls desktop code).

export function registerFullscreenKeys(): void {
  window.addEventListener("keydown", (event) => {
    if (event.key === "F11") {
      event.preventDefault();
      void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
        const win = getCurrentWindow();
        await win.setFullscreen(!(await win.isFullscreen()));
      }).catch(() => {});
    } else if (event.key === "Escape") {
      void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
        const win = getCurrentWindow();
        if (await win.isFullscreen()) await win.setFullscreen(false);
      }).catch(() => {});
    }
  });
}

const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export async function checkForUpdatesOnLaunch(): Promise<void> {
  try {
    const [{ check }, { ask }, { relaunch }] = await Promise.all([
      import("@tauri-apps/plugin-updater"),
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-process"),
    ]);

    const checkOnce = async () => {
      const update = await check();
      if (!update) return;
      const accepted = await ask(
        `يتوفر تحديث جديد لـ OrbitX (الإصدار ${update.version}) — تثبيته الآن؟`,
        { title: "تحديث OrbitX", okLabel: "تحديث الآن", cancelLabel: "لاحقًا" },
      );
      if (!accepted) return;
      await update.downloadAndInstall();
      await relaunch();
    };

    await checkOnce().catch(() => {});
    setInterval(() => void checkOnce().catch(() => {}), UPDATE_CHECK_INTERVAL_MS);
  } catch {
    // A failed update check (offline, no endpoint yet) must never break launch.
  }
}

export async function initDesktopShell(): Promise<void> {
  registerFullscreenKeys();
  await checkForUpdatesOnLaunch();
}
