# Tracked Keywords Management Page — Design

**Date:** 2026-07-19
**Status:** Approved

## Goal

Replace the empty `serp-tracking/keywords/index.vue` stub with a real management page for tracked SERP keywords: add, view (sortable/searchable), assign a target page, and soft-deactivate/reactivate. Move the add-form + list out of `serp-tracking/settings.vue`, which becomes an empty placeholder for future configuration (nav entry stays).

## Backend changes

### New endpoint: `PATCH /api/projects/[cuid]/tracked-keywords/[id]`

File: `server/api/projects/[cuid]/tracked-keywords/[id].patch.ts` (new, sibling of the existing `[id].get.ts`).

Body (all optional, at least one required):

```ts
{ active?: boolean; targetPageId?: string | null }
```

- `active: false` → soft-deactivate. Deactivated keywords must be skipped by the daily measurement enqueue path (the same active-flag guard pattern already used for daily-cron in `server/workers/lib/cron-scheduler.ts` — check `tracked_keywords.active` before enqueuing a keyword, mirroring how `serp_keywords`/`tracked_keywords` are already filtered for cron; see Task-3 regression guard from the SERP rank tracker plan for the existing precedent).
- `active: true` → reactivate.
- `targetPageId`: nullable FK to `pages.id` (resolve project's own `pages` table by cuid, store internal integer id — mirrors how `tracked_keywords.targetPageId` is already defined in schema). Setting it also updates the denormalized `targetPageUrl` column from the resolved page's URL.
- Returns the updated `TrackedKeywordDto`.
- 404 if the tracked keyword doesn't belong to the project (same tenant-isolation pattern as the existing `[id].get.ts`).
- 404 if `targetPageId` doesn't resolve to a page in the same project.

No DELETE endpoint — soft-deactivate is the only removal path (schema already has `active` boolean, no migration needed for this table).

## Frontend changes

### `app/pages/project/[project]/serp-tracking/keywords/index.vue` (rewrite from stub)

- **Add form**: textarea + device select, moved verbatim from `settings.vue`, posts to existing `POST /tracked-keywords`.
- **Table** columns: Keyword, Position (`AppRankDeltaCell` reused from rankings), Change, Volume (`AppSearchVolumeCell` reused), Features, Device, Ziel-Seite (dropdown populated from `GET /api/projects/[cuid]/pages` — reuse whatever composable/fetch `search-console/pages/index.vue` already uses to list pages), Status, Aktion.
- **Sorting**: click-to-sort on Position column (ascending/descending toggle), matching the sort affordance already on `rankings/index.vue`'s table if one exists there — otherwise a simple computed re-sort of the fetched list, no server-side sort param.
- **Search**: text input filtering the keyword column client-side, same pattern as `rankings/index.vue`.
- **Deactivate/Reactivate**: button per row calling the new PATCH endpoint, optimistic row update + `refresh()`.
- **Deactivated keywords**: rendered in a visually distinct (greyed, `opacity-60`) trailing group within the same table, not a separate page/tab.
- No i18n — hardcoded German labels, consistent with the rest of the project sidebar/pages.

### `app/pages/project/[project]/serp-tracking/settings.vue` (rewrite)

Strip all current content (form + list + SSE refresh wiring — all of it moves to `keywords/index.vue`). Replace with a placeholder matching the existing stub pattern (`AppPrototypePageHeader` + `prototype-card` + "Konfiguration folgt in Kürze" empty-state), consistent with `serp-tracking/competitors/index.vue`'s original stub styling. `definePageMeta({ middleware: "auth", layout: "app", title: "SERP-Tracking Einstellungen" })` retained. Sidebar nav item unchanged (still points at `/serp-tracking/settings`, label "Einstellungen").

## Non-goals

- No hard delete.
- No bulk actions (multi-select deactivate).
- No i18n.
- No changes to `rankings/index.vue` or `rankings/[keyword].vue`.

## Verification

- `pnpm typecheck` clean (baseline: 2 pre-existing errors).
- New/updated tests for: PATCH endpoint (active toggle, targetPageId assignment, 404 cross-tenant), keywords page (form present, table columns, deactivate button wired, settings.vue no longer fetches data).
- Full suite: no new failures vs baseline (8 pre-existing DB-connectivity failures).
