# Dashboard Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: umgesetzt (2026-08-26).** Alle drei Scheiben sind im Code; `pnpm test:unit` 1.502 grün, die neuen Integrationstests grün, `typecheck` und `lint` ohne neue Befunde. Abweichungen vom Plan stehen am Ende.

**Goal:** Rebuild `/project/[project]` (Overall Performance) and add one dashboard per Bereich — Search Console, SERP Tracking, OnPage — so every Bereich has the same anatomy: KPI-Band → Verlauf-Chart → zwei Diagnose-Karten → Detailtabellen.

**Architecture:** Four pages sharing one visual grammar. The KPI tiles are the chart's series selector on every board — the pattern `app/pages/project/[project]/index.vue` already uses. Reuse `AppMetricCard`, `AppPrototypeTrendChart`, `AppPrototypeDataTable`, `AppPrototypePageHeader`; add five small presentational components. The chart component is untouched; only its metric registry grows.

**Shipping order:** three independent slices, cheapest data first. The Overall board is built **last**, against endpoints that exist by then, so it is built once instead of twice.

| Slice | Board                | Backend work                                        |
| ----- | -------------------- | --------------------------------------------------- |
| A     | SERP Tracking        | two aggregations on existing columns                |
| B     | Search Console       | one new aggregation endpoint                        |
| C     | OnPage, then Overall | one rollup table + cron, two cross-source endpoints |

**Design reference:** Canvas <https://claude.ai/code/artifact/acbc3003-2890-4bbf-b0bf-6b54e40f4cc9> — artboards `Performance (Overall)`, `Search Console`, `SERP Tracking`, `OnPage`. Source artboards in `design/*.dc.html`.

**Tech Stack:** Nuxt 4 pages/components, Vue 3 `<script setup>`, Tailwind v4 with the tokens in `app/assets/css/tailwind.css`, Drizzle/Postgres + TimescaleDB, BullMQ workers, Vitest.

**Explicitly out of scope** (each with its reason, so nobody re-adds it by accident):

- **Ereignis-Zeitleiste on the OnPage board.** Came from a misread requirement; the Verlauf chart is what was wanted. It needs a new endpoint, a merge across four tables, server-side state diffing and pagination. Own plan if still wanted.
- **Suchtyp- and Gerät-Filter.** See §3.2 — they are not wired past the URL, and the data model has no such dimension.
- **Backfilling the OnPage series.** The chart starts on the day slice C ships.

---

## 1. Visual contract

Every value below is lifted from `app/assets/css/tailwind.css` and the existing components. Do not round these to a 4/8-px grid.

### Shell

| Element         | Value                                                                                             | Source                              |
| --------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Topbar height   | `56px`                                                                                            | `app/components/app/AppTopbar.vue`  |
| Sidebar width   | `240px`, `border-r border-border`                                                                 | `app/components/app/AppSidebar.vue` |
| Grid            | `grid-template-columns: 240px minmax(0,1fr)` / rows `56px minmax(0,1fr)`                          | `app/layouts/app.vue`               |
| Nav item        | `px-4 py-2 text-[13px] font-medium border-l-2`, icon `size-4 opacity-60`                          | `AppSidebar.vue`                    |
| Nav item active | `border-primary text-primary bg-[rgb(250_255_105/0.08)]`, icon `opacity-100`                      | `AppSidebar.vue`                    |
| Nav group label | `px-4 pt-2 pb-1 text-[10px] font-bold tracking-widest uppercase text-muted-foreground opacity-60` | `AppSidebar.vue`                    |

### Page body

| Element         | Value                                                                                                           | Source                       |
| --------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Screen          | `.prototype-screen` — `min-h-[calc(100vh-56px)] bg-background text-foreground`                                  | `tailwind.css`               |
| Page header     | `border-b border-border px-6 py-3`; `h1` = `text-lg font-bold tracking-tight`                                   | `AppPrototypePageHeader.vue` |
| Eyebrow         | `font-mono text-[11px] font-semibold uppercase text-muted-foreground`                                           | `AppPrototypePageHeader.vue` |
| Content         | `.prototype-content` = `px-6 py-5`, section `space-y-4` (16px)                                                  | `tailwind.css`               |
| Card            | `.prototype-card` = `rounded-md border border-border bg-card` (radius 6px)                                      | `tailwind.css`               |
| Card header     | `flex items-center justify-between border-b border-border px-4 py-3`; `h2` = `text-sm font-semibold`            | `index.vue`                  |
| "Mehr anzeigen" | `text-xs font-medium text-primary hover:text-primary/80`                                                        | `index.vue`                  |
| Tab strip       | `flex border-b border-border px-2`, tab `px-3 py-2 text-xs`, active `border-b-2 border-primary text-foreground` | `index.vue`                  |

