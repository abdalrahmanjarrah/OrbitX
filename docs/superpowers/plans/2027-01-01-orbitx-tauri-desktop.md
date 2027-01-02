# OrbitX Desktop (Tauri v2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship OrbitX as a real desktop app (Linux AppImage first): bundled frontend, cloud API, Google login in-app, Arabic update prompt, fullscreen — fully separate from the browser.

**Architecture:** A Tauri v2 shell (`src-tauri/`) serves a dedicated desktop build of the existing React app (`dist-desktop/`, PWA disabled, API base baked to `https://orbitx.study`). The deployed Cloudflare Worker gains CORS for the Tauri origins so plain `fetch` keeps working. Google login switches from a `window.open` popup to system-browser + loopback (`127.0.0.1:17890`) + PKCE exchange. The updater checks on launch and prompts in Arabic.

**Tech Stack:** Tauri 2.13 (Rust 1.97), @tauri-apps/api 2.13 + plugin-{opener,updater,process,dialog} + @fabianlars/tauri-plugin-oauth 2.1, Vite 6 (`--mode desktop`), Vitest (jsdom), Cloudflare Worker (existing).

**Spec:** `docs/superpowers/specs/2027-01-01-orbitx-tauri-desktop-design.md` — the plan argues from the spec; executors read both.

## Global Constraints

- File lock before editing any file: `node scripts/file-lock.mjs lock <path> --owner <name> --task <desc>`; unlock when done (AGENTS.md §0.6).
- Every task ends green: `npx tsc --noEmit` → `npx vitest run` → `npx vite build` (AGENTS.md §2.5).
- Never push to any remote except `origin = https://github.com/abdalrahmanjarrah/OrbitX.git` branch `main`; push only at Task 8.
- Pinned versions (exact): `@tauri-apps/cli@2.13.1`, `@tauri-apps/api@2.13.0`, `@tauri-apps/plugin-opener@2.7.3`, `@tauri-apps/plugin-updater@2.14.1`, `@tauri-apps/plugin-process@2.4.0`, `@tauri-apps/plugin-dialog@2.9.0`, `@fabianlars/tauri-plugin-oauth@2.1.0`, Rust crate `tauri = 2.13.1`.
- App identity: `productName: "OrbitX"`, `identifier: "study.orbitx.app"`, desktop out dir `dist-desktop/` (web `dist/` is never written by desktop builds).
- Desktop API base: `https://orbitx.study`; loopback redirect: `http://127.0.0.1:17890/callback` (fixed port, no wildcards).
- Update dialog copy (exact, Arabic): `يتوفر تحديث جديد لـ OrbitX (الإصدار {version}) — تثبيته الآن؟` with ok label `تحديث الآن`, cancel label `لاحقًا`.
- Private updater key lives only at `~/.tauri/orbitx-updater.key` — never committed, never inside the repo.
- No remote push in desktop v1 (spec D3b): `isPushSupported()` must return `false` inside Tauri.

## Review Focus

Failures the spec implies but no happy-path test catches — each pinned to its owning task:

1. **Windows origin differs** (`http://tauri.localhost` vs Linux `tauri://localhost`) — missing one string = every API call fails only on Windows. → Task 2 test asserts both origin strings.
2. **Desktop build clobbers web deploy** (wrangler serves `./dist`; a desktop build overwriting it strips the PWA and bakes desktop env into the website). → Task 3 verifies web `dist/` is untouched and still has its service worker after a desktop build.
3. **Google login fails at smoke time** because the Supabase dashboard lacks `http://127.0.0.1:17890/callback` (owner manual step, not code). → Task 5 makes it a checklist item before the smoke step.
4. **Push promise hangs forever in desktop**: `navigator.serviceWorker.ready` never resolves without a service worker. → Task 5 test asserts `isPushSupported() === false` under `__TAURI_INTERNALS__`.
5. **Updater silently dead**: wrong pubkey, signature mismatch, or http transport refused. → Task 7 unit tests pin accept/cancel paths and the exact Arabic copy; the live mock-manifest smoke proves signature + transport end-to-end.

## File Structure

