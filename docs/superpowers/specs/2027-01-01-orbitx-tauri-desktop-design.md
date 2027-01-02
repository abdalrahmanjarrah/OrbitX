# OrbitX Desktop (Tauri v2) — Design Doc

**Date:** 2027-01-01
**Status:** awaiting builder check + owner approval
**Author:** brainstorming session with the project owner

---

## 1. Intent & Why

Turn orbitx.study into a **real desktop app** the owner can distribute as an
installer: native icon, instant launch, fullscreen game-like feel, and an
in-app "update available?" prompt.

**Owner's stated top priority (recorded from conversation):** the app must
be **fully separate from the browser — its own window, its own icon, its
own storage; nothing shared with the browser profile** (session/cookies
live inside the app only).

The owner was explicit about what this must **not** be: a Chrome
"install site as app" shortcut (a PWA wrapper that still needs the internet
and feels like a browser tab).

The chosen architecture follows the **Fortnite model**: the game client runs
locally (bundled frontend, fast, native window); accounts, XP, fleets,
leaderboards and chat stay on the existing cloud services (Cloudflare Worker
at orbitx.study + Supabase) — because XP is server-protected by design
(`requestXpGrant` RPC only) and the stations are multiplayer.

## 2. Goals

- G1. Desktop app for **Linux** (phase 1, buildable/testable on the owner's
  machine) and **Windows** (phase 2, via GitHub Actions CI).
- G2. Frontend **bundled inside the app** (`dist/` via Tauri `frontendDist`):
  opens instantly, static UI works offline.
- G3. All live features (XP, stations, chat, leaderboards, push) go to the
  **existing cloud backend unchanged**.
- G4. **Update flow**: on launch the app checks for a new version; if found it
  prompts the user in Arabic ("يتوفر تحديث جديد — تثبيته الآن؟"), downloads on
  accept, then relaunches.
- G5. **Google sign-in works inside the app** (current popup flow does not
  work in a Tauri webview — see D4).
- G6. Game feel: maximized native window, in-app fullscreen toggle, OrbitX
  branding/icons.

## 3. Non-goals / Anti-goals

- **No local database or local backend** (approach 3, explicitly rejected by
  the owner after discussion: duplicate maintenance of two backends, and a
  local XP store would break server-side anti-cheat).
- **Not a remote-URL shell** (approach 1, rejected: needs internet for
  everything and is exactly the "browser tab" feel the owner does not want).
- No macOS target (can be added later; no Apple signing identity exists).
- No offline multiplayer / offline XP.
- No redesign of the existing web UI — same React app, same look.
- No PWA service worker inside the desktop build (web-only feature).

## 4. Constraints

- C1. `OrbitX-source/` is its own git repo → `origin =
  https://github.com/abdalrahmanjarrah/OrbitX.git`, branch `main`.
- C2. File lock before editing any file (`scripts/file-lock.mjs`), unlock
  after.
- C3. Every change must keep `npx tsc --noEmit`, `npx vitest run`,
  `npx vite build` green (AGENTS.md §2.5).
- C4. Existing prod CSP is strict (`script-src 'self'`) and already causes
  WASM errors (three.js MeshoptDecoder — see `errors/latest.json`). Tauri's
  CSP must allow WASM or the 3D scenes break.
- C5. Current Google auth is Supabase PKCE + `window.open` popup with
  `skipBrowserRedirect: true`; `window.open` is unavailable in Tauri's
  webview.
- C6. API calls in the frontend use **relative paths** (`/api/*`,
  `location.origin`), which resolve against the app's own origin and break
  under `tauri://localhost`.
- C7. Owner communicates in casual Arabic; finished phases get a plain-
  language entry in `ماذا-حدث.md`.

## 5. Approaches considered