### KPI tiles

Tiles sit in a hairline grid — `grid gap-px overflow-hidden rounded-md border border-border bg-border` — so the 1px gaps read as dividers. Never `gap-4` between tiles.

`AppMetricCard` anatomy (`app/components/app/MetricCard.vue`, unchanged):

- container `flex flex-col gap-2 bg-card px-4 py-3 text-left`
- checkbox `size-4 rounded-sm border`, border + fill = `accentColor`
- label `text-[11px] font-semibold uppercase text-muted-foreground opacity-70`
- value `font-mono text-2xl font-bold tracking-tight`
- change `text-xs`, tone `text-success` / `text-destructive` / `text-warning`
- caption `text-[10px] text-muted-foreground/70`
- selected: `bg-secondary/70` plus `box-shadow: inset 0 3px 0 <accentColor>`

**Rule:** on all four dashboards every KPI tile that maps to a chart metric is `selectable` with `:accent-color="metricColor(key)"`. A tile whose metric has no daily series renders no checkbox — say why in `caption`.

### Chart legend and axes

`AppPrototypeTrendChart` renders a **primary axis from `series[0]` and a secondary from `series[1]`** (`app/components/app/PrototypeTrendChart.vue:377`). Every further selected series is drawn to its own independent domain with no axis at all.

- [x] Mark the two axis-bearing legend chips with a small `L` / `R` badge in the series color. Chips without a badge carry no axis — their value is readable only from the chip and the tooltip.
- [x] Do **not** cap the selection at two metrics. Multi-select already exists on the Overall board and no defect has been reported against it; the badge is the honesty fix, not a restriction.
- [x] `togglePerformanceMetric` already refuses to deselect the last remaining metric — do not add a second guard.

### Colors

Series colors come from `PERFORMANCE_CHART_METRICS` in `shared/utils/project-performance-chart.ts` — literal hex, never a CSS variable, so the SVG paints identically in both themes. Source identity on the Overall board: Search Console `#4285f4`, SERP Tracking `#34a853`, OnPage `#ff7043`.

---

## 2. Per-dashboard layout

### 2.1 Search Console — `search-console/index.vue`

1. KPI row, 4 tiles: Klicks, Impressionen, CTR, Ø Position (Klicks + Impressionen preselected).
2. Verlauf.
3. Two columns: `Positionsverteilung` (Top 3 / 4–10 / 11–20 / 21–50 / 51+) | `Chancen: viele Impressionen, schwache CTR`.
4. Full width: `Suchanfragen`, tabs Top / Gewinner / Verlierer / Neu.
5. Two columns: `Seiten` | `Keyword-Gruppen`.

Header filters: **Zeitraum und Land only.**

### 2.2 SERP Tracking — `serp-tracking/index.vue`

1. KPI grid `md:grid-cols-5`, 10 tiles: Getrackt, Rankend, Ø Position, Sichtbarkeit, Volatilität, Keywords Top 3, Keywords Top 10, Seiten Top 3, Seiten Top 10, Neue Keywords (Ø Position + Sichtbarkeit preselected).
2. Verlauf — Sichtbarkeit `L`, Ø Position `R`, position axis inverted (up = better). Say so in the legend line.
3. Two columns: `Rank-Verteilung` (1 / 2–3 / 4–10 / 11–20 / 21–50 / 51–100 / nicht rankend) | `Competitor-Sichtbarkeit` (own domain in `--primary`, competitors `#78909c`).
4. Two columns: `Gewinner` | `Verlierer`.
5. Full width: `SERP-Features` — hairline tile grid, count + share per `SerpFeatureFlag`.

Header filters: Zeitraum, Gerät, Standort. **No Gruppen filter.**

### 2.3 OnPage — `onpage/index.vue`