| File | Responsibility |
|---|---|
| Create: `src/lib/apiBase.ts` | `apiBase()` / `apiUrl(path)` — single place that knows the API origin |
| Modify: `src/lib/pushManager.ts`, `src/lib/errorQueue.ts`, `src/lib/useSessionPresence.ts`, `src/lib/sessionEngine.ts` | Route their `/api` and `/` probes through `apiUrl()` |
| Create: `tests/apiBase.test.ts`, `tests/worker-cors.test.ts`, `tests/desktopAuth.test.ts`, `tests/desktopShell.test.ts` | Test files, one per behavior group |
| Modify: `worker/api.ts` | CORS middleware for allowed origins + OPTIONS |
| Create: `.env.desktop`; Modify: `vite.config.ts`, `package.json`, `.gitignore` | Desktop build mode (baked API base, PWA off, `dist-desktop/`) |
| Create: `src-tauri/**` (via `tauri init` + edits), `src-tauri/capabilities/default.json`, generated `src-tauri/icons/**` | Shell: window, CSP, plugins, bundle, updater config |
| Create: `src/lib/desktopAuth.ts`; Modify: `src/supabaseAuth.ts` | `isTauri()`, system-browser OAuth + loopback exchange |
| Create: `src/lib/desktopShell.ts`; Modify: `src/main.tsx` | Desktop-only entry: fullscreen keys + update checks |
| Modify: `docs/superpowers/specs/…` nothing; Create: append to `ماذا-حدث.md` at Task 8 | Plain-language history log (AGENTS.md §3) |

---

### Task 1: `apiUrl()` helper and call-site refactor

**Files:**
- Create: `src/lib/apiBase.ts`
- Test: `tests/apiBase.test.ts`
- Modify: `src/lib/pushManager.ts:26` (inside `post()`), `src/lib/errorQueue.ts:308,347`, `src/lib/useSessionPresence.ts:134,145`, `src/lib/sessionEngine.ts:127`

**Interfaces:**
- Produces: `apiBase(): string` (returns `""` when `VITE_API_BASE` unset, trailing slashes stripped) and `apiUrl(path: string): string` (prefixes base, guarantees exactly one `/` join). Later tasks consume `apiUrl` only; Task 5+ also import `isTauri` from `desktopAuth` (Task 5).

- [ ] **Step 1: Write the failing test**

```typescript
// tests/apiBase.test.ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiBase, apiUrl } from "../src/lib/apiBase";

describe("apiUrl", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("stays relative when no base is set (web behavior unchanged)", () => {
    expect(apiBase()).toBe("");
    expect(apiUrl("/api/x")).toBe("/api/x");
    expect(apiUrl("/")).toBe("/");
  });
  it("prefixes the desktop API base and normalizes slashes", () => {
    vi.stubEnv("VITE_API_BASE", "https://orbitx.study/");
    expect(apiUrl("/api/x")).toBe("https://orbitx.study/api/x");
    expect(apiUrl("/")).toBe("https://orbitx.study/");
    expect(apiUrl("api/x")).toBe("https://orbitx.study/api/x");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/apiBase.test.ts`
Expected: FAIL — module `../src/lib/apiBase` not found.

- [ ] **Step 3: Implement `apiBase()` and `apiUrl(path)` in `src/lib/apiBase.ts`**

Read `import.meta.env.VITE_API_BASE` inside `apiBase()` (per call, so `vi.stubEnv` works); `apiUrl` joins with exactly one slash. No other exports.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/apiBase.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Refactor the four call sites to use `apiUrl()`**

- `pushManager.ts` `post()`: `fetch(path, …)` → `fetch(apiUrl(path), …)` (callers already pass `/api/...`).
- `errorQueue.ts` both spots: `` fetch(`${location.origin}/api/errors/ingest`, …) `` → `fetch(apiUrl("/api/errors/ingest"), …)`; same for the `sendBeacon` call.
- `useSessionPresence.ts`: `fetch("/api/leave-room", …)` and `navigator.sendBeacon("/api/leave-room", blob)` → wrap with `apiUrl(...)`.
- `sessionEngine.ts`: both `fetch("/", …)` probes → `fetch(apiUrl("/"), …)` (keep the `.catch` fallback pattern, also wrapped).

