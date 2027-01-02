import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const winApi = vi.hoisted(() => ({ getCurrentWindow: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => winApi);

import { registerFullscreenKeys } from "../src/lib/desktopShell";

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
