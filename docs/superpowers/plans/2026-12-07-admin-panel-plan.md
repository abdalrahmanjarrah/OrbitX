# Admin Panel Redesign — Implementation Plan

Spec: `docs/superpowers/specs/2026-12-07-admin-panel-design.md` (approach B, owner-approved; support stays its own page).

## Phase A — Sectioned command center (existing powers, site identity)

1. `AdminView` props: `{user, onSelectUser?, onOpenSupport?}`; Dashboard passes
   `setSelectedUserId` + `handleTabChange("support")`.
2. Keep all existing state/handlers/fetch logic untouched. Remove fake
   `systemData` chart + recharts usage; delete the commented Signals block.
3. New shell: RTL-aware container, top bar (title/clock/admin chip),
   section nav (`<nav>`, buttons with `aria-current`), sections:
   - **Overview:** KPI cards (total users incl. exact head-count, active,
     banned, open tickets, unreplied suggestions, errors 24h), quick actions
     (switch section / open support page), recent errors preview.
   - **Users:** controlled search filter + semantic `<table>`; actions:
     view profile (`onSelectUser`), edit (existing modal), ban/unban.
   - **Broadcast:** announcement + emergency (shared textarea, as today),
     publish-update form — existing handlers, site-identity styling.
   - **System:** Error Queue, Session Tape (honest label), Error Log,
     Content Moderation (exhibitions + discussions delete).
4. Editor modal restyled to site identity (same fields/handler).
5. Verify: `tsc`, `vitest`, `vite build`; live screenshots of every section
   in the owner's browser; log phase in `ماذا-حدث.md`; commit/push.

## Phase B — Site-basics settings

1. Migration `20261205000011_site_settings.sql`: table + RLS + grants
   (owner applies in SQL Editor; UI degrades gracefully until then).
2. `src/lib/siteSettings.ts`: types/defaults/normalize (tested), fetch via
   `getSupabase()` (fail-open defaults, missing-table detection), upsert
   writer, module store + `useSiteSettings()` hook (focus + 45s refresh).
3. Admin **Settings** section: maintenance (confirm + message), global
   banner (text), feature toggles (challenges/fleets/discussions/blackholes).
4. Consumers in Dashboard: maintenance gate (all non-admins incl. guests,
   wrapping station view too), banner under header, pill visibility +
   `handleTabChange` guard + redirect-to-home when active tab disabled.
5. Verify: `tsc`, `vitest`, `vite build`; live: banner shows/hides, feature
   toggle hides nav pill (+redirect), maintenance blocks non-admin view
   (admin bypass checked in browser); log + commit/push.