- [ ] **Step 6: Full green check**

Run: `npx tsc --noEmit && npx vitest run && npx vite build`
Expected: all pass, zero errors.

- [ ] **Step 7: Commit**

```bash
git add src/lib/apiBase.ts tests/apiBase.test.ts src/lib/pushManager.ts src/lib/errorQueue.ts src/lib/useSessionPresence.ts src/lib/sessionEngine.ts
git commit -m "feat(desktop): route API calls through apiUrl() with pluggable base"
```

---

### Task 2: CORS on the deployed Worker (+ deploy)

**Files:**
- Modify: `worker/api.ts` (top-level helpers + `fetch` handler, lines ~246-336)
- Test: `tests/worker-cors.test.ts`

**Interfaces:**
- Produces: Worker answers `OPTIONS /api/*` with 204 for allowed origins and adds `Access-Control-Allow-Origin` (+`Vary: Origin`) to API responses for them. Allowed origins, exact set: `https://orbitx.study`, `https://www.orbitx.study`, `tauri://localhost`, `http://tauri.localhost`.

- [ ] **Step 1: Write the failing tests**

```typescript
// tests/worker-cors.test.ts
import { describe, expect, it } from "vitest";
import worker from "../worker/api";
import type { WorkerEnv } from "../worker/lib/supabase";

const env = {} as WorkerEnv;
const ORIGINS = ["https://orbitx.study", "tauri://localhost", "http://tauri.localhost"];

describe("API CORS", () => {
  it.each(ORIGINS)("preflight OPTIONS answers 204 for %s", async (origin) => {
    const res = await worker.fetch(
      new Request("https://orbitx.study/api/errors/ingest", {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "POST" },
      }),
      env,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Content-Type");
  });

  it("refuses preflight for an unknown origin", async () => {
    const res = await worker.fetch(
      new Request("https://orbitx.study/api/x", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }),
      env,
    );
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("adds ACAO to real API responses only for allowed origins", async () => {
    const post = (origin: string | null) =>
      worker.fetch(
        new Request("https://orbitx.study/api/errors/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
          body: JSON.stringify({ errors: [{ id: "e1", message: "boom" }] }),
        }),
        env,
      );
    const allowed = await post("tauri://localhost");
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("tauri://localhost");
    const denied = await post("https://evil.example");
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const web = await post("https://orbitx.study");
    expect(web.headers.get("Access-Control-Allow-Origin")).toBe("https://orbitx.study");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/worker-cors.test.ts`
Expected: FAIL — `204` expected, received `404`.

- [ ] **Step 3: Implement CORS in `worker/api.ts`**

Add `const CORS_ALLOWED_ORIGINS = new Set([...four origins...])` and `function corsHeaders(origin: string | null): Record<string, string> | null` returning `{ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Max-Age": "86400", "Vary": "Origin" }` when allowed, else `null`. In the `fetch` handler's `/api/` branch: `OPTIONS` → `new Response(null, { status: 204, headers })` (or fall through to 404 when not allowed); for handled responses, copy into a new `Headers` and set the CORS entries before returning. Never touch the asset branch.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/worker-cors.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Full green check**

Run: `npx tsc --noEmit && npx vitest run && npx vite build`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add worker/api.ts tests/worker-cors.test.ts
git commit -m "feat(api): CORS preflight + allow-origin for desktop clients"
```

- [ ] **Step 7: Deploy and verify live**

Run: `npx wrangler whoami` → if not authenticated, stop and hand off (`npx wrangler login` opens the owner's browser). Then `npx wrangler deploy`, then verify:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X OPTIONS -H "Origin: tauri://localhost" -H "Access-Control-Request-Method: POST" https://orbitx.study/api/errors/ingest
curl -s -D - -o /dev/null -X POST -H "Origin: tauri://localhost" -H "Content-Type: application/json" -d '{"errors":[{"id":"x","message":"t"}]}' https://orbitx.study/api/errors/ingest | grep -i access-control
```

Expected: `204`, and `access-control-allow-origin: tauri://localhost`. **Do not proceed to Task 4+ smoke until live verification passes** (ordering constraint from spec §9).