1. KPI row 3: Live, Ausstehend, Nicht erreichbar.
2. KPI row 5: HTTP 2xx / 3xx / 4xx / 5xx / Unbekannt.
3. Verlauf — same position as everywhere else. Seiten `L`, Fehler `R`. Live + HTTP 4xx preselected.
4. Two columns: `Core Web Vitals` (LCP / INP / CLS, each p75 value + `AppCwvBadge` + three-segment good/needs-improvement/poor bar) | `Sitemap-Abdeckung` (gedeckt / fehlt / verwaist + Sitemap count, with a note defining "verwaist").
5. Full width: `Seiten mit Problemen`, tabs Alle / HTTP-Fehler / Core Web Vitals / Sitemap.
6. Full width: `Seitengruppen`.

### 2.4 Overall — `index.vue`

1. **Quellen-Leiste** — one card, `grid-cols-3 gap-px`. Per cell `border-top: 2px solid <Bereichsfarbe>`, Bereichsname `text-xs font-semibold`, meta line `text-[11px] text-muted-foreground`, right-aligned status badge.
2. **Drei KPI-Bänder** — one card each, `grid-template-columns: 180px minmax(0,1fr)`. Left column: coloured dot + Bereichsname, meta, deep link, background one step darker than `--card`, `border-r`. Right column: the hairline tile grid (GSC 4, SERP 6, OnPage 4).
3. **Verlauf** — full width.
4. Two columns: `Größte Bewegungen` | `Handlungsbedarf`.
5. Two columns: `Suchanfragen mit Trend` | `Seiten mit Trend`.

Removed from today's page: `Keyword-Gruppen mit Trend` — it moves to the Search Console board.

---

## 3. What the data actually supports

### 3.1 Per board

| Board          | Served today by                                                                                                            | Gap                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| SERP Tracking  | `GET /api/projects/[cuid]/serp-trend` → daily `SerpTrendPoint` + `SerpWindowSummary` (`shared/types/serp-rankings.ts:239`) | rank buckets, feature counts, Neue Keywords       |
| Search Console | `overview`, `queries`, `pages`, `groups`                                                                                   | Positionsverteilung + Chancen (see 3.2)           |
| OnPage         | `pages/technical`, `cwv`, `sitemaps` — **current state only**                                                              | no daily series at all                            |
| Overall        | `overview` → `ProjectOverviewData` (`app/composables/useProjectData.ts:128`)                                               | OnPage KPIs, Handlungsbedarf, cross-source movers |

### 3.2 Three traps, each verified

**The queries payload is capped at 500 rows** (`server/services/performance/queries-list.ts:260`), sorted by clicks. Computing Positionsverteilung from it describes the 500 strongest queries, not the project — biased hard toward good positions. Computing `Chancen` from it is worse: high-impression / low-CTR rows live in the long tail, below the cap, so the card would reliably show the least interesting subset while looking exhaustive. **Both must be server-side aggregations.** Labelling the cards "Top 500" does not rescue them.

**`searchType` and `device` are not real.** They exist only in `app/utils/project-performance-filters.ts:34` and the URL. `server/utils/project-performance-filters.ts` never reads them, nor does `queries-list.ts` — which is why `visiblePerformanceFilterQuery` in `index.vue` forces them back to their defaults. Underneath, the GSC hypertables are dimensioned by **country** (`gsc_daily_country`, `gsc_daily_query_country`, …); there is no device or search-type dimension. Supporting them means new hypertables, a backfill and more GSC API quota per dimension combination. Out of scope; the chips do not ship.

**`project_snapshots` is not a usable series source.** Its `metrics` jsonb carries only `clicks`, `impressions`, `ctr`, `position`, `avg_lcp`, `avg_fid`, `avg_cls`, `avg_inp`, `performance_score` (`server/services/performance/t2-derive.ts:403`), and it is refreshed by the **monthly** `t2-derive` cron (`server/workers/index.ts:113`). No page counts, no HTTP distribution, no sitemap coverage, wrong cadence.

The OnPage raw history does exist — `page_state_events`, `cwv_runs`, `sitemap_fetch_events`, `sitemap_url_membership_events` — but `recordPageStatusEvent` inserts **unconditionally on every check** (`server/services/pages/status-check.ts:66`), so that is one row per page per crawl. Replaying it on the read path is the unbounded scan that already produced Timescale OOMs. Roll it up instead (Task C1).

---

# Slice A — SERP Tracking

No new tables. Ship this first; it establishes the layout grammar for the other three.

## Task A1: Register Nothing, Reuse Everything

**Files:**