| # | Approach | Verdict |
|---|----------|---------|
| 1 | Tauri shell that loads `https://orbitx.study` remotely | **Rejected** — needs internet for everything, feels like a browser tab (the thing the owner explicitly does not want), no offline static UI. |
| 2 | **Tauri bundles the built frontend; API calls go to the cloud** | **Picked (owner-confirmed).** Instant launch, native feel, offline static UI, updateable — while XP/multiplayer stay server-protected. This is the Fortnite client/server split. |
| 3 | Fully local (embed backend + local DB) | **Rejected** — two backends to maintain; Supabase is a cloud service so "local" would mean rewriting the whole data layer; a local XP store lets players edit their own XP, killing the anti-cheat. |

Owner additionally required: an in-app update prompt (covered by D5) and a
result that does **not** feel like Chrome's "install site as app".

## 6. Decisions (the how)

### D1 — Repo layout & build modes
- New folder `src-tauri/` inside `OrbitX-source/` (standard Tauri v2
  layout). `frontendDist: "../dist"`.
- Desktop builds use `vite build --mode desktop` with a new `.env.desktop`
  containing `VITE_API_BASE=https://orbitx.study` and `VITE_DISABLE_PWA=true`.
- New npm script `build:desktop`: `vite build --mode desktop && tauri build`.
- The web deploy path (`npm run build`) stays byte-for-byte the current
  behavior (mode `production`, relative API, PWA on).

### D2 — API base URL
- New tiny helper `src/lib/apiBase.ts`: exports `API_BASE`
  (`import.meta.env.VITE_API_BASE || ""`) and `apiUrl(path)` that prefixes
  it. Web builds: `""` → identical relative behavior to today.
- Grep-confirmed touch points to route through it:
  - `src/lib/pushManager.ts` (3 × `post("/api/...")`)
  - `src/lib/errorQueue.ts` (`location.origin + "/api/errors/ingest"` ×2)
  - `src/lib/useSessionPresence.ts` (`fetch("/api/leave-room")` + beacon)
  - `src/lib/sessionEngine.ts` connectivity probe `fetch("/", HEAD)` → must
    probe `API_BASE || origin` so offline detection still works in desktop.
- Unit test for `apiUrl()` (vitest) — covers both modes.
- **CORS (verified 2027-01-01 with curl):** the deployed Worker
  (`worker/api.ts`, in this repo) sends no CORS headers; OPTIONS preflights
  return 404. Same-origin on the web hid this; the desktop origin needs it.
  Fix = small additive middleware in `worker/api.ts` (answer OPTIONS +
  `Access-Control-Allow-Origin` for the desktop origins) + one
  `wrangler deploy`. Rejected alternative: routing every call through
  Tauri's HTTP plugin (no backend change, but rewrites every fetch in the
  frontend). **Backend deploy needs owner approval — see §9.**

### D3 — PWA off in desktop mode
- `VitePWA(...)` in `vite.config.ts` is skipped when
  `VITE_DISABLE_PWA=true`. Service workers + web-app manifest have no job
  inside the Tauri webview and risk stale-cache weirdness.

### D3b — Push notifications on desktop (my call)
Web push needs the service worker (removed in desktop by D3), and true
"push while the app is closed" needs extra infra no desktop app gets for
free. Call: **desktop v1 = no remote push**, in-app banners while the app
is open only; the web keeps full push. Documented as a known v1 limitation,
revisited after v1.

### D4 — Google sign-in in the app
- Web path: unchanged (current popup flow).
- Desktop path (detected via a single `isTauri()` check):
  1. `signInWithOAuth({ provider: "google", skipBrowserRedirect: true })`
     still runs **inside the app** → PKCE `code_verifier` lands in the app's
     localStorage (same client that must exchange it).
  2. Open the returned `data.url` in the **system browser**
     (`tauri-plugin-opener`).
  3. Loopback redirect `http://127.0.0.1:<port>/callback` handled by
     `tauri-plugin-oauth` listener → receives `?code=`.
  4. `authClient.exchangeCodeForSession(code)` in the app → session stored.