---

### Task 3: Desktop build mode (Vite)

**Files:**
- Create: `.env.desktop`
- Modify: `vite.config.ts` (plugins array), `package.json` (scripts), `.gitignore`
- Test: none new — verification is build output (steps below)

**Interfaces:**
- Produces: `npm run build:desktop:frontend` → writes `dist-desktop/` (PWA off, `VITE_API_BASE=https://orbitx.study` baked). Web `npm run build` unchanged.

- [ ] **Step 1: Create `.env.desktop`**

```
VITE_API_BASE=https://orbitx.study
VITE_DISABLE_PWA=true
```

- [ ] **Step 2: Update `.gitignore`**

Append `dist-desktop/` and `!.env.desktop` (the existing `.env*` rule would otherwise ignore it; the file holds no secrets).

- [ ] **Step 3: Skip PWA when disabled in `vite.config.ts`**

Replace the bare `VitePWA({...})` entry with `...(env.VITE_DISABLE_PWA === "true" ? [] : [VitePWA({...})])` — same options object, no other changes.

- [ ] **Step 4: Add scripts to `package.json`**

```json
"build:desktop:frontend": "node copy-icons.js && vite build --mode desktop --outDir dist-desktop",
"build:desktop": "npm run build:desktop:frontend && tauri build"
```

- [ ] **Step 5: Verify both builds diverge correctly**

Run: `npx vite build && test -f dist/manifest.webmanifest && echo "web: PWA present"` then `npm run build:desktop:frontend && test ! -f dist-desktop/manifest.webmanifest && echo "desktop: PWA absent" && test -f dist/manifest.webmanifest && echo "web dist intact"`
Expected: all three lines printed (`web: PWA present`, `desktop: PWA absent`, `web dist intact`).

- [ ] **Step 6: Full green check + commit**

Run: `npx tsc --noEmit && npx vitest run`
Expected: pass.

```bash
git add .env.desktop .gitignore vite.config.ts package.json
git commit -m "feat(desktop): separate desktop build mode with PWA disabled"
```

---

### Task 4: Tauri scaffold (`src-tauri/`)

**Files:**
- Create: `src-tauri/**` (init + edits), `src-tauri/capabilities/default.json`, `src-tauri/icons/**` (generated)
- Modify: `.gitignore` (add `src-tauri/target/`)

**Interfaces:**
- Produces: `npm run build:desktop` yields `src-tauri/target/release/bundle/appimage/*.AppImage`; window config, CSP, and capabilities exactly as pinned below. `frontendDist: "../dist-desktop"`.

- [ ] **Step 1: Install JS dependencies (exact versions)**

```bash
npm i -D @tauri-apps/cli@2.13.1
npm i @tauri-apps/api@2.13.0 @tauri-apps/plugin-opener@2.7.3 @tauri-apps/plugin-updater@2.14.1 @tauri-apps/plugin-process@2.4.0 @tauri-apps/plugin-dialog@2.9.0 @fabianlars/tauri-plugin-oauth@2.1.0
```

- [ ] **Step 2: Scaffold `src-tauri/` non-interactively**

```bash
npx tauri init --ci --app-name OrbitX --window-title OrbitX --frontend-dist ../dist-desktop --dev-url http://localhost:3100 --before-dev-command "npm run dev" --before-build-command "npm run build:desktop:frontend"
```

(If `--ci`/flags differ on 2.13, run `npx tauri init --help` and map the same six values.)

- [ ] **Step 3: Add Rust plugins**

```bash
cd src-tauri && cargo add tauri@2.13.1 && cargo add tauri-plugin-updater tauri-plugin-process tauri-plugin-dialog tauri-plugin-opener tauri-plugin-oauth
```

Register in `src/lib.rs` `Builder`: `.plugin(tauri_plugin_opener::init())`, `.plugin(tauri_plugin_updater::Builder::new().build())`, `.plugin(tauri_plugin_process::init())`, `.plugin(tauri_plugin_dialog::init())`, `.plugin(tauri_plugin_oauth::init())`.

- [ ] **Step 4: Write `src-tauri/tauri.conf.json`**