- Modify: `app/components/app/AppSidebar.vue`
- Modify: `app/pages/project-top-tabs.test.ts`

- [x] Add an `Übersicht` item as the first entry of the `SEARCH CONSOLE`, `SERP TRACKING` and `ONPAGE` groups, icon `lucide:layout-dashboard`, pointing at `/search-console`, `/serp-tracking`, `/onpage`.
- [x] Set `exact: true` on each and extend the sibling items' `excludePrefixes` so a child route does not light up the Übersicht entry.
- [x] Extend the route test to assert all three resolve.

## Task A2: Extract the Shared Dashboard Components

**Files:**

- Create: `app/components/app/SourceStatusStrip.vue`
- Create: `app/components/app/MetricBand.vue`
- Create: `app/components/app/DistributionBars.vue`
- Create: `app/components/app/ActionList.vue`
- Create: `app/components/app/CwvDistribution.vue`

- [x] `DistributionBars` — props `rows: Array<{ label, value, pct, color }>`. Four call sites: Positionsverteilung, Rank-Verteilung, Competitor-Sichtbarkeit, Sitemap-Abdeckung. Build this one first; slice A needs it.
- [x] `MetricBand` — props `label`, `color`, `meta`, `to`, `ctaLabel`, `cols`, plus a default slot for tiles. No metric logic inside; the page keeps owning selection state.
- [x] `SourceStatusStrip` — props `sources: Array<{ key, label, color, status: "ok" | "running" | "error", meta, to }>`.
- [x] `ActionList` — props `items: Array<{ severity: "danger" | "warning" | "muted", text, count, to, actionLabel }>`.
- [x] `CwvDistribution` — props `metrics: Array<{ name, value, unit, status, good, needsImprovement, poor }>`; reuses `AppCwvBadge` for the status pill.
- [x] Do **not** create a component for the cross-source movers table or the SERP feature tiles — use `AppPrototypeDataTable` with a `#cell-source` slot, and a hairline grid of `AppMetricCard`.

## Task A3: Extend the SERP Trend Endpoint

**Files:**

- Modify: `server/api/projects/[cuid]/serp-trend.get.ts`
- Modify: the backing service under `server/services/`
- Create: integration test under `server/api/projects/[cuid]/__tests__/`

- [x] Add `rankBuckets: { top1, top2to3, top4to10, top11to20, top21to50, top51to100, unranked }` for the latest measured day.
- [x] Add `featureCounts: Partial<Record<SerpFeatureFlag, number>>` — `serp_rankings.features` is a `text[]` per keyword per day, so this is an `unnest` + `group by`, not a payload scan.
- [x] Both are latest-day snapshots while the KPI tiles are range-scoped. Name that in the card subtitle ("Stand heute") rather than silently mixing the two scopes.

## Task A4: Build the SERP Dashboard

**Files:**

- Create: `app/pages/project/[project]/serp-tracking/index.vue`
- Create: `app/pages/project-serp-overview.test.ts`

- [x] Lay out per §2.2.
- [x] KPI tiles from `SerpWindowSummary` + `SerpComparisonDeltas`. `avgPositionDelta` is current − previous, so **negative is an improvement** — pass `lowerIsBetter: true` to `metricChangeTone` and do not invert the value a second time. This exact double-inversion has already shipped as a bug once.
- [x] Feed the chart from `SerpTrendPoint[]`; the shape already carries `visibilityScore`, `avgPosition`, `top1/3/10`, `pagesTop3/10`, `rankingCount`, `trackedCount`.
- [x] Persist selection under new keys `project.serpOverview.selectedMetrics` / `.chartScale` / `.trendLine`, following `shared/utils/project-performance-chart.ts:1`.
- [x] `newKeywordsTotal` lives on `ProjectOverviewData`, not on `SerpWindowSummary`. Either add it to the SERP summary or drop the tile — do **not** read the Overall payload from a Bereich page.

---

# Slice B — Search Console

## Task B1: Add the Query Aggregation Endpoint

**Files:**

- Create: `server/api/projects/[cuid]/query-insights.get.ts`
- Create: `server/services/performance/query-insights.ts`
- Create: integration test

