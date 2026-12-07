# Admin Panel Redesign — Design Doc

Date: 2026-12-07 · Status: Approved approach (خطة ب) by owner ("نفذها") · Scope: rebuild `src/views/AdminView.tsx` + new site-settings control

## Intent & Why

The owner does not open the current admin panel at all: it is one long
1333-line page in a foreign cyan "hacker terminal" style, with every feature
buried by scrolling and the support/suggestions section commented out. The
powers mostly exist (announcements, emergency alert, publish update, ban,
clearance edit, error log tools) but are undiscoverable. The owner asked for
a real control center with big admin commands and, at minimum, control over
the site's basics.

## Goals

1. One organized command center: sectioned navigation, same cosmic
   indigo/fuchsia visual identity as the rest of OrbitX (ProfileView/Dashboard
   tokens: `#080b1a` glass cards, `white/10` borders, `rounded-[2.5rem]`,
   fuchsia/indigo accents, `font-display` headings).
2. At-a-glance overview (KPIs) so the state of the platform is visible in
   seconds without scrolling.
3. All existing admin powers reachable in ≤2 clicks from the panel, in their
   natural sections: users, broadcast, system/content. Support is explicitly
   NOT moved into the panel (owner decision): it already has its own working
   page (`SupportView`, admin mode by role) — the panel only surfaces counts
   + a shortcut to it.
4. Site-basics control (Phase B): maintenance mode, a persistent global
   banner, and feature on/off toggles that the app actually respects.
5. RTL Arabic-first, dense dashboard density, keyboard-focusable nav with
   `aria-current`, semantic table for the users list, ≥44px targets.

## Non-goals / Anti-goals

- No new backend admin capabilities beyond settings storage (no audit log, no
  multi-level admin roles — that was approach C, rejected as overkill now).
- No changes to the underlying data handlers' semantics (ban, publish,
  announcements keep working exactly as today).
- Anti-goal: a panel that looks new but still buries commands — every existing
  power must land in a labeled section with a clear title.
- Anti-goal: settings that lock everyone (including admins) out or hide
  features the admin still needs. Admins always bypass maintenance.

## Current state (recon 2026-12-07)

- `src/views/AdminView.tsx` (1333 lines, single scroll): header, Core System
  Status, App Updates Deployer, Global User Monitoring (list + ban/clearance +
  editor modal), Error Queue (central filter), Session Camera (per-user
  activity), Error Log (+clear), Media Surveillance (exhibitions + delete).
- Signals Intercept (support tickets + suggestions) is commented out
  ("temporarily removed"); support is handled via `SupportView` admin mode.
  Suggestion reply handler still exists in the file.
- Handlers present: `handleSendAnnouncement`, `handleEmergencyAlert`,
  `handlePublishUpdate`, `handleSuggestionReply`, `handleBanUser`,
  `handleDeleteDoc`, `handleClearErrorLog`.
- Access control: client-side admin detection is `user.role === "admin"`
  (Dashboard pills `Dashboard.tsx:492,742`, `SupportView.tsx:92`; role synced
  in `App.tsx`). The SQL `is_admin_user()` (SECURITY DEFINER, phase 94) is a
  separate server-side source used by RLS. The panel relies on the existing
  Dashboard gating; the maintenance bypass uses `user.role === "admin"` so
  it is synchronous and consistent with the admin tab's visibility.

## Approaches considered

- **A — Reorganize only:** restyle + section the existing page. Fast, safe,
  but no new control over site basics.
- **B — Reorganize + site settings ( chosen ):** A plus a settings store +
  consumers (maintenance gate, global banner, feature toggles). Bigger, but
  it is the only option matching "أكون قادر على التحكم بأساسيات الموقع".
  Delivered in two phases: A first (usable panel), then the settings layer.
- **C — Full platform from scratch:** multi-level roles, audit trail,
  analytics. Rejected: slow, most of it not needed today.

## Design

### Layout (App Shell)

RTL shell: start-side section nav (icons + labels, `aria-current="page"` on
the active section, real `<button>`s in one `<nav>` landmark), top bar with
section title + admin chip + clock, content area switching sections without
page scroll-hunting. On small screens the nav becomes a horizontal scroll
chip row under the top bar (single nav tree, no duplicated markup).

Sections:

1. **نظرة عامة (Overview)** — KPI strip + quick actions that switch to the
   relevant section (no duplicated forms). KPI definitions (builder calls):
   total users = exact head-count query on `profiles`; banned = loaded rows
   with `banned`; open tickets = fetched tickets with `status==="open"`;
   pending suggestions = suggestions without `reply`; errors 24h = error-log
   rows with `ts` within 24h (loaded set, labeled "recent").
2. **المستخدمون (Users)** — working search filter (today's input is
   uncontrolled/dead) + semantic data table (avatar+name, level, XP,
   role/clearance, status, actions). Actions reuse existing handlers:
   ban/unban, clearance edit, editor modal. `AdminView` gains an
   `onSelectUser` prop (Dashboard passes `setSelectedUserId`, like other
   views) so a row click opens the unified public profile.
3. **البث (Broadcast)** — announcement form, emergency alert form, publish
   update form (existing handlers, one shared broadcast textarea as today),
   each labeled with what users will see.
4. **الدعم — خارج اللوحة عمدًا (Support stays its own page).** Owner
   decision: tickets and suggestions keep living in `SupportView` (admin
   mode by role, already working). The panel does NOT embed or rebuild them;
   Overview only shows their counts (open tickets / unreplied suggestions
   from the existing fetches) plus a shortcut button that switches to the
   support tab (new optional `onOpenSupport` prop from Dashboard). The
   commented-out Signals block in today's AdminView stays dead and is
   removed during the restructure (it also used stale ticket fields).