```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "OrbitX",
  "version": "0.1.0",
  "identifier": "study.orbitx.app",
  "build": { "frontendDist": "../dist-desktop" },
  "app": {
    "windows": [{ "title": "OrbitX", "width": 1280, "height": 800, "minWidth": 1024, "minHeight": 700, "maximized": true }],
    "security": { "csp": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://api.dicebear.com https://images.unsplash.com https://www.transparenttextures.com https://grainy-gradients.vercel.app https://raw.githubusercontent.com https://unpkg.com https://*.googleusercontent.com; media-src 'self' blob: https://*.mp3quran.net https://archive.org https://assets.mixkit.co; connect-src 'self' https://orbitx.study https://*.supabase.co wss://*.supabase.co; worker-src 'self' blob:; base-uri 'self'; form-action 'self'" }
  },
  "bundle": { "active": true, "targets": ["appimage"], "icon": ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.icns", "icons/icon.ico"] }
}
```

CSP is the site's own `SECURITY_HEADERS` CSP (`worker/api.ts`) plus `'wasm-unsafe-eval'` and `https://orbitx.study` in `connect-src`. Updater plugin config is intentionally absent here — added in Task 7 with the real pubkey.

- [ ] **Step 5: Capabilities `src-tauri/capabilities/default.json`**

```json
{
  "identifier": "default",
  "description": "OrbitX desktop window",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "core:window:allow-set-fullscreen",
    "core:window:allow-is-fullscreen",
    "opener:allow-open-url",
    "updater:default",
    "process:allow-relaunch",
    "dialog:default"
  ]
}
```

If `tauri build` reports an unknown permission id, list the plugin's real ids from its cargo source: `ls ~/.cargo/registry/src/*/tauri-plugin-*/permissions/` and substitute (expected case: `process:allow-restart` instead of `allow-relaunch`).

- [ ] **Step 6: Icons + gitignore**

```bash
npx tauri icon public/pwa-512x512.png
echo "src-tauri/target/" >> .gitignore
```

- [ ] **Step 7: Compile check**

Run: `cd src-tauri && cargo check`
Expected: compiles (first run downloads deps — minutes).

- [ ] **Step 8: Build the AppImage**

Run: `npm run build:desktop`
Expected: `src-tauri/target/release/bundle/appimage/OrbitX_*.AppImage` exists; web checks still green (`npx tsc --noEmit && npx vitest run && npx vite build`).

- [ ] **Step 9: Commit**

```bash
git add -A src-tauri .gitignore package.json package-lock.json
git commit -m "feat(desktop): Tauri shell — window, CSP, capabilities, icons, AppImage bundle"
```

---

### Task 5: Google login desktop path (system browser + loopback)

**Files:**
- Create: `src/lib/desktopAuth.ts`
- Test: `tests/desktopAuth.test.ts`
- Modify: `src/supabaseAuth.ts` (`signInWithPopup`, ~line 263), `src/lib/pushManager.ts` (`isPushSupported`, line ~37)

**Interfaces:**
- Produces: `isTauri(): boolean`; `runDesktopOAuthFlow(authorizeUrl: string, exchange: (code: string) => Promise<unknown>): Promise<void>` (starts loopback on port 17890 via `@fabianlars/tauri-plugin-oauth` `start({ ports: [17890] })` + `onUrl`, opens `authorizeUrl` via `@tauri-apps/plugin-opener` `openUrl`, resolves on `?code=`, rejects on `?error=`, 120 s timeout, always `cancel(port)`); `DESKTOP_REDIRECT_URL = "http://127.0.0.1:17890/callback"`.
- Consumes: Task 1 `apiUrl` (not needed here), existing exported `syncSessionFromStorage` and `authClient` from `supabaseAuth.ts`.

- [ ] **Step 1: Write the failing tests**

```typescript
// tests/desktopAuth.test.ts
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
    await Promise.resolve();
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
    await Promise.resolve();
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/desktopAuth.test.ts`
Expected: FAIL — `src/lib/desktopAuth` not found.

- [ ] **Step 3: Implement `src/lib/desktopAuth.ts`**