- [x] **One** endpoint serves both cards — it is the same aggregation. Return `{ positionBuckets: {...}, opportunities: [...] }`.
- [x] Aggregate over `gsc_daily_query` for the requested range in SQL. Do not read the capped list from `queries-list.ts`.
- [x] `positionBuckets` — impression-weighted average position per query, bucketed Top 3 / 4–10 / 11–20 / 21–50 / 51+.
- [x] `opportunities` — queries with position ≤ 10 whose CTR is below the project's mean CTR for their position bucket, ordered by impressions desc, limited to 25 server-side.
- [x] Reuse `getProjectPerformanceRequestFilters`; do not invent a second query contract.
- [x] Bound the scan with `subtractDaysIso` (`server/utils/date-window.ts`) and wrap it in `withDbRetry` (`server/utils/db-retry.ts`).

## Task B2: Build the Search Console Dashboard

**Files:**

- Create: `app/pages/project/[project]/search-console/index.vue`
- Create: `app/pages/project-search-console-overview.test.ts`
- Modify: `app/pages/project/[project]/index.vue`

- [x] Lay out per §2.1. Header filters are **Zeitraum and Land only** — no Suchtyp, no Gerät.
- [x] KPI tiles and chart come from the existing `useProjectData` overview payload; the two Diagnose-Karten come from `query-insights`.
- [x] Persist selection under `project.searchConsole.selectedMetrics` / `.chartScale` / `.trendLine`.
- [x] Move the `Keyword-Gruppen mit Trend` card here from `index.vue` and delete it there.

---

# Slice C — OnPage, then Overall

## Task C1: Add the OnPage Daily Rollup

**Files:**

- Modify: `server/db/schema.postgres.ts`
- Create: `server/db/migrations/postgres/0037_onpage_daily.sql`
- Modify: `server/db/migrations/postgres/meta/_journal.json`
- Create: `server/repositories/onpage-daily.repo.ts`
- Create: `server/workers/processors/onpage-rollup.ts`
- Modify: `server/workers/index.ts`, `server/workers/queues.ts`

- [x] Add `onpage_daily` keyed `(project_id, valid_for_date)` with `pages_live`, `pages_pending`, `pages_unreachable`, `http_2xx`, `http_3xx`, `http_4xx`, `http_5xx`, `http_unknown`, `cwv_good`, `cwv_total`, `sitemap_covered`, `sitemap_missing`, `sitemap_orphaned`, `sitemaps`.
- [x] **Plain table, not a hypertable.** One row per project per day is ~36.500 rows a year for 100 projects. The documented Timescale OOM scales with the number of chunks a query scans, so chunking data that fits in an ordinary table walks straight into the known failure mode. This deviates from the `project_snapshots` precedent on purpose — put the reason in a comment in the migration so nobody "fixes" it later.
- [x] Store the CWV split as **counts** (`cwv_good` / `cwv_total`), not a percentage. The percentage is a read-time division and must keep its denominator.
- [x] `db:generate` is broken (snapshots frozen at 0006). Hand-write the `.sql` and the `_journal.json` entry.
- [x] **Write the row from a nightly cron, not from `page-status-check`.** `processPageStatusCheck` is one job per page (`server/workers/processors/page-status-check.ts:620`) with no batch-completion hook; triggering on `index === total` races with concurrent jobs and re-fires on retry. The cron snapshots current state from `pages`, `cwv_runs` and the sitemap membership events, and upserts on `(project_id, valid_for_date)` so a re-run corrects rather than duplicates.
- [x] Schedule the cron **after** the crawl window. Known limitation to accept, not to engineer around: a crawl finishing after the cron lands in the next day's row.
- [x] Integration test: seed two days of page state, assert both rollup rows, then re-run the cron for one day and assert it corrected rather than duplicated.

## Task C2: Register the OnPage Chart Metrics

**Files:**

- Modify: `shared/utils/project-performance-chart.ts`
- Create/modify: `shared/utils/__tests__/project-performance-chart.test.ts`

