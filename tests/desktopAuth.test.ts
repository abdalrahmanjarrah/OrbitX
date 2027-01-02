import { beforeEach, describe, expect, it, vi } from "vitest";

const oauth = vi.hoisted(() => ({ start: vi.fn(), onUrl: vi.fn(), cancel: vi.fn() }));
const opener = vi.hoisted(() => ({ openUrl: vi.fn() }));
vi.mock("@fabianlars/tauri-plugin-oauth", () => oauth);
vi.mock("@tauri-apps/plugin-opener", () => opener);

import { isTauri, runDesktopOAuthFlow } from "../src/lib/desktopAuth";
import { isPushSupported } from "../src/lib/pushManager";

describe("isTauri", () => {
  it("is false in a plain browser and true under Tauri", () => {
    expect(isTauri()).toBe(false);
    (window as any).__TAURI_INTERNALS__ = {};
    expect(isTauri()).toBe(true);
    delete (window as any).__TAURI_INTERNALS__;
  });
});

describe("runDesktopOAuthFlow", () => {
  beforeEach(() => vi.clearAllMocks());
  it("opens the browser, exchanges the loopback code, then stops the server", async () => {
    oauth.start.mockResolvedValue(17890);
    let cb: ((url: string) => void) | undefined;
    oauth.onUrl.mockImplementation((fn: any) => { cb = fn; return Promise.resolve(() => {}); });
    oauth.cancel.mockResolvedValue(undefined);
    opener.openUrl.mockResolvedValue(undefined);
    const exchange = vi.fn().mockResolvedValue(undefined);

    const flow = runDesktopOAuthFlow("https://supabase.auth/authorize?x=1", exchange);
    await vi.waitFor(() => expect(cb).toBeDefined());
    cb!("http://127.0.0.1:17890/callback?code=THECODE");
    await flow;

    expect(opener.openUrl).toHaveBeenCalledWith("https://supabase.auth/authorize?x=1");
    expect(exchange).toHaveBeenCalledWith("THECODE");
    expect(oauth.cancel).toHaveBeenCalledWith(17890);
  });

  it("rejects on provider error and still cancels the server", async () => {
    oauth.start.mockResolvedValue(17890);
    let cb: ((url: string) => void) | undefined;
    oauth.onUrl.mockImplementation((fn: any) => { cb = fn; return Promise.resolve(() => {}); });
    oauth.cancel.mockResolvedValue(undefined);
    opener.openUrl.mockResolvedValue(undefined);

    const flow = runDesktopOAuthFlow("https://x", vi.fn());
    await vi.waitFor(() => expect(cb).toBeDefined());
    cb!("http://127.0.0.1:17890/callback?error=access_denied");
    await expect(flow).rejects.toThrow("access_denied");
    expect(oauth.cancel).toHaveBeenCalledWith(17890);
  });
});

describe("desktop push guard", () => {
  it("disables web push inside Tauri (spec D3b)", () => {
    (window as any).__TAURI_INTERNALS__ = {};
    expect(isPushSupported()).toBe(false);
    delete (window as any).__TAURI_INTERNALS__;
  });
});