`isTauri()` reads `(window as any).__TAURI_INTERNALS__`. `runDesktopOAuthFlow` body: dynamic-import the two plugins; `start({ ports: [17890] })`; register `onUrl`; wrap in a Promise that resolves on `code` query param, rejects on `error` param, `setTimeout` 120 000 ms reject; `await openUrl(authorizeUrl)`; `finally { await cancel(port).catch(() => {}) }`. `export const DESKTOP_REDIRECT_URL = "http://127.0.0.1:17890/callback";`

- [ ] **Step 4: Branch `signInWithPopup` in `src/supabaseAuth.ts`**

At the top of `signInWithPopup`: `if (isTauri()) { … }` — inside: `authClient.signInWithOAuth({ provider: "google", options: { redirectTo: DESKTOP_REDIRECT_URL, skipBrowserRedirect: true } })`; throw on error or missing `data.url`; then drop a throwaway guest session exactly as the popup path does (same race guard): read `authClient.getSession()` and `authClient.signOut({ scope: "local" })` when `session.user.is_anonymous`; then `await runDesktopOAuthFlow(data.url, async (code) => { const { error } = await authClient.exchangeCodeForSession(code); if (error) throw error; });` and adopt the session like the popup path: `const mapped = await syncSessionFromStorage().catch(() => null); if (mapped) window.dispatchEvent(new Event("storage")); return { user: null };`. Existing popup path stays byte-identical below the branch.

- [ ] **Step 5: Guard push in `src/lib/pushManager.ts`**

First line of `isPushSupported()`: `if (isTauri()) return false;` (import `isTauri` from `./desktopAuth`).

- [ ] **Step 6: Run tests to verify all pass**

Run: `npx vitest run tests/desktopAuth.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Full green check + commit**

Run: `npx tsc --noEmit && npx vitest run && npx vite build` → all pass.

```bash
git add src/lib/desktopAuth.ts tests/desktopAuth.test.ts src/supabaseAuth.ts src/lib/pushManager.ts
git commit -m "feat(auth): Google login via system browser + loopback in desktop"
```

- [ ] **Step 8: Owner step (manual, before any live login smoke)**

Ask the owner to open Supabase Dashboard → Authentication → URL Configuration → Redirect URLs, add exactly `http://127.0.0.1:17890/callback`. Do not smoke-test Google login until they confirm.

---

### Task 6: Desktop shell entry — fullscreen (F11/Escape)

**Files:**
- Create: `src/lib/desktopShell.ts`
- Test: `tests/desktopShell.test.ts`
- Modify: `src/main.tsx` (bottom, after `createRoot(...).render(...)`)

**Interfaces:**
- Produces: `initDesktopShell(): void` — registers F11 toggle (dynamic-import `@tauri-apps/api/window`: `getCurrentWindow().setFullscreen(!(await isFullscreen()))`) and Escape → exit fullscreen when active. Task 7 adds `await checkForUpdatesOnLaunch()` inside this same function.

- [ ] **Step 1: Write the failing test**

```typescript
// tests/desktopShell.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const winApi = vi.hoisted(() => ({ getCurrentWindow: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => winApi);

import { registerFullscreenKeys } from "../src/lib/desktopShell";

const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key }));

describe("fullscreen keys", () => {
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/desktopShell.test.ts`
Expected: FAIL — `src/lib/desktopShell` not found.

- [ ] **Step 3: Implement `registerFullscreenKeys()` and `initDesktopShell()` in `src/lib/desktopShell.ts`**

Export `registerFullscreenKeys()` (keydown listener: F11 → `e.preventDefault()` + toggle via `getCurrentWindow()` from dynamic import; Escape → only if `await isFullscreen()` then `setFullscreen(false)`), and `export async function initDesktopShell(): Promise<void>` which calls `registerFullscreenKeys()` (Task 7 appends the update check).

- [ ] **Step 4: Wire it in `src/main.tsx`**

```typescript
import { isTauri } from "./lib/desktopAuth";
if (isTauri()) void import("./lib/desktopShell").then((m) => m.initDesktopShell());
```

Dynamic import keeps the web bundle free of desktop code.

- [ ] **Step 5: Run tests to verify all pass**