- [x] **Append at the end of `PERFORMANCE_CHART_METRICS`.** Series order is registry order via `metricSortOrder`, and the chart takes its primary and secondary axis from `series[0]` and `series[1]`. Inserting anywhere else silently re-labels the axes for every user with a saved selection.
- [x] Add a guard test pinning the first N keys of the registry in order, so a future insert fails CI instead of a user's chart.
- [x] New entries, all `chartType: "line"`:

  | key                  | label             | color     | aggregation |
  | -------------------- | ----------------- | --------- | ----------- |
  | `pagesLive`          | Seiten live       | `#ff7043` | `last`      |
  | `pagesPending`       | Ausstehend        | `#ffa726` | `last`      |
  | `pagesUnreachable`   | Nicht erreichbar  | `#ef5350` | `last`      |
  | `http2xx`            | HTTP 2xx          | `#26a69a` | `last`      |
  | `http3xx`            | HTTP 3xx          | `#29b6f6` | `last`      |
  | `http4xx`            | HTTP 4xx          | `#ab47bc` | `last`      |
  | `http5xx`            | HTTP 5xx          | `#d81b60` | `last`      |
  | `httpErrors`         | HTTP-Fehler       | `#ab47bc` | `last`      |
  | `cwvGoodPct`         | CWV gut           | `#26a69a` | `last`      |
  | `sitemapCoveragePct` | Sitemap-Abdeckung | `#9ccc65` | `last`      |

- [x] No aggregation work needed: `"last"` is already in `PerformanceMetricAggregation` (line 30) and handled by `summarizePerformanceTrendMetrics` (line 774). These are stock values — resampling to Woche/Monat must take the last measured day, never the sum.
- [x] Add the matching **optional** fields to `PerformanceTrendPoint`. A day without a crawl is not a zero-page day, exactly as the existing comment on `clicks` states.
- [x] Test the `last` aggregation across a Woche resample and across a gap day.

## Task C3: Add the OnPage and Cross-Source Endpoints

**Files:**

- Create: `server/api/projects/[cuid]/onpage-trend.get.ts`
- Create: `server/api/projects/[cuid]/attention.get.ts`
- Create: `server/api/projects/[cuid]/movers.get.ts`
- Create: `server/services/performance/attention.ts`, `movers.ts`

- [x] `onpage-trend` returns `{ trend: PerformanceTrendPoint[], summary, deltas }` from `onpage_daily`, bounded to the requested range, `withDbRetry`-wrapped.
- [x] `attention` returns the `Handlungsbedarf` items — pages on 4xx/5xx, keywords that left the top 10, pages with a poor CWV status, pages missing from the sitemap, queries without a Ziel-Seite. Each carries `severity`, `count` and a deep link with the filter prefilled.
- [x] `movers` returns the largest changes across all three sources in one ranked list, each row tagged with its source.
- [x] Both reuse `getProjectPerformanceRequestFilters`.

## Task C4: Build the OnPage Dashboard

**Files:**

- Create: `app/pages/project/[project]/onpage/index.vue`
- Create: `app/pages/project-onpage-overview.test.ts`

- [x] Lay out per §2.3. The Verlauf chart sits directly under the KPI rows, same position as on the other three boards.
- [x] All eight KPI tiles selectable with the accent colors from Task C2.
- [x] Empty state: a project with no `onpage_daily` rows yet shows "Verlauf ab <ship date>" — **not** a flat line back to zero. Every project will see this for the first weeks.
- [x] Persist selection under `project.onpage.selectedMetrics` / `.chartScale` / `.trendLine`.
- [x] Do not add a second small crawl-history chart at the bottom — the Verlauf chart already shows those series with axes and selection.

## Task C5: Rebuild the Overall Dashboard

**Files:**

- Modify: `app/pages/project/[project]/index.vue`
- Modify: `app/pages/project-performance-kpi-borders.test.ts`
- Modify: `app/pages/project-metric-selection-flow.test.ts`

- [x] Replace the two flat KPI grids with three `MetricBand`s. Keep `toggleSelectedPerformanceMetric` and `project.performance.selectedMetrics` exactly as they are — this is a layout change, not a state change.
- [x] Add `SourceStatusStrip`, fed by `GET /api/projects/[cuid]/syncs` for GSC and the SERP/OnPage equivalents.
- [x] Add the OnPage band, selectable — C1 and C2 have landed by now.
- [x] Add `Größte Bewegungen` and `Handlungsbedarf` from the C3 endpoints.
- [x] Confirm `Keyword-Gruppen mit Trend` is gone (moved in B2).
- [x] Update the existing KPI-border and metric-selection tests for the new band markup rather than deleting them.

---

## Verify (per slice, not once at the end)

- [x] `pnpm test:unit`
- [x] `pnpm test:integration` for that slice's new tests
- [x] `pnpm typecheck`
- [x] `pnpm lint`
- [x] Open the slice's board on a project with real data: every selectable tile toggles its series, the two axis-bearing legend chips carry `L`/`R`, and an empty data source shows an empty state rather than a zero line.

