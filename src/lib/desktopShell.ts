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

export async function initDesktopShell(): Promise<void> {
  registerFullscreenKeys();
}