Run: `npx vitest run tests/desktopShell.test.ts` → PASS (2 tests).

- [ ] **Step 6: Full green check + commit**

Run: `npx tsc --noEmit && npx vitest run && npx vite build` → pass.

```bash
git add src/lib/desktopShell.ts tests/desktopShell.test.ts src/main.tsx
git commit -m "feat(desktop): F11/Escape fullscreen toggling, desktop-only entry"
```

---

### Task 7: Updater — keygen, config, Arabic prompt

**Files:**
- Modify: `src-tauri/tauri.conf.json` (`plugins.updater`), `src/lib/desktopShell.ts` (append `checkForUpdatesOnLaunch`)
- Test: `tests/desktopShell.test.ts` (extend)
- Create (fixture, committed): none — the mock manifest + signed artifact live outside git in `/tmp/opencode/orbitx-update-mock/`

**Interfaces:**
- Consumes: Task 6 `initDesktopShell`.
- Produces: `checkForUpdatesOnLaunch(): Promise<void>` — `check()` on launch and every 6 h; on update: `ask()` with the exact Arabic copy from Global Constraints; accept → `downloadAndInstall()` → `relaunch()`; all failures swallowed (never break app start).

- [ ] **Step 1: Generate the signing keypair**

Run: `npx tauri signer generate -w ~/.tauri/orbitx-updater.key` (when prompted for a password, press Enter for none). Copy the printed `pubkey`. Confirm the private key is outside the repo: `ls ~/.tauri/orbitx-updater.key`.

- [ ] **Step 2: Add updater config to `src-tauri/tauri.conf.json`**

```json
"plugins": {
  "updater": {
    "endpoints": ["http://127.0.0.1:8899/latest.json"],
    "pubkey": "<PASTE_THE_PRINTED_PUBKEY>",
    "dangerousInsecureTransportProtocol": true
  }
}
```

(If 2.13 names the http flag differently, check `node_modules/@tauri-apps/plugin-updater/README` and the `tauri.conf.json` schema, and use the documented name — the flag exists only to allow the localhost mock; the real https endpoint arrives at release time. The private key stays at `~/.tauri/orbitx-updater.key`, owned by the owner; phase 2 CI uses it as a repo secret.)

- [ ] **Step 3: Write the failing tests (extend `tests/desktopShell.test.ts`)**

```typescript
const updater = vi.hoisted(() => ({ check: vi.fn() }));
const dialog = vi.hoisted(() => ({ ask: vi.fn() }));
const process = vi.hoisted(() => ({ relaunch: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => updater);
vi.mock("@tauri-apps/plugin-dialog", () => dialog);
vi.mock("@tauri-apps/plugin-process", () => process);

import { checkForUpdatesOnLaunch } from "../src/lib/desktopShell";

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
    process.relaunch.mockResolvedValue(undefined);
    await checkForUpdatesOnLaunch();
    expect(dialog.ask).toHaveBeenCalledWith(ARABIC, expect.objectContaining({ okLabel: "تحديث الآن", cancelLabel: "لاحقًا" }));
    expect(update.downloadAndInstall).toHaveBeenCalled();
    expect(process.relaunch).toHaveBeenCalled();
  });
  it("does nothing when the user declines", async () => {
    updater.check.mockResolvedValue({ version: "9.9.9", downloadAndInstall: vi.fn() });
    dialog.ask.mockResolvedValue(false);
    await checkForUpdatesOnLaunch();
    expect(updater.check.mock.results[0].value.downloadAndInstall).not.toHaveBeenCalled();
  });
  it("never throws when the check fails (offline)", async () => {
    updater.check.mockRejectedValue(new Error("offline"));
    await expect(checkForUpdatesOnLaunch()).resolves.toBeUndefined();
  });
});
```

