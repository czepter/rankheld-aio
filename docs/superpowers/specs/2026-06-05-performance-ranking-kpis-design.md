# Performance Ranking KPIs — Design

Date: 2026-06-05

## Goal

Add ranking-visibility KPIs to the project Performance overview, each as a
toggleable chart series alongside the existing Klicks / Impressionen / CTR /
Position metrics:

1. **Keywords Top 1** — distinct keywords with daily position ≤ 1
2. **Keywords Top 3** — distinct keywords with daily position ≤ 3
3. **Keywords Top 10** — distinct keywords with daily position ≤ 10
4. **Pages Top 10** — distinct pages with daily position ≤ 10
5. **New keywords** — keywords first seen within the period

All derive from existing tables. **No DB migration. No new endpoint. No DB enums.**

## Non-goals (deferred)

- Total ranking keywords / total pages in results (coverage proxies)
- Pages Top 1 / Top 3 (blended page position is semantically murky)
- New pages (the `pages` table has no `first_seen_date` — would need a migration
  + backfill)

## Data semantics & caveats

GSC daily `position` is the **impression-weighted average** for an entity on a
day, and GSC **drops anonymized / low-impression rows**. Every count below is
"of what GSC reported," noisy at the long tail (Top 1 noisiest). This is an
accepted directional signal, documented for honesty — not a precise rank tracker.

Two distinct count definitions, intentionally different:

- **Chart series (per day):** distinct entities whose *that day's* position ≤ N.
  A daily state line.
- **KPI card number (whole period):** distinct entities that reached top-N on
  **at least one day** in the range (union over days). "Period reach."

`COUNT(DISTINCT …)` is required (not `COUNT(*)`) to dedupe an entity that appears
under multiple GSC properties on the same day.

## Architecture

### 1. Server — `server/api/projects/[cuid]/overview.get.ts`

Add three country-aware aggregations (use `gscDailyQuery` / `gscDailyPage` when
`country === "all"`, the `*Country` tables otherwise; same `propertyIds` / date
window already in the handler):

**Per-day series (for `trend[]`)** — group by `date`:

```sql
-- keywords
SELECT date,
  COUNT(DISTINCT query) FILTER (WHERE position <= 1)  AS keywordsTop1,
  COUNT(DISTINCT query) FILTER (WHERE position <= 3)  AS keywordsTop3,
  COUNT(DISTINCT query) FILTER (WHERE position <= 10) AS keywordsTop10
FROM gsc_daily_query WHERE … GROUP BY date

-- pages
SELECT date,
  COUNT(DISTINCT page_url) FILTER (WHERE position <= 10) AS pagesTop10
FROM gsc_daily_page WHERE … GROUP BY date

-- new keywords per day (event count)
SELECT first_seen_date AS date, COUNT(*) AS newKeywords
FROM keyword_queries
WHERE project_id = … AND first_seen_date BETWEEN since AND endDate
GROUP BY first_seen_date
```

Merge into each existing `trend[]` point by date (default missing days to 0):
`keywordsTop1`, `keywordsTop3`, `keywordsTop10`, `pagesTop10`, `newKeywords`.

**Period summary numbers + deltas** — same filters, no `GROUP BY date`:

- Top-N cards: `COUNT(DISTINCT query/page_url) FILTER (WHERE position <= N)` over
  the whole current range; delta = same count over the comparison range
  (`getProjectPerformanceComparisonDateRange`).
- New keywords card: `COUNT(*)` of `first_seen_date` within current range; delta
  vs comparison range.

Return these as new top-level response fields (e.g. `keywordsTop10Total`,
`keywordsTop10Delta`, …) following the existing `*Delta` naming.

`keyword_queries.first_seen_date` confirmed to exist
(`schema.postgres.ts:548`). Pages have only `last_seen_date` — hence New pages
is out of scope.

### 2. Shared — `shared/utils/project-performance-chart.ts`

- Extend `PERFORMANCE_CHART_METRICS` with the 5 new entries. Each metric gains a
  `chartType: "line" | "bar"` field (existing 4 = `"line"`, `newKeywords` =
  `"bar"`, top-N = `"line"`). Distinct colors per metric.
- Extend `PerformanceTrendPoint` with the 5 optional numeric fields.
- `getPerformanceTrendMetricValue` returns the matching field for each new key.
- `normalizePerformanceMetrics` / allowed-set / `togglePerformanceMetric` need
  **no logic change** — they derive from `PERFORMANCE_CHART_METRICS`, so the new
  keys are automatically valid and persistable via the existing user-property.

### 3. Chart — `app/components/app/PrototypeTrendChart.vue`

- The chart already self-normalizes each series independently and already
  renders a left axis (`series[0]`) + right axis (`series[1]`). Mixed unit
  scales do **not** flatten lines. No axis-math changes needed.
- Add a `<rect>` bar-rendering branch for `chartType: "bar"` series: bars
  self-scaled to their own max, x-positions aligned with the line sample points,
  thin width, drawn under the polylines.
- Bar series excluded from the secondary-axis label pick if it complicates the
  existing `series[1]` logic; keep label behavior as-is.

### 4. Page — `app/pages/project/[project]/index.vue`

- `performanceMetricCards` splits into two arrays: `coreMetricCards` (existing 4)
  and `rankingMetricCards` (the 5 new). Wire new cards to the same
  `toggleSelectedPerformanceMetric` / `isPerformanceMetricSelected` / accent
  color plumbing.
- Template: render **two card rows** — row 1 `grid-cols-4` (unchanged), row 2
  `grid-cols-5` for the ranking cards. Each card value/delta from the new
  overview summary fields, formatted via existing `formatInt` + delta helpers.
- `useProjectData` `ProjectOverviewData` type + `performanceSummary` extended to
  surface the new summary numbers and deltas to the cards.

### 5. i18n

Metric labels stay hardcoded German in the catalog, matching the current
`"Klicks"` / `"Impressionen"` pattern. No locale-file changes.

## Testing

Repo convention: colocated `*.test.ts` / `__tests__/`. Add:

- `overview.test.ts` — new per-day count aggregation + period summary/deltas,
  including multi-property `COUNT(DISTINCT)` dedupe and country filter path.
- `project-performance-chart` test — `getPerformanceTrendMetricValue` for the 5
  new keys; catalog includes them with correct `chartType`.
- Chart bar-points: builder produces aligned x-positions; bar branch renders for
  `newKeywords`.
- Page: `rankingMetricCards` list shape + toggle wiring.

## Files touched

- `server/api/projects/[cuid]/overview.get.ts` (+ `__tests__/overview.test.ts`)
- `shared/utils/project-performance-chart.ts` (+ test)
- `app/components/app/PrototypeTrendChart.vue`
- `app/pages/project/[project]/index.vue`
- `app/composables/useProjectData.ts` (type + summary passthrough)
