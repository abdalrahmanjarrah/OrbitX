import { beforeEach, describe, expect, it, vi } from "vitest";

const oauth = vi.hoisted(() => ({ start: vi.fn(), onUrl: vi.fn(), cancel: vi.fn() }));
const opener = vi.hoisted(() => ({ openUrl: vi.fn() }));
vi.mock("@fabianlars/tauri-plugin-oauth", () => oauth);
vi.mock("@tauri-apps/plugin-opener", () => opener);

import { readFileSync } from "fs";
import { isTauri, runDesktopOAuthFlow } from "../src/lib/desktopAuth";
import { isPushSupported } from "../src/lib/pushManager";
import { authClient, signInWithPopup } from "../src/supabaseAuth";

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

describe("desktop signInWithPopup ordering", () => {
  it("drops the guest session BEFORE starting OAuth so signOut cannot erase the PKCE verifier", async () => {
    (window as any).__TAURI_INTERNALS__ = {};
    const order: string[] = [];
    vi.spyOn(authClient, "getSession").mockImplementation(async () => {
      order.push("getSession");
      return { data: { session: { user: { is_anonymous: true } } } } as any;
    });
    const signOutSpy = vi.spyOn(authClient, "signOut").mockImplementation(async () => {
      order.push("signOut");
      return { error: null } as any;
    });
    const oauthSpy = vi.spyOn(authClient, "signInWithOAuth").mockImplementation(async () => {
      order.push("signInWithOAuth");
      return { data: { url: "https://supabase.auth/authorize" }, error: null } as any;
    });
    vi.spyOn(authClient, "exchangeCodeForSession").mockResolvedValue({ data: {}, error: null } as any);

    oauth.start.mockResolvedValue(17890);
    let cb: ((url: string) => void) | undefined;
    oauth.onUrl.mockImplementation((fn: any) => { cb = fn; return Promise.resolve(() => {}); });
    oauth.cancel.mockResolvedValue(undefined);
    opener.openUrl.mockResolvedValue(undefined);

    const flow = signInWithPopup(null, null);
    await vi.waitFor(() => expect(cb).toBeDefined());
    cb!("http://127.0.0.1:17890/callback?code=THECODE");
    await flow;

    expect(order.indexOf("signOut")).toBeGreaterThan(-1);
    expect(order.indexOf("signOut")).toBeLessThan(order.indexOf("signInWithOAuth"));
    expect(signOutSpy).toHaveBeenCalled();
    expect(oauthSpy).toHaveBeenCalled();
    delete (window as any).__TAURI_INTERNALS__;
  });
});

describe("tauri capabilities", () => {
  it("allows the oauth commands the desktop login flow invokes", () => {
    const cap = JSON.parse(readFileSync("src-tauri/capabilities/default.json", "utf8"));
    expect(cap.permissions).toContain("oauth:allow-start");
    expect(cap.permissions).toContain("oauth:allow-cancel");
    expect(cap.permissions).toContain("process:allow-restart");
    // allow-open-url alone has an empty URL scope and rejects every URL;
    // opener:default bundles allow-default-urls (https://*).
    expect(cap.permissions).toContain("opener:default");
  });
});

describe("auth client flow type", () => {
  it("uses PKCE so OAuth returns ?code= (not implicit fragment tokens)", () => {
    expect((authClient as any).flowType).toBe("pkce");
  });
});

describe("desktop push guard", () => {
  it("disables web push inside Tauri (spec D3b)", () => {
    (window as any).__TAURI_INTERNALS__ = {};
    expect(isPushSupported()).toBe(false);
    delete (window as any).__TAURI_INTERNALS__;
  });
});