- Supabase dashboard: owner adds the **fixed** redirect URL
  `http://127.0.0.1:17890/callback` to Auth → Redirect URLs (one line,
  before Google-login testing; fixed port = no wildcard guessing — my
  call).
- Email/password and anonymous (guest) login: unchanged, they never needed a
  popup.

### D5 — Updater
- Plugins: `tauri-plugin-updater` + `tauri-plugin-process` (relaunch) +
  `tauri-plugin-dialog` (Arabic prompt).
- Signing: minisign keypair via `tauri signer generate`; public key pinned
  in `tauri.conf.json`; private key only in CI secrets / local env (never
  committed).
- Update manifest JSON per release, hosted on **GitHub Releases** of
  `abdalrahmanjarrah/OrbitX` (no new infrastructure), produced by CI when a
  release is tagged.
- Behavior: check on launch + every 6 h; when an update exists show dialog
  "يتوفر تحديث جديد لـ OrbitX — تثبيته الآن؟" [تحديث الآن / لاحقًا] →
  download → relaunch.
- Shortcut (documented): testing the flow before the first real release uses
  a locally served mock manifest; the real endpoint + key generation go
  live with the first public release (scope pending — see §9).

### D6 — Window & branding
- Default window: maximized, resizable, min 1024×700, native decorations
  kept (no custom titlebar — accessibility + simplicity).
- Fullscreen toggle from inside the app (button + F11) via the window API.
- App icons generated with `tauri icon` from the existing
  `public/pwa-512x512.png`.

### D7 — CSP for the Tauri window
- `csp` in `tauri.conf.json`, at minimum:
  - `script-src 'self' 'wasm-unsafe-eval'` (three.js WASM — C4)
  - `connect-src 'self' https://orbitx.study https://*.supabase.co
    wss://*.supabase.co https://github.com` (+ any origins `index.html`
    loads, enumerated during implementation)
  - `img-src`/`media-src`: `self data: blob: https://orbitx.study`
- Exact string is pinned during implementation after listing every origin
  the app contacts (grep + runtime network log).

### D8 — Packaging & CI
- Phase 1 (now): **Linux AppImage only** (my call: one artifact, runs on
  any distro, and it is the artifact the Tauri updater can actually update —
  a `.deb` install would get a "update available" prompt that cannot apply).
  `.deb` deferred.
- Phase 2: GitHub Actions workflow (tauri-action) builds Windows `.msi` +
  Linux on tag, attaches artifacts, writes the update manifest, and stores
  the signing key as a repo secret.

## 7. What's left to the builder

Everything concrete: exact `tauri.conf.json` contents, plugin versions and
Rust crate setup, the `isTauri()` + auth-branch implementation, the
`apiBase` refactor across the four files, CI workflow YAML, icon generation,
and the smoke-test checklist. This is what the implementation plan (next
step after approval) will sequence.

## 8. Verification plan

- Always green: `npx tsc --noEmit` → `npx vitest run` → `npx vite build`.
- New: vitest unit test for `apiUrl()` in both modes.
- Desktop smoke: `npm run build:desktop` produces an AppImage; app opens
  without network showing the bundled UI; with network, XP/station flows
  reach orbitx.study; Google login completes via system browser; mock update
  manifest triggers the Arabic prompt and relaunch.

## 9. Questions from the builder check — resolution

1. **CORS fix on the deployed backend** (small additive change in
   `worker/api.ts` + `wrangler deploy`): proposed as part of this work —
   **approving this document approves publishing it.** Rejected
   alternative: Tauri HTTP plugin (rewrites every fetch in the frontend).
2. **Public release scope:** default = **phase 1 is install-on-owner's-
   machine only** (mock update manifest for testing); public signed
   release + Windows CI is a later phase. Owner may override when
   approving.

Owner priority recorded (§1): fully separate from the browser, private to
the app.

Settled during the builder check (my calls, listed for review): no remote
push in desktop v1 (D3b); AppImage-only phase 1 (D8); fixed loopback port
17890 (D4); Supabase redirect URL is an owner step at login-testing time.
