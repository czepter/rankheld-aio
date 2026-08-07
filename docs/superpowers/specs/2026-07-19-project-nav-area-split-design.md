# Project Nav Area Split — Design

**Date:** 2026-07-19
**Status:** Approved (design), pending spec review

## Goal

Split the single project sidebar (currently three mixed groups: ÜBERBLICK / ANALYSE / PROJEKT) into four dedicated areas, and namespace the URLs into per-area folders.

Four areas:

1. **Dashboard**
2. **Search Console**
3. **SERP Tracking**
4. **Annotationen**

## Presentation model

One sidebar, four labeled sections (no area-switcher, no icon rail). Section labels uppercase, matching existing `ÜBERBLICK` styling. Project `Settings`, Account, and Admin stay in the bottom nav (below divider), separate from the four sections.

## URL scheme

Existing pages move into two folder prefixes: `search-console/` and `serp-tracking/`. Dashboard is the project index; Annotationen stays a single top-level page (no folder). **Files are physically moved** (Nuxt file-based routing) — old URLs are not preserved, no redirects. All internal links updated.

### Sidebar layout (top → bottom)

**DASHBOARD**

- Performance → `/project/[id]` _(index, unchanged)_

**SEARCH CONSOLE**

- Suchanfragen → `/project/[id]/search-console/queries`
- Keyword-Gruppen → `/project/[id]/search-console/groups`
- Seiten → `/project/[id]/search-console/pages`
- Seitengruppen → `/project/[id]/search-console/pages/groups`
- Sitemaps → `/project/[id]/search-console/sitemaps`
- Core Web Vitals → `/project/[id]/search-console/cwv`

**SERP TRACKING**

- Rankings → `/project/[id]/serp-tracking/rankings`
- Keywords → `/project/[id]/serp-tracking/keywords` _(NEW stub)_
- Gruppen → `/project/[id]/serp-tracking/keywords/groups` _(NEW stub)_
- Competitors → `/project/[id]/serp-tracking/competitors` _(NEW stub)_
- Einstellungen → `/project/[id]/serp-tracking/settings`

**ANNOTATIONEN**

- Annotationen → `/project/[id]/annotations` _(unchanged)_

**Bottom nav (below divider, unchanged pattern)**

- Projekt-Einstellungen → `/project/[id]/settings`
- Account Settings → `/account`
- Admin → `/admin` _(admin only)_

## File moves (`app/pages/project/[project]/`)

### → `search-console/`

| From                         | To                                          |
| ---------------------------- | ------------------------------------------- |
| `queries.vue`                | `search-console/queries.vue`                |
| `groups/index.vue`           | `search-console/groups/index.vue`           |
| `groups/[groupId].vue`       | `search-console/groups/[groupId].vue`       |
| `pages/index.vue`            | `search-console/pages/index.vue`            |
| `pages/[slug].vue`           | `search-console/pages/[slug].vue`           |
| `pages/groups/index.vue`     | `search-console/pages/groups/index.vue`     |
| `pages/groups/[groupId].vue` | `search-console/pages/groups/[groupId].vue` |
| `sitemaps.vue`               | `search-console/sitemaps.vue`               |
| `sitemaps/[sitemapCuid].vue` | `search-console/sitemaps/[sitemapCuid].vue` |
| `cwv.vue`                    | `search-console/cwv.vue`                    |
| `keywords/[query].vue`       | `search-console/keywords/[query].vue`       |

> **Correction (found during planning):** `keywords/[query].vue` is the **GSC query detail page** (breadcrumbs to Suchanfragen, linked via `shared/utils/project-keyword-query-paths.ts` from queries/groups/pages/index) — NOT a SERP page. It moves to `search-console/`, not `serp-tracking/`. The new SERP tracked-keywords index at `serp-tracking/keywords` is unrelated; SERP keyword detail is the existing `rankings/[keyword].vue`.

### → `serp-tracking/`

| From                         | To                                     |
| ---------------------------- | -------------------------------------- |
| `rankings/index.vue`         | `serp-tracking/rankings/index.vue`     |
| `rankings/[keyword].vue`     | `serp-tracking/rankings/[keyword].vue` |
| `settings/serp-tracking.vue` | `serp-tracking/settings.vue`           |

### Stay at root (unchanged)

`index.vue`, `annotations.vue`, `gsc-select.vue`, `daily-performance/[date].vue`, `settings/index.vue`, `settings/syncs.vue`

## New stub pages (3)

- `serp-tracking/keywords/index.vue`
- `serp-tracking/keywords/groups/index.vue`
- `serp-tracking/competitors/index.vue`

**Stub content:** light scaffold matching existing page style — page heading + empty-state placeholder card ("Noch keine …" / coming-soon), no data fetching. Reuse the existing empty-state pattern seen on the SERP-Tracking settings page so they feel real, not blank.

## Link / reference updates

All internal references to moved routes must be updated. Known touch points (from grep, ~40 non-page refs across ~56 total `/project/${...}/` template literals):

- **`app/components/app/AppSidebar.vue`** — full rewrite of `projectNavGroups` (4 sections) + bottom nav (add Projekt-Einstellungen).
- **`app/utils/project-page-paths.ts`** — `projectPagePath` prefix `pages/` → `search-console/pages/`.
- **`shared/utils/project-keyword-query-paths.ts`** — `projectKeywordQueryPath` prefix `keywords/` → `search-console/keywords/`.
- **`app/composables/useKeywordRankings.ts`** — rankings/keywords deep links.
- **`app/components/app/AppTopbar.vue`**, **`PropertyCard.vue`**, **`app/pages/dashboard.vue`**, **`app/composables/useProjectData.ts`** — any deep links into moved subpages.
- **Server**: `server/api/gsc/oauth-callback.get.ts` (post-auth redirect target), `server/workers/lib/cron-scheduler.ts`, `server/workers/lib/gsc-auth-expired-notification.ts` (notification deep links).
- **Tests**: `project-serp-tracking-sse.test.ts`, `project-serp-rankings-list.test.ts`, `project-serp-rankings-detail.test.ts`, `project-top-tabs.test.ts`, `project-keyword-target-pages-ui.test.ts`, `project-performance-*.test.ts`, plus any server tests asserting old paths — update expected URLs.

Method: grep each moved segment, update every hit, then a repo-wide grep for the old path shapes to confirm zero stragglers.

## Labels / i18n

Labels stay **hardcoded German** string literals in `AppSidebar.vue`, matching the current sidebar (no i18n in nav today). New section labels: `DASHBOARD`, `SEARCH CONSOLE`, `SERP TRACKING`, `ANNOTATIONEN`.

## Non-goals

- No redirects for old URLs.
- No data/logic for the 3 new SERP pages (stubs only).
- No i18n migration of nav labels.
- No area-switcher / icon-rail UI.

## Verification

- `pnpm typecheck` clean (no new errors vs baseline: 2 pre-existing).
- Repo-wide grep confirms no remaining refs to old route shapes.
- Manual/driven check: each of the four sections' links resolves (no 404), new stubs render, moved detail routes (`[keyword]`, `[slug]`, `[groupId]`, `[sitemapCuid]`) still resolve.
- Full test suite: no new failures vs baseline (8 pre-existing DB-connectivity failures).