Note: dynamic imports inside `checkForUpdatesOnLaunch` still resolve to these `vi.mock` factories.

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run tests/desktopShell.test.ts`
Expected: FAIL — `checkForUpdatesOnLaunch` not exported.

- [ ] **Step 5: Implement `checkForUpdatesOnLaunch()` in `src/lib/desktopShell.ts`**

Dynamic-import the three plugins; helper `async function checkOnce()` = `const update = await check(); if (!update) return;` → `ask(EXACT_ARABIC, { title: "تحديث OrbitX", okLabel: "تحديث الآن", cancelLabel: "لاحقًا" })` → if accepted `await update.downloadAndInstall(); await relaunch();`; call `checkOnce()` immediately (wrapped in `.catch(() => {})`), then `setInterval(() => void checkOnce().catch(() => {}), 6 * 60 * 60 * 1000)`. Append `await checkForUpdatesOnLaunch()` into `initDesktopShell()`.

- [ ] **Step 6: Run tests to verify all pass**

Run: `npx vitest run tests/desktopShell.test.ts` → PASS (6 tests total with Task 6's).

- [ ] **Step 7: Full green check + commit**

Run: `npx tsc --noEmit && npx vitest run && npx vite build` → pass.

```bash
git add src-tauri/tauri.conf.json src/lib/desktopShell.ts tests/desktopShell.test.ts
git commit -m "feat(desktop): signed updater with Arabic install prompt"
```

- [ ] **Step 8: Live mock-update smoke (with the owner, manual)**

```bash
mkdir -p /tmp/opencode/orbitx-update-mock
cp src-tauri/target/release/bundle/appimage/OrbitX_*.AppImage /tmp/opencode/orbitx-update-mock/OrbitX_9.9.9_amd64.AppImage
npx tauri signer sign -w ~/.tauri/orbitx-updater.key /tmp/opencode/orbitx-update-mock/OrbitX_9.9.9_amd64.AppImage   # → .sig file; paste contents into latest.json
# write /tmp/opencode/orbitx-update-mock/latest.json:
# { "version": "9.9.9", "pub_date": "2027-01-01T00:00:00Z",
#   "platforms": { "linux-x86_64": { "url": "http://127.0.0.1:8899/OrbitX_9.9.9_amd64.AppImage", "signature": "<sig contents>" } } }
cd /tmp/opencode/orbitx-update-mock && python3 -m http.server 8899 &
```

Rebuild (`npm run build:desktop`), run the AppImage, and confirm with the owner: the Arabic dialog appears → `تحديث الآن` downloads and relaunches (or clearly reports the install result), `لاحقًا` dismisses. Kill the http.server afterwards.

---

### Task 8: Final verification, log, handover

**Files:**
- Modify: `ماذا-حدث.md` (append plain-language entry)

- [ ] **Step 1: Run the full gate**

Run: `npx tsc --noEmit && npx vitest run && npm run build && npm run build:desktop`
Expected: all pass; fresh AppImage in `src-tauri/target/release/bundle/appimage/`.

- [ ] **Step 2: Owner smoke checklist (walk through together, in Arabic)**

1. Install/run the AppImage → OrbitX window opens maximized, no browser, no URL bar (spec: separate from browser).
2. Kill the network → reload → bundled UI still renders (offline static).
3. With network: XP/station flow reaches `orbitx.study` (Task 2 live CORS).
4. Google login → system browser opens → after consent the app is logged in (needs Task 5 Step 8 done).
5. F11 enters fullscreen, Escape exits.
6. Mock-update dialog from Task 7 Step 8.

- [ ] **Step 3: Append the history entry to `ماذا-حدث.md`**

Per AGENTS.md §3: what the problem was, what was done, what the owner gets — colloquial Arabic, "يعني ×3" for the CORS/updater concepts.

- [ ] **Step 4: Unlock files and push**

```bash
node scripts/file-lock.mjs unlock docs/superpowers/specs/2027-01-01-orbitx-tauri-desktop-design.md
node scripts/file-lock.mjs unlock docs/superpowers/plans/2027-01-01-orbitx-tauri-desktop.md
git remote -v   # must show origin → OrbitX.git
git add -A && git commit -m "docs(desktop): history log for Tauri desktop release" && git push origin main
```

- [ ] **Step 5: Hand over**

Give the owner: AppImage path, where the updater private key lives, the Supabase redirect-URL reminder, and the phase-2 list (GitHub Releases + CI + Windows `.msi` + remove `dangerousInsecureTransportProtocol`).
