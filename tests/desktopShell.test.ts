import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const winApi = vi.hoisted(() => ({ getCurrentWindow: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => winApi);

const updater = vi.hoisted(() => ({ check: vi.fn() }));
const dialog = vi.hoisted(() => ({ ask: vi.fn() }));
const processPlugin = vi.hoisted(() => ({ relaunch: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => updater);
vi.mock("@tauri-apps/plugin-dialog", () => dialog);
vi.mock("@tauri-apps/plugin-process", () => processPlugin);

import { checkForUpdatesOnLaunch, registerFullscreenKeys } from "../src/lib/desktopShell";

const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key }));

describe("fullscreen keys", () => {
  beforeAll(() => registerFullscreenKeys());
  beforeEach(() => vi.clearAllMocks());
  it("F11 toggles fullscreen", async () => {
    const setFullscreen = vi.fn().mockResolvedValue(undefined);
    const isFullscreen = vi.fn().mockResolvedValue(false);
    winApi.getCurrentWindow.mockReturnValue({ setFullscreen, isFullscreen });
    press("F11");
    await vi.waitFor(() => expect(setFullscreen).toHaveBeenCalledWith(true));
  });
  it("Escape exits fullscreen only when fullscreen", async () => {
    const setFullscreen = vi.fn().mockResolvedValue(undefined);
    const isFullscreen = vi.fn().mockResolvedValue(true);
    winApi.getCurrentWindow.mockReturnValue({ setFullscreen, isFullscreen });
    press("Escape");
    await vi.waitFor(() => expect(setFullscreen).toHaveBeenCalledWith(false));
    isFullscreen.mockResolvedValue(false);
    setFullscreen.mockClear();
    press("Escape");
    await new Promise((r) => setTimeout(r, 10));
    expect(setFullscreen).not.toHaveBeenCalled();
  });
});

const ARABIC = "يتوفر تحديث جديد لـ OrbitX (الإصدار 9.9.9) — تثبيته الآن؟";

describe("checkForUpdatesOnLaunch", () => {
  beforeEach(() => vi.clearAllMocks());
  it("stays silent when no update exists", async () => {
    updater.check.mockResolvedValue(null);
    await checkForUpdatesOnLaunch();
    expect(dialog.ask).not.toHaveBeenCalled();
  });
  it("prompts with the exact Arabic copy, then installs and relaunches on accept", async () => {
    const update = { version: "9.9.9", downloadAndInstall: vi.fn().mockResolvedValue(undefined) };
    updater.check.mockResolvedValue(update);
    dialog.ask.mockResolvedValue(true);
    processPlugin.relaunch.mockResolvedValue(undefined);
    await checkForUpdatesOnLaunch();
    expect(dialog.ask).toHaveBeenCalledWith(ARABIC, expect.objectContaining({ okLabel: "تحديث الآن", cancelLabel: "لاحقًا" }));
    expect(update.downloadAndInstall).toHaveBeenCalled();
    expect(processPlugin.relaunch).toHaveBeenCalled();
  });
  it("does nothing when the user declines", async () => {
    const downloadAndInstall = vi.fn();
    updater.check.mockResolvedValue({ version: "9.9.9", downloadAndInstall });
    dialog.ask.mockResolvedValue(false);
    await checkForUpdatesOnLaunch();
    expect(downloadAndInstall).not.toHaveBeenCalled();
  });
  it("never throws when the check fails (offline)", async () => {
    updater.check.mockRejectedValue(new Error("offline"));
    await expect(checkForUpdatesOnLaunch()).resolves.toBeUndefined();
  });
});