5. **النظام (System)** — Error Queue filter, Error Log + clear, Session
   Tape (honest label: this browser's recorded session events from
   `sessionRecorder`, NOT per-user capture — per-user capture would need new
   ingestion/RLS everywhere and is out of scope), and **إشراف المحتوى**
   (content moderation: exhibitions/media + discussions delete — the
   commented block's discussions column lands here, not in Support).
6. **إعدادات الموقع (Site Settings, Phase B)** — see below.

### Site settings (Phase B)

Storage: new table `public.site_settings(key text PK, value jsonb NOT NULL,
updated_by text, updated_at timestamptz default now())`, RLS enabled.
Policies + grants (following the 20261205000006 precedent): `GRANT SELECT`
to `authenticated` with a permissive SELECT policy; `GRANT
INSERT,UPDATE,DELETE` to `authenticated` with write policies
`USING/WITH CHECK (public.is_admin_user())`. The client writes
`updated_by = auth.uid()::text`. A fetch error indicating a missing table
(PostgREST `PGRST205`/42P01) is distinguished from empty settings: the admin
section then shows "فعّل هجرة الإعدادات أولًا" instead of silently showing
defaults. `getSupabase()` is async and guarded by `isRealSupabase`
(`supabaseAdapter.ts:11,42-50`): when Supabase is not real, the settings lib
returns defaults (everything on) so local/dev never breaks.
Migration: `20261205000011_site_settings.sql` (owner applies manually, per
project norm — no service-role access from the agent environment).

Keys (single-row-per-key JSON):

- `maintenance`: `{enabled: boolean, message: string}`
- `banner`: `{enabled: boolean, text: string}`
- `features`: `{challenges: boolean, fleets: boolean, discussions: boolean,
  blackholes: boolean}` (final key list confirmed against Dashboard tabs
  during implementation; keys default ON when missing)

Client: `src/lib/siteSettings.ts` — fetch all settings via the Supabase
client, module cache + `SiteSettingsProvider` context in Dashboard; refresh
on focus and on a 45s poll (same cadence as the adapter sweep). Fail-open on
fetch error (site keeps working; admin panel still accessible) — a settings
outage must never lock the owner out.

Consumers:

- **Maintenance gate:** when enabled and `user.role !== "admin"`, render a
  maintenance screen instead of the app (admins bypass). The gate wraps the
  whole Dashboard incl. the station early-return path (`Dashboard.tsx:315`)
  and applies to guests too (guests are non-admins). Write actions (toggles)
  require a confirm dialog; maintenance additionally requires non-empty
  message text in the UI before enabling.
- **Global banner:** slim banner under the header showing `banner.text`
  when enabled (all users incl. admins).
- **Feature toggles:** Dashboard hides the matching nav pills (desktop +
  mobile, both pill rows) and blocks direct tab activation via
  `handleTabChange`; if the currently active tab gets disabled, redirect to
  `home`. Proposed keys (owner-confirmable): challenges, fleets,
  discussions, blackholes. Core tabs (home, schedule, search, leaderboard,
  profile, support, systemmap) stay always-on.

Admin UI writes via upsert (RLS enforces admin-only), optimistic local state,
toast confirmation. Every toggle shows its real-world effect in helper text
("يظهر لكل المستخدمين فورًا" / "يُخفى تبويب النزالات من التنقل").

### Visual system

Reuse the app's established tokens (from ProfileView/Dashboard): deep-space
backgrounds (`#050816`/`#080b1a`), glass cards `bg-[#080b1a]/60 backdrop-blur`
with `border-white/10`, large radii, indigo→fuchsia gradients for primary
actions, amber reserved for warnings, red for destructive. Section titles in
`font-display`. Motion: subtle `motion/react` fades only; respect
reduced-motion via existing global handling. No new fonts or dependencies.

## Verification plan

- `npx tsc --noEmit`, `npx vitest run` (new tests for settings parsing/
  defaults), `vite build`.
- Live in the owner's real browser: navigate every section; overview KPIs
  match data; users table ban/unban on a test account; support section lists
  tickets; Phase B: toggle banner on → visible in app; maintenance on →
  non-admin view blocked (verified via second session if available, else by
  code-path + admin bypass check); feature toggle hides its nav pill.
- Log each phase in `ماذا-حدث.md` (plain Arabic), commit/push per phase.

## Open decisions (owner)

1. **Support integration — RESOLVED (owner):** neither embed nor rebuild.
   Support already has its own page and stays there; the panel keeps only
   counts + a shortcut. (My earlier "one place for everything" assumption
   was wrong — duplicating a working page would split administration.)
2. **Feature-toggle keys:** confirm the proposed set (challenges, fleets,
   discussions, blackholes) or add/remove keys (e.g. schedule, leaderboard).
   Keys are settings-driven, so changing the list later is cheap.

## Risks & mitigations

- **Settings migration not applied:** Phase B UI must degrade gracefully
  (settings fetch fails → defaults ON, panel section shows "فعّل الهجرة"
  notice) instead of breaking the app.
- **Maintenance lockout:** admins bypass; fail-open on fetch errors; the
  toggle requires an explicit confirm dialog.
- **Big-file refactor risk:** keep all existing handlers/queries; restructure
  JSX into section components inside the same file first (no behavior changes
  smuggled in), type-check between steps.

## Left to the builder

- Exact feature-toggle key list (match Dashboard tabs at build time).
- Whether Overview KPIs compute from already-loaded collections or dedicated
  count queries (prefer reusing loaded data; avoid new heavy queries).
- Micro-copy in Arabic for helper texts (keep consistent with existing tone).