---

## Open question

**Unlabelled series.** §1 keeps the chart mechanics as they are and marks the two axis-bearing chips. If unlabelled lines are considered unacceptable, the alternative is to normalise every series to a shared 0–100 scale and show real values only in the legend and tooltip — but `AppPrototypeTrendChart` already runs on six other pages (page detail, page groups, keyword groups, query detail, SERP keyword detail, SERP rankings), so that is a change with reach well beyond this plan. Decide before slice A ships; it sets the legend contract for all four boards.


---

## Abweichungen bei der Umsetzung

Jede davon hat denselben Grund: der Plan hat eine Zahl vorgesehen, für die es keine Quelle gibt.

1. **SERP-Board hat 9 KPI-Kacheln, nicht 10.** `newKeywordsTotal` lebt auf `ProjectOverviewData`, nicht auf `SerpWindowSummary` — Task A4 stellte das zur Wahl, und die Kachel ist gefallen statt eine zweite Definition von „neu" zu erfinden.

2. **Das SERP-Board filtert nur nach Zeitraum.** §2.2 sah zusätzlich Gerät und Standort vor. `getProjectSerpTrend` aggregiert aber über alle aktiven getrackten Keywords ohne solche Dimension, und die Projekt-Defaults kennen nur Location und Language. Chips dafür wären genau die Attrappe, die §3.2 für GSC verbietet.

3. **Seitengruppen auf dem OnPage-Board zeigen Gruppe / Seiten / Klicks.** `PageGroupSummary` führt weder HTTP-Fehler noch CWV-Anteil; beides wäre eine neue Aggregation gewesen.

4. **`onpage_daily` hat keine `sitemaps`-Spalte.** Im Plan vorgesehen, aber ohne billige Quelle für „Anzahl aktiver Sitemaps pro Tag". Die Sitemap-Karte liest die Zahl live.

5. **`httpUnknown` ist als elfte Metrik dazugekommen.** Die Tabelle in Task C2 hatte sie vergessen, die OnPage-Kachel „Unbekannt" braucht sie — sonst hätte die Kachel `httpErrors` ins Chart gelegt und `httpUnknown` angezeigt.

6. **`onpage-trend` liefert Deltas erste-gegen-letzte Zeile im Fenster**, nicht gegen ein Vergleichsfenster: der Rollup reicht anfangs nicht weit genug zurück, und ein Delta gegen fehlende Tage wäre erfunden.

### Zusätzlich entstanden, weil der Plan sie vorausgesetzt hat

- **`app/components/app/ChartSeriesLegend.vue`** — §1 spricht von „Legend-Chips mit L/R", aber `AppPrototypeTrendChart` hat gar keine Legende; es beschriftet nur die beiden Achsen im SVG. Statt die auf sieben Seiten genutzte Komponente umzubauen, liegt die Legende jetzt auf Seitenebene. Sie markiert die ersten beiden Serien **mit Daten** als `L`/`R` — der Chart verwirft datenlose Serien vor der Achsenvergabe.
- **`app/composables/useChartMetricPreferences.ts`** — die Metrik-Persistenz war ~60 Zeilen Boilerplate in `index.vue` und hätte viermal kopiert werden müssen.
- **`app/composables/useSerpKpiCards.ts`** — dieselben neun KPIs auf SERP-Übersicht und Rankings-Liste; eine Definition statt zwei, die auseinanderdriften.

### Was beim Bauen aufgefallen ist

- **`getProjectOverview` ist serverseitig `Record<string, unknown>`.** `movers.ts` liest die zwei benötigten Felder deshalb über einen prüfenden Reader zurück, statt die Payload zu casten: eine kaputte Zeile kostet einen fehlenden Mover, ein blinder Cast einen Absturz auf dem sichtbarsten Board.
- **CWV mischt Einheiten:** `getLcpStatus` schwellt LCP in **Sekunden**, `getInpStatus` INP in **Millisekunden** (`server/services/cwv/report.ts`). Bestehende Konvention, hier nur dokumentiert.
- **`design/` ist in `.prettierignore` gelandet.** Prettier formatierte die geseedete Canvas-Datei und zerstörte dabei ihren State-Block — es ist generierte Ausgabe, kein zu formatierender Quelltext.
