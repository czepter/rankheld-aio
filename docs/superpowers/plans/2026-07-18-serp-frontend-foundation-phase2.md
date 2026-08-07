# SERP Rank Tracker — Foundation + Phase 2 (Rank UI) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the standalone-valuable MVP slice of the SERP rank tracker frontend —
an upgraded rankings list, a keyword detail page with a real inverted rank-history
chart, live "measurement pending" via SSE, and the add-keyword dialog — on top of
the Phase 0/1 data/collection foundation already shipped (commit `4e22839`).

**Architecture:** Nuxt 4 app-router pages under `app/pages/project/[project]/`,
Vue 3 `<script setup>` components under `app/components/app/`, Nitro server routes
under `server/api/projects/[cuid]/`, Drizzle/Postgres reads via existing
`server/utils/serp-keywords.ts` helpers, SSE via the existing `useProjectEvents`/
`publishProjectEvent` channel. No new chart library — extends
`shared/utils/project-performance-chart.ts` (re-exported at
`app/utils/project-performance-chart.ts`) with a fixed-domain inverted metric.

**Tech Stack:** Nuxt 4, Vue 3 `<script setup>`, TypeScript, Drizzle ORM, Postgres/
TimescaleDB, Vitest, Redis pub/sub (SSE), h3/Nitro.

## Global Constraints

- **Cache-key discipline:** every new `useAsyncData` key that depends on a filter
  (device/location/date range/group) MUST embed that filter in the key string —
  the "query-filter trap" documented in `useProjectData.ts:363-368`. A
  filter-independent key lets one filter's fetch serve stale data under another.
- **i18n:** all new UI strings go into a new `serp` namespace in
  `i18n/locales/{de,en}.ts` (de is default). Do not touch existing hardcoded
  strings in `rankings/index.vue` / `settings/serp-tracking.vue` beyond what each
  task explicitly replaces — no unrelated refactor.
- **No new chart framework.** Chart changes are additive/opt-in on
  `shared/utils/project-performance-chart.ts` — existing GSC dashboard behavior
  (auto-scaled `position` metric) must not change.
- **Component test convention:** this repo's Vue component tests are
  `readFileSync` + string/regex assertions against the component source (see
  `app/components/app/MetricCard.test.ts`, `PrototypeDataTable.test.ts`) — there is
  no `@vue/test-utils` mounting in this codebase. Follow that convention for every
  new component test in this plan; do not introduce a mounting-based test harness.
- **Auth/lookup pattern:** every new project-scoped endpoint uses the exact
  session + project lookup block from `server/api/projects/[cuid]/rankings.get.ts`
  (better-auth session → 401, `projects` row by `cuid`+`userId` → 404).
- **Derive-on-read, no new hypertable:** this plan touches no new SQL tables.
  Detail/history/snapshot all read the existing `serp_rankings`/`serp_keywords`/
  `tracked_keywords`/`keyword_search_volume` tables.

**Explicitly out of scope for this plan** (tracked in the frontend design doc,
`docs/superpowers/specs/2026-07-18-serp-rank-tracker-frontend-complete-design.md`
§9, deferred to later plans): competitors (3a), share of voice (3b), geo (4),
alerts/cost-meter (5), blended-view/intent/cannibalization (6), the additive GSC×SERP
dashboard KPI row (§4 of that doc — needs the gapped-line chart capability, which
this plan does **not** build because nothing in Foundation+Phase 2 consumes it).

---

## File Structure

| File                                                               | Status | Responsibility                                                                                 |
| ------------------------------------------------------------------ | ------ | ---------------------------------------------------------------------------------------------- |
| `shared/utils/project-performance-chart.ts`                        | modify | add `exactRank` metric + fixed 1–100 inverted domain override                                  |
| `app/components/app/PrototypeTrendChart.vue`                       | modify | wire `exactRank` into the existing inverted-metric branch + fixed-domain option                |
| `shared/types/serp-rankings.ts`                                    | modify | add `KeywordRankingDetail`, `RankHistoryPoint`, `SerpSnapshot` DTOs                            |
| `server/api/projects/[cuid]/tracked-keywords/[id].get.ts`          | create | keyword detail aggregate                                                                       |
| `server/api/projects/[cuid]/tracked-keywords/[id]/history.get.ts`  | create | rank + GSC-clicks history series                                                               |
| `server/api/projects/[cuid]/tracked-keywords/[id]/snapshot.get.ts` | create | latest top-100 snapshot                                                                        |
| `server/utils/serp-keywords.ts`                                    | modify | add `getTrackedKeywordDetail`, `getTrackedKeywordHistory`, `getTrackedKeywordSnapshot` helpers |
| `shared/types/events.ts`                                           | modify | add `SerpMeasurementCompleteEvent`                                                             |
| `server/utils/events.ts`                                           | modify | add `createSerpMeasurementCompleteEvent` factory                                               |
| `server/api/serp/postback/[secret].post.ts`                        | modify | publish the new event to every project tracking the measured unit                              |
| `app/composables/useKeywordRankings.ts`                            | create | `useKeywordRankings` + `useKeywordRankingDetail` composables                                   |
| `i18n/locales/de.ts`, `i18n/locales/en.ts`                         | modify | add `serp` namespace                                                                           |
| `app/components/app/RankDeltaCell.vue`                             | create | colored Δ cell                                                                                 |
| `app/components/app/SearchVolumeCell.vue`                          | create | volume number + sparkline                                                                      |
| `app/components/app/SerpFeatureBadge.vue`                          | create | feature chip                                                                                   |
| `app/components/app/SerpSnapshotList.vue`                          | create | top-100 list, own-domain highlight                                                             |
| `app/components/app/TrackKeywordDialog.vue`                        | create | add-keyword slide-over                                                                         |
| `app/pages/project/[project]/rankings/index.vue`                   | modify | clickable rows, bucket bar, real toolbar, new cells                                            |
| `app/pages/project/[project]/rankings/[keyword].vue`               | create | keyword detail page                                                                            |
| `app/pages/project/[project]/settings/serp-tracking.vue`           | modify | SSE-driven pending state instead of static refresh-only                                        |

---

### Task 1: Chart engine — fixed 1–100 inverted domain for `exactRank`

**Files:**

- Modify: `shared/utils/project-performance-chart.ts:157-163` (type), `:677-686`
  (`chartValueDomain`), `:15-100` area (`PERFORMANCE_CHART_METRICS` array),
  `:729-751` (`getPerformanceTrendMetricValue`)
- Modify: `shared/utils/project-performance-chart.ts` — `PerformanceTrendPoint` type
  (find the type block right after `PERFORMANCE_CHART_METRICS`, alongside the
  existing `clicks`/`impressions`/`position` fields)
- Test: `app/utils/__tests__/project-performance-chart.test.ts`

**Interfaces:**

- Produces: `PerformanceChartPointOptions` gains optional `minValue?: number`,
  `maxValue?: number`. `chartValueDomain(values, { inverted?, minValue?, maxValue?
})` returns the override when both are provided, else existing auto-scale
  behavior (unchanged when omitted — GSC `position` metric keeps auto-scaling).
  New metric key `"exactRank"` added to `PerformanceChartMetric` union.
  `PerformanceTrendPoint.exactRank?: number` field added.
- Consumes: nothing new from other tasks.

- [ ] **Step 1: Write the failing test**

Add to `app/utils/__tests__/project-performance-chart.test.ts`:

```ts
it("fixes the exactRank domain at 1-100 regardless of data range", async () => {
  const modulePath = "../project-performance-chart";
  const chartUtils = await import(modulePath).catch(() => null);
  expect(chartUtils).not.toBeNull();
  if (!chartUtils) return;

  const options = {
    width: 920,
    padding: 54,
    top: 42,
    bottom: 230,
    inverted: true,
    minValue: 1,
    maxValue: 100,
  };

  // Two values (4 and 6) that would otherwise auto-scale to a tight 4-6 domain.
  const tight = chartUtils.buildPerformanceChartPointCoordinates(
    [4, 6],
    options,
  );
  // With a fixed 1-100 domain, rank 4 and rank 6 must sit close to the top
  // (low pixel y, since inverted+top-is-best), not spread across the chart.
  const plotHeight = options.bottom - options.top;
  expect(tight[0]!.y).toBeLessThan(options.top + plotHeight * 0.1);
  expect(tight[1]!.y).toBeLessThan(options.top + plotHeight * 0.1);

  // Without the fixed domain, the same two values auto-scale and spread out.
  const auto = chartUtils.buildPerformanceChartPointCoordinates([4, 6], {
    ...options,
    minValue: undefined,
    maxValue: undefined,
  });
  expect(auto[1]!.y - auto[0]!.y).not.toBeCloseTo(tight[1]!.y - tight[0]!.y, 1);
});

it("exposes exactRank as a chart metric with a getter", async () => {
  const modulePath = "../project-performance-chart";
  const chartUtils = await import(modulePath).catch(() => null);
  expect(chartUtils).not.toBeNull();
  if (!chartUtils) return;

  expect(
    chartUtils.PERFORMANCE_CHART_METRICS.some(
      (m: { key: string }) => m.key === "exactRank",
    ),
  ).toBe(true);

  expect(
    chartUtils.getPerformanceTrendMetricValue(
      { date: "2026-07-01", clicks: 0, exactRank: 7 },
      "exactRank",
    ),
  ).toBe(7);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/utils/__tests__/project-performance-chart.test.ts`
Expected: FAIL — `exactRank` metric not found / `minValue`/`maxValue` ignored so
both coordinate sets scale identically.

- [ ] **Step 3: Write minimal implementation**

In `shared/utils/project-performance-chart.ts`:

Update the options type (replace the block at `:157-163`):

```ts
export type PerformanceChartPointOptions = {
  width: number;
  padding: number;
  top: number;
  bottom: number;
  inverted?: boolean;
  minValue?: number;
  maxValue?: number;
};
```

Update `chartValueDomain` (replace `:677-686`):

```ts
function chartValueDomain(
  values: readonly number[],
  options: { inverted?: boolean; minValue?: number; maxValue?: number } = {},
) {
  if (
    typeof options.minValue === "number" &&
    typeof options.maxValue === "number"
  ) {
    return { minValue: options.minValue, maxValue: options.maxValue };
  }
  const baseline = options.inverted ? 1 : 0;
  return {
    minValue: Math.min(baseline, ...values),
    maxValue: Math.max(baseline, ...values),
  };
}
```

Thread the override through both call sites that build `chartValueDomain` (in
`buildPerformanceChartPointCoordinates` and `buildPerformanceChartTrendLine`) by
passing `minValue: options.minValue, maxValue: options.maxValue` alongside the
existing `inverted: options.inverted` argument at each `chartValueDomain(...)` call.

Add the metric entry to `PERFORMANCE_CHART_METRICS` (append before the closing
`] as const;`):

```ts
  {
    key: "exactRank",
    label: "Exakter Rang",
    chartLabel: "Rang",
    color: "#0f9d8c",
    chartType: "line",
  },
```

Add the field to `PerformanceTrendPoint` (find the type definition — it sits
right after the `PERFORMANCE_CHART_METRICS` array/`PerformanceChartMetric` type —
add `exactRank?: number;` alongside the other optional metric fields such as
`impressions?: number`).

Add the getter branch in `getPerformanceTrendMetricValue` (insert before the final
`return finiteOrNull(point.clicks);` fallback at `:748-750`):

```ts
if (metric === "exactRank") return finiteOrNull(point.exactRank);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/utils/__tests__/project-performance-chart.test.ts`
Expected: PASS, and the full existing suite in that file still passes (confirms
the `position` metric's auto-scale behavior is untouched since it never sets
`minValue`/`maxValue`).

- [ ] **Step 5: Commit**

```bash
git add shared/utils/project-performance-chart.ts app/utils/__tests__/project-performance-chart.test.ts
git commit -m "feat(chart): add fixed 1-100 inverted domain for exact SERP rank"
```

---

### Task 2: Chart component — wire `exactRank` into inversion + fixed domain

**Files:**

- Modify: `app/components/app/PrototypeTrendChart.vue:277-332` (the `series`
  computed)
- Test: `app/components/app/PrototypeTrendChart.test.ts` (create — no test file
  exists yet for this component; follow the `readFileSync` convention)

**Interfaces:**

- Consumes: `PerformanceChartPointOptions.minValue`/`maxValue` (Task 1).
- Produces: nothing new consumed by later tasks (Task 15's detail page just
  passes `selectedMetrics: ["exactRank"]` as a plain prop — no new export needed).

- [ ] **Step 1: Write the failing test**

Create `app/components/app/PrototypeTrendChart.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "PrototypeTrendChart.vue");

describe("PrototypeTrendChart exactRank handling", () => {
  it("inverts exactRank the same way as position", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain(
      'metric.key === "position" || metric.key === "exactRank"',
    );
  });

  it("fixes the exactRank domain at 1-100", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toMatch(/exactRank[\s\S]{0,80}minValue:\s*1/);
    expect(source).toMatch(/exactRank[\s\S]{0,120}maxValue:\s*100/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/components/app/PrototypeTrendChart.test.ts`
Expected: FAIL — component source doesn't contain either pattern yet.

- [ ] **Step 3: Write minimal implementation**

In `app/components/app/PrototypeTrendChart.vue`, inside the `series` computed
(around line 277), replace:

```ts
const inverted = metric.key === "position";
```

with:

```ts
const inverted = metric.key === "position" || metric.key === "exactRank";
const fixedDomain =
  metric.key === "exactRank" ? { minValue: 1, maxValue: 100 } : {};
```

Then add `...fixedDomain` to the options object literal passed to each of the
four builder calls in that same computed (`buildPerformanceChartPointCoordinates`,
`buildPerformanceChartPoints`, `buildPerformanceChartTrendLine`,
`buildPerformanceChartYAxisTicks`) — e.g. the first call becomes:

```ts
const coordinates = buildPerformanceChartPointCoordinates(values, {
  width: chartWidth.value,
  padding,
  top: chartTop,
  bottom: chartBottom,
  inverted,
  ...fixedDomain,
});
```

Apply the same `...fixedDomain` spread to the `points`, `trendPoints`, and
`yAxisTicks` builder-option objects in the same computed block.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/components/app/PrototypeTrendChart.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/components/app/PrototypeTrendChart.vue app/components/app/PrototypeTrendChart.test.ts
git commit -m "feat(chart): render exactRank on a fixed inverted 1-100 axis"
```

---

### Task 3: Shared DTOs for detail, history, snapshot

**Files:**

- Modify: `shared/types/serp-rankings.ts`
- Test: `shared/types/__tests__/serp-rankings.test.ts` (create)

**Interfaces:**

- Produces: `KeywordRankingDetail`, `RankHistoryPoint`, `SerpSnapshot`,
  `SerpSnapshotItem` types, used by Tasks 4–6 (server) and Tasks 8, 15 (frontend).

- [ ] **Step 1: Write the failing test**

Create `shared/types/__tests__/serp-rankings.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type {
  KeywordRankingDetail,
  RankHistoryPoint,
  SerpSnapshot,
} from "../serp-rankings";

describe("serp-rankings detail DTOs", () => {
  it("shapes a KeywordRankingDetail", () => {
    const detail: KeywordRankingDetail = {
      id: "kw_123",
      keyword: "seo tool",
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
      targetPageUrl: null,
      position: 4,
      bestPosition: 3,
      worstPosition: 9,
      avgPosition: 5.2,
      change: 2,
      features: ["featured_snippet"],
      searchVolume: 1200,
      gscAvgPosition: null,
      gscClicks: null,
      gscClicksChangePercent: null,
      lastMeasuredAt: "2026-07-18T06:00:00.000Z",
      pending: false,
    };
    expect(detail.id).toBe("kw_123");
  });

  it("shapes a RankHistoryPoint with nullable gsc fields (gap = null, never 0)", () => {
    const point: RankHistoryPoint = {
      date: "2026-07-01",
      exactRank: 5,
      gscClicks: null,
    };
    expect(point.gscClicks).toBeNull();
  });

  it("shapes a SerpSnapshot with an ownRank marker", () => {
    const snapshot: SerpSnapshot = {
      measuredAt: "2026-07-18T06:00:00.000Z",
      ownDomain: "acme.de",
      ownRank: 4,
      items: [{ rank: 1, url: "https://x.de", domain: "x.de", title: "X" }],
      features: ["people_also_ask"],
    };
    expect(snapshot.items[0]!.rank).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run shared/types/__tests__/serp-rankings.test.ts`
Expected: FAIL — TypeScript compile error, types don't exist yet.

- [ ] **Step 3: Write minimal implementation**

Append to `shared/types/serp-rankings.ts`:

```ts
export type KeywordRankingDetail = {
  id: string;
  keyword: string;
  device: SerpKeywordDevice;
  locationCode: number;
  languageCode: string;
  targetPageUrl: string | null;
  /** current exact rank, null if not in top-100 or not yet measured. */
  position: number | null;
  bestPosition: number | null;
  worstPosition: number | null;
  avgPosition: number | null;
  change: number | null;
  features: SerpFeatureFlag[];
  searchVolume: number | null;
  /** GSC average position for the matching normalized query, null if no GSC match. */
  gscAvgPosition: number | null;
  /** GSC clicks over the last 28 days, null if no GSC match. */
  gscClicks: number | null;
  gscClicksChangePercent: number | null;
  lastMeasuredAt: string | null;
  pending: boolean;
};

export type RankHistoryPoint = {
  date: string;
  /** null on days with no measurement (should not happen once tracking starts). */
  exactRank: number | null;
  /** null on days with no GSC data — never 0, so charts must not interpolate. */
  gscClicks: number | null;
};

export type RankHistoryResponse = {
  history: RankHistoryPoint[];
};

export type SerpSnapshot = {
  measuredAt: string;
  ownDomain: string;
  ownRank: number | null;
  items: SerpResultItem[];
  features: SerpFeatureFlag[];
};
```

Note `SerpKeywordDevice` and `SerpFeatureFlag`/`SerpResultItem` are already
imported/declared at the top of this file (see existing imports) — no new import
needed.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run shared/types/__tests__/serp-rankings.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/types/serp-rankings.ts shared/types/__tests__/serp-rankings.test.ts
git commit -m "feat(serp): add detail/history/snapshot DTOs"
```

---

### Task 4: Server helper + endpoint — keyword detail

**Files:**

- Modify: `server/utils/serp-keywords.ts` (add `getTrackedKeywordDetail`)
- Create: `server/api/projects/[cuid]/tracked-keywords/[id].get.ts`
- Test: `server/utils/__tests__/serp-keywords-detail.test.ts`

**Interfaces:**

- Consumes: `ownRankForDomain` (`server/workers/lib/serp/dataforseo.ts`),
  `projectDomain`, `DEFAULT_SERP_LOCATION_CODE`/`DEFAULT_SERP_LANGUAGE` (all
  already in `serp-keywords.ts`), schema tables `trackedKeywords`, `serpKeywords`,
  `serpRankings`, `keywordSearchVolume`, `keywordQueries`, `gscDailyQuery`
  (`server/db/schema.postgres.ts`).
- Produces: `getTrackedKeywordDetail(projectId: number, domain: string,
trackedKeywordCuid: string): Promise<KeywordRankingDetail | null>` — consumed
  directly by the new endpoint (Task 4) and indirectly documents the join shape
  Task 5/6 helpers reuse.

- [ ] **Step 1: Write the failing test**

Create `server/utils/__tests__/serp-keywords-detail.test.ts`. This is a pure-logic
test against an in-memory row set — mirror the style of
`server/workers/lib/serp/__tests__/dataforseo.test.ts` (pure functions, no DB). We
test the position/best/worst/avg aggregation logic in isolation by extracting it
into a small pure helper `aggregateRankHistory`, exported alongside
`getTrackedKeywordDetail`:

```ts
import { describe, expect, it } from "vitest";
import { aggregateRankHistory } from "../serp-keywords";

describe("aggregateRankHistory", () => {
  it("computes best/worst/avg/current/change from ranked days, ignoring unranked days", () => {
    const rows = [
      { date: "2026-07-16", rank: 6 },
      { date: "2026-07-17", rank: null },
      { date: "2026-07-18", rank: 4 },
    ];
    const result = aggregateRankHistory(rows);
    expect(result.bestPosition).toBe(4);
    expect(result.worstPosition).toBe(6);
    expect(result.avgPosition).toBe(5);
    expect(result.current).toBe(4);
    expect(result.change).toBe(2); // 6 -> 4 is an improvement of +2
  });

  it("returns nulls when no day has a rank yet", () => {
    const result = aggregateRankHistory([{ date: "2026-07-18", rank: null }]);
    expect(result.bestPosition).toBeNull();
    expect(result.worstPosition).toBeNull();
    expect(result.avgPosition).toBeNull();
    expect(result.current).toBeNull();
    expect(result.change).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/__tests__/serp-keywords-detail.test.ts`
Expected: FAIL — `aggregateRankHistory` not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `server/utils/serp-keywords.ts` (near the other pure helpers, before
`listTrackedKeywordDtos`):

```ts
export type RankHistoryRow = { date: string; rank: number | null };

export function aggregateRankHistory(rows: readonly RankHistoryRow[]) {
  const ranked = rows.filter(
    (r): r is { date: string; rank: number } => typeof r.rank === "number",
  );
  if (ranked.length === 0) {
    return {
      bestPosition: null,
      worstPosition: null,
      avgPosition: null,
      current: null,
      change: null,
    };
  }

  const sorted = [...ranked].sort((a, b) => a.date.localeCompare(b.date));
  const current = sorted[sorted.length - 1]!.rank;
  const previous = sorted.length > 1 ? sorted[sorted.length - 2]!.rank : null;

  return {
    bestPosition: Math.min(...ranked.map((r) => r.rank)),
    worstPosition: Math.max(...ranked.map((r) => r.rank)),
    avgPosition:
      Math.round(
        (ranked.reduce((sum, r) => sum + r.rank, 0) / ranked.length) * 100,
      ) / 100,
    current,
    change: previous !== null ? previous - current : null,
  };
}

/**
 * Detail aggregate for one tracked keyword: rank stats over the last 90 days
 * plus a best-effort GSC overlay (matched by normalized keyword text — no join
 * table, since GSC coverage of a tracked keyword is incidental, not guaranteed).
 */
export async function getTrackedKeywordDetail(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
): Promise<KeywordRankingDetail | null> {
  const [tracked] = await db
    .select()
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.cuid, trackedKeywordCuid),
      ),
    )
    .limit(1);
  if (!tracked) return null;

  const [unit] = await db
    .select()
    .from(serpKeywords)
    .where(eq(serpKeywords.id, tracked.serpKeywordId))
    .limit(1);
  if (!unit) return null;

  const rankingRows = await db
    .select()
    .from(serpRankings)
    .where(eq(serpRankings.serpKeywordId, unit.id))
    .orderBy(desc(serpRankings.date))
    .limit(90);

  const historyRows: RankHistoryRow[] = rankingRows.map((row) => ({
    date: row.date,
    rank: ownRankForDomain(toItems(row.items), domain),
  }));
  const agg = aggregateRankHistory(historyRows);
  const latest = rankingRows[0];

  const [volume] = await db
    .select()
    .from(keywordSearchVolume)
    .where(
      and(
        eq(keywordSearchVolume.normalizedKeyword, unit.normalizedKeyword),
        eq(keywordSearchVolume.locationCode, unit.locationCode),
        eq(keywordSearchVolume.languageCode, unit.languageCode),
      ),
    )
    .limit(1);

  // Best-effort GSC overlay: match by normalized keyword text within this project.
  const [keywordQuery] = await db
    .select()
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, projectId),
        eq(keywordQueries.normalizedQuery, unit.normalizedKeyword),
      ),
    )
    .limit(1);

  let gscAvgPosition: number | null = null;
  let gscClicks: number | null = null;
  let gscClicksChangePercent: number | null = null;
  if (keywordQuery) {
    const since28 = new Date();
    since28.setUTCDate(since28.getUTCDate() - 28);
    const since56 = new Date();
    since56.setUTCDate(since56.getUTCDate() - 56);

    const recentRows = await db
      .select()
      .from(gscDailyQuery)
      .where(
        and(
          eq(gscDailyQuery.query, keywordQuery.query),
          gte(gscDailyQuery.date, since28.toISOString().slice(0, 10)),
        ),
      );
    const priorRows = await db
      .select()
      .from(gscDailyQuery)
      .where(
        and(
          eq(gscDailyQuery.query, keywordQuery.query),
          gte(gscDailyQuery.date, since56.toISOString().slice(0, 10)),
          lt(gscDailyQuery.date, since28.toISOString().slice(0, 10)),
        ),
      );

    if (recentRows.length > 0) {
      gscClicks = recentRows.reduce((sum, r) => sum + r.clicks, 0);
      const weightedPosition = recentRows.reduce(
        (sum, r) => sum + r.position * Math.max(r.impressions, 1),
        0,
      );
      const totalImpressions = recentRows.reduce(
        (sum, r) => sum + Math.max(r.impressions, 1),
        0,
      );
      gscAvgPosition =
        Math.round((weightedPosition / totalImpressions) * 100) / 100;
    }
    const priorClicks = priorRows.reduce((sum, r) => sum + r.clicks, 0);
    if (priorClicks > 0 && gscClicks !== null) {
      gscClicksChangePercent =
        Math.round(((gscClicks - priorClicks) / priorClicks) * 1000) / 10;
    }
  }

  return {
    id: tracked.cuid,
    keyword: tracked.keyword,
    device: (unit.device === "mobile"
      ? "mobile"
      : "desktop") as SerpKeywordDevice,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
    targetPageUrl: tracked.targetPageUrl ?? null,
    position: agg.current,
    bestPosition: agg.bestPosition,
    worstPosition: agg.worstPosition,
    avgPosition: agg.avgPosition,
    change: agg.change,
    features: latest ? toFeatures(latest.features) : [],
    searchVolume: volume?.searchVolume ?? null,
    gscAvgPosition,
    gscClicks,
    gscClicksChangePercent,
    lastMeasuredAt: latest ? latest.fetchedAt.toISOString() : null,
    pending: !latest,
  };
}
```

Add the necessary imports at the top of `server/utils/serp-keywords.ts`:
`gte`, `lt` from `drizzle-orm` (alongside the existing `and, desc, eq, inArray`),
`keywordQueries`, `gscDailyQuery` from `#server/db/schema.postgres`, and
`KeywordRankingDetail` from `~~/shared/types/serp-rankings`.

Create `server/api/projects/[cuid]/tracked-keywords/[id].get.ts`:

```ts
import { defineEventHandler } from "h3";
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import {
  getTrackedKeywordDetail,
  projectDomain,
} from "#server/utils/serp-keywords";
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";

export default defineEventHandler(
  async (event): Promise<KeywordRankingDetail> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid, id } = getRouterParams(event);
    const [project] = await db
      .select({ id: projects.id, rootUrl: projects.rootUrl })
      .from(projects)
      .where(
        and(
          eq(projects.cuid, cuid as string),
          eq(projects.userId, session.user.id),
        ),
      )
      .limit(1);
    if (!project) throw createError({ statusCode: 404 });

    const detail = await getTrackedKeywordDetail(
      project.id,
      projectDomain(project.rootUrl),
      id as string,
    );
    if (!detail) throw createError({ statusCode: 404 });

    return detail;
  },
);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/utils/__tests__/serp-keywords-detail.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/utils/serp-keywords.ts server/api/projects/[cuid]/tracked-keywords/[id].get.ts server/utils/__tests__/serp-keywords-detail.test.ts
git commit -m "feat(serp): add keyword detail endpoint with best-effort GSC overlay"
```

---

### Task 5: Server endpoint — rank + GSC-clicks history

**Files:**

- Modify: `server/utils/serp-keywords.ts` (add `getTrackedKeywordHistory`)
- Create: `server/api/projects/[cuid]/tracked-keywords/[id]/history.get.ts`
- Test: `server/utils/__tests__/serp-keywords-history.test.ts`

**Interfaces:**

- Consumes: `aggregateRankHistory`'s row-mapping approach from Task 4 (same
  `ownRankForDomain` per-day derivation), `trackedKeywords`/`serpKeywords`/
  `serpRankings`/`gscDailyQuery` tables.
- Produces: `getTrackedKeywordHistory(projectId, domain, trackedKeywordCuid, days:
number): Promise<RankHistoryPoint[] | null>` — consumed by Task 15 (detail page).

- [ ] **Step 1: Write the failing test**

Create `server/utils/__tests__/serp-keywords-history.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { mergeRankAndClicksByDate } from "../serp-keywords";

describe("mergeRankAndClicksByDate", () => {
  it("left-joins GSC clicks onto every SERP-measured day, gaps stay null not 0", () => {
    const rankDays = [
      { date: "2026-07-16", rank: 6 },
      { date: "2026-07-17", rank: 5 },
    ];
    const clicksByDate = new Map([["2026-07-16", 12]]);

    const merged = mergeRankAndClicksByDate(rankDays, clicksByDate);

    expect(merged).toEqual([
      { date: "2026-07-16", exactRank: 6, gscClicks: 12 },
      { date: "2026-07-17", exactRank: 5, gscClicks: null },
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/__tests__/serp-keywords-history.test.ts`
Expected: FAIL — `mergeRankAndClicksByDate` not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `server/utils/serp-keywords.ts`:

```ts
export function mergeRankAndClicksByDate(
  rankDays: readonly { date: string; rank: number | null }[],
  clicksByDate: ReadonlyMap<string, number>,
): RankHistoryPoint[] {
  return rankDays.map((day) => ({
    date: day.date,
    exactRank: day.rank,
    gscClicks: clicksByDate.has(day.date) ? clicksByDate.get(day.date)! : null,
  }));
}

/**
 * Rank history for the chart: SERP is the backbone (every measured day gets a
 * point), GSC clicks are left-joined by date and left `null` (never 0) on days
 * GSC reported nothing — the chart must not interpolate across those gaps.
 */
export async function getTrackedKeywordHistory(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
  days: number,
): Promise<RankHistoryPoint[] | null> {
  const [tracked] = await db
    .select()
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.cuid, trackedKeywordCuid),
      ),
    )
    .limit(1);
  if (!tracked) return null;

  const [unit] = await db
    .select()
    .from(serpKeywords)
    .where(eq(serpKeywords.id, tracked.serpKeywordId))
    .limit(1);
  if (!unit) return null;

  const since = new Date();
  since.setUTCDate(since.getUTCDate() - days);
  const sinceIso = since.toISOString().slice(0, 10);

  const rankingRows = await db
    .select()
    .from(serpRankings)
    .where(
      and(
        eq(serpRankings.serpKeywordId, unit.id),
        gte(serpRankings.date, sinceIso),
      ),
    )
    .orderBy(serpRankings.date);

  const rankDays = rankingRows.map((row) => ({
    date: row.date,
    rank: ownRankForDomain(toItems(row.items), domain),
  }));

  const [keywordQuery] = await db
    .select()
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, projectId),
        eq(keywordQueries.normalizedQuery, unit.normalizedKeyword),
      ),
    )
    .limit(1);

  const clicksByDate = new Map<string, number>();
  if (keywordQuery) {
    const clickRows = await db
      .select()
      .from(gscDailyQuery)
      .where(
        and(
          eq(gscDailyQuery.query, keywordQuery.query),
          gte(gscDailyQuery.date, sinceIso),
        ),
      );
    for (const row of clickRows) {
      clicksByDate.set(
        row.date,
        (clicksByDate.get(row.date) ?? 0) + row.clicks,
      );
    }
  }

  return mergeRankAndClicksByDate(rankDays, clicksByDate);
}
```

Add `RankHistoryPoint` to the `~~/shared/types/serp-rankings` import at the top of
`server/utils/serp-keywords.ts`.

Create `server/api/projects/[cuid]/tracked-keywords/[id]/history.get.ts`:

```ts
import { defineEventHandler, getQuery } from "h3";
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import {
  getTrackedKeywordHistory,
  projectDomain,
} from "#server/utils/serp-keywords";
import type { RankHistoryResponse } from "~~/shared/types/serp-rankings";

export default defineEventHandler(
  async (event): Promise<RankHistoryResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid, id } = getRouterParams(event);
    const { range } = getQuery(event);
    const days = range === "7d" ? 7 : range === "1y" ? 365 : 90;

    const [project] = await db
      .select({ id: projects.id, rootUrl: projects.rootUrl })
      .from(projects)
      .where(
        and(
          eq(projects.cuid, cuid as string),
          eq(projects.userId, session.user.id),
        ),
      )
      .limit(1);
    if (!project) throw createError({ statusCode: 404 });

    const history = await getTrackedKeywordHistory(
      project.id,
      projectDomain(project.rootUrl),
      id as string,
      days,
    );
    if (!history) throw createError({ statusCode: 404 });

    return { history };
  },
);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/utils/__tests__/serp-keywords-history.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/utils/serp-keywords.ts "server/api/projects/[cuid]/tracked-keywords/[id]/history.get.ts" server/utils/__tests__/serp-keywords-history.test.ts
git commit -m "feat(serp): add rank/GSC-clicks history endpoint (SERP backbone, GSC gapped)"
```

---

### Task 6: Server endpoint — SERP snapshot (top-100)

**Files:**

- Modify: `server/utils/serp-keywords.ts` (add `getTrackedKeywordSnapshot`)
- Create: `server/api/projects/[cuid]/tracked-keywords/[id]/snapshot.get.ts`
- Test: `server/utils/__tests__/serp-keywords-snapshot.test.ts`

**Interfaces:**

- Consumes: `ownRankForDomain`, `toItems`/`toFeatures` (already private in
  `serp-keywords.ts` — reused as-is, no signature change).
- Produces: `getTrackedKeywordSnapshot(projectId, domain, trackedKeywordCuid):
Promise<SerpSnapshot | null>` — consumed by Task 15 (`SerpSnapshotList`).

- [ ] **Step 1: Write the failing test**

Create `server/utils/__tests__/serp-keywords-snapshot.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildSnapshotFromRanking } from "../serp-keywords";

describe("buildSnapshotFromRanking", () => {
  it("marks the own rank and passes through items/features", () => {
    const snapshot = buildSnapshotFromRanking(
      {
        items: [
          { rank: 1, url: "https://x.de", domain: "x.de", title: "X" },
          { rank: 4, url: "https://acme.de/a", domain: "acme.de", title: "A" },
        ],
        features: ["people_also_ask"],
        fetchedAt: new Date("2026-07-18T06:00:00.000Z"),
      },
      "acme.de",
    );

    expect(snapshot.ownRank).toBe(4);
    expect(snapshot.ownDomain).toBe("acme.de");
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.features).toEqual(["people_also_ask"]);
    expect(snapshot.measuredAt).toBe("2026-07-18T06:00:00.000Z");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/__tests__/serp-keywords-snapshot.test.ts`
Expected: FAIL — `buildSnapshotFromRanking` not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `server/utils/serp-keywords.ts`:

```ts
export function buildSnapshotFromRanking(
  ranking: { items: unknown; features: unknown; fetchedAt: Date },
  domain: string,
): SerpSnapshot {
  const items = toItems(ranking.items);
  return {
    measuredAt: ranking.fetchedAt.toISOString(),
    ownDomain: domain,
    ownRank: ownRankForDomain(items, domain),
    items,
    features: toFeatures(ranking.features),
  };
}

export async function getTrackedKeywordSnapshot(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
): Promise<SerpSnapshot | null> {
  const [tracked] = await db
    .select()
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.cuid, trackedKeywordCuid),
      ),
    )
    .limit(1);
  if (!tracked) return null;

  const [latest] = await db
    .select()
    .from(serpRankings)
    .where(eq(serpRankings.serpKeywordId, tracked.serpKeywordId))
    .orderBy(desc(serpRankings.date))
    .limit(1);
  if (!latest) return null;

  return buildSnapshotFromRanking(latest, domain);
}
```

Add `SerpSnapshot` to the `~~/shared/types/serp-rankings` import.

Create `server/api/projects/[cuid]/tracked-keywords/[id]/snapshot.get.ts`:

```ts
import { defineEventHandler } from "h3";
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import {
  getTrackedKeywordSnapshot,
  projectDomain,
} from "#server/utils/serp-keywords";
import type { SerpSnapshot } from "~~/shared/types/serp-rankings";

export default defineEventHandler(async (event): Promise<SerpSnapshot> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, id } = getRouterParams(event);
  const [project] = await db
    .select({ id: projects.id, rootUrl: projects.rootUrl })
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user.id),
      ),
    )
    .limit(1);
  if (!project) throw createError({ statusCode: 404 });

  const snapshot = await getTrackedKeywordSnapshot(
    project.id,
    projectDomain(project.rootUrl),
    id as string,
  );
  if (!snapshot) throw createError({ statusCode: 404 });

  return snapshot;
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/utils/__tests__/serp-keywords-snapshot.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/utils/serp-keywords.ts "server/api/projects/[cuid]/tracked-keywords/[id]/snapshot.get.ts" server/utils/__tests__/serp-keywords-snapshot.test.ts
git commit -m "feat(serp): add SERP snapshot (top-100) endpoint"
```

---

### Task 7: SSE — `serp-measurement-complete` event

**Files:**

- Modify: `shared/types/events.ts`
- Modify: `server/utils/events.ts`
- Modify: `server/api/serp/postback/[secret].post.ts`
- Test: `server/utils/__tests__/events-serp.test.ts`

**Interfaces:**

- Produces: `SerpMeasurementCompleteEvent` type, `createSerpMeasurementCompleteEvent
(serpKeywordId: number, date: string): ProjectEvent` factory — consumed by Task
  17 (`serp-tracking.vue` SSE wiring) via the generic `useProjectEvents` stream.

- [ ] **Step 1: Write the failing test**

Create `server/utils/__tests__/events-serp.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { createSerpMeasurementCompleteEvent } from "../events";

describe("createSerpMeasurementCompleteEvent", () => {
  it("builds a typed event with the measured unit and date", () => {
    const event = createSerpMeasurementCompleteEvent(42, "2026-07-18");
    expect(event.type).toBe("serp-measurement-complete");
    expect(event.metadata).toEqual({
      serp_keyword_id: 42,
      date: "2026-07-18",
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/__tests__/events-serp.test.ts`
Expected: FAIL — `createSerpMeasurementCompleteEvent` not exported.

- [ ] **Step 3: Write minimal implementation**

In `shared/types/events.ts`, add `"serp-measurement-complete"` to the `EventType`
union (`:1-11`), add the interface after `GscIncrementalCompleteEvent` (`:73-80`):

```ts
export interface SerpMeasurementCompleteEvent {
  type: "serp-measurement-complete";
  timestamp: string;
  metadata: {
    serp_keyword_id: number;
    date: string;
  };
}
```

Add `SerpMeasurementCompleteEvent` to the `ProjectEvent` union (`:124-134`).

In `server/utils/events.ts`, add after `createGscIncrementalCompleteEvent`-style
factories (near `createGscBackfillCompleteEvent`, `:194-208`):

```ts
export function createSerpMeasurementCompleteEvent(
  serpKeywordId: number,
  date: string,
): ProjectEvent {
  return {
    type: "serp-measurement-complete",
    timestamp: new Date().toISOString(),
    metadata: {
      serp_keyword_id: serpKeywordId,
      date,
    },
  };
}
```

Also add a branch in `mapProjectEventToLog` (`:20-58`, before the final `return`):

```ts
if (event.type === "serp-measurement-complete") {
  return {
    title: "SERP-Messung abgeschlossen",
    detail: `Keyword-Einheit ${event.metadata.serp_keyword_id}`,
  };
}
```

In `server/api/serp/postback/[secret].post.ts`, after the `serpKeywords` update
(`:70-73`), fan the event out to every project tracking this unit:

```ts
const trackingProjects = await db
  .select({ projectId: trackedKeywords.projectId })
  .from(trackedKeywords)
  .where(eq(trackedKeywords.serpKeywordId, serpKeywordId));

await Promise.all(
  trackingProjects.map((row) =>
    publishProjectEvent(
      row.projectId,
      createSerpMeasurementCompleteEvent(serpKeywordId, date),
    ),
  ),
);
```

Add the required imports at the top of that file: `trackedKeywords` alongside
`serpKeywords, serpRankings` from `#server/db/schema.postgres`; `createSerpMeasurementCompleteEvent, publishProjectEvent` from `#server/utils/events`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/utils/__tests__/events-serp.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/types/events.ts server/utils/events.ts "server/api/serp/postback/[secret].post.ts" server/utils/__tests__/events-serp.test.ts
git commit -m "feat(serp): emit serp-measurement-complete SSE event on postback"
```

---

### Task 8: Composables — `useKeywordRankings` / `useKeywordRankingDetail`

**Files:**

- Create: `app/composables/useKeywordRankings.ts`
- Test: `app/composables/useKeywordRankings.test.ts`

**Interfaces:**

- Consumes: `RankingsListResponse`, `KeywordRankingDetail`, `RankHistoryResponse`,
  `SerpSnapshot`, `TrackedKeywordListResponse` (`shared/types/serp-rankings.ts`).
- Produces: `useKeywordRankings(projectId: string): { data, refresh }` (wraps
  `GET .../rankings`), `useKeywordRankingDetail(projectId: string, keywordId:
MaybeRefOrGetter<string>, range: MaybeRefOrGetter<"7d"|"90d"|"1y">): { detail,
history, snapshot, refresh }` — consumed by Task 15 (`rankings/[keyword].vue`)
  and Task 17 (list page could reuse `useKeywordRankings`, optional).

- [ ] **Step 1: Write the failing test**

Create `app/composables/useKeywordRankings.test.ts`:

```ts
import { describe, expect, it } from "vitest";

describe("useKeywordRankings composable cache keys", () => {
  it("embeds the range filter in the history cache key (query-filter trap)", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync("app/composables/useKeywordRankings.ts", "utf8"),
    );
    // The history key MUST vary with range, or switching 7d/90d/1y would serve
    // stale cached data — the exact bug useProjectData.ts:363-368 documents.
    expect(source).toMatch(
      /history:\$\{projectId\}:\$\{[^}]*keywordId[^}]*\}:\$\{[^}]*range/,
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/composables/useKeywordRankings.test.ts`
Expected: FAIL — file doesn't exist yet.

- [ ] **Step 3: Write minimal implementation**

Create `app/composables/useKeywordRankings.ts`:

```ts
import type {
  KeywordRankingDetail,
  RankHistoryResponse,
  RankingsListResponse,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";

function fetchOptionsForSsr() {
  return import.meta.server
    ? { headers: useRequestHeaders(["cookie"]) }
    : undefined;
}

export function useKeywordRankings(projectId: string) {
  const key = `project-rankings:${projectId}`;
  const { data, refresh } = useAsyncData(
    key,
    () =>
      $fetch<RankingsListResponse>(
        `/api/projects/${encodeURIComponent(projectId)}/rankings`,
        fetchOptionsForSsr(),
      ),
    {
      default: () => ({
        summary: {
          trackedCount: 0,
          avgPosition: null,
          top3: 0,
          top10: 0,
          improved: 0,
          declined: 0,
        },
        keywords: [],
      }),
    },
  );

  return { data, refresh };
}

export type KeywordDetailRange = "7d" | "90d" | "1y";

export function useKeywordRankingDetail(
  projectId: string,
  keywordId: MaybeRefOrGetter<string>,
  range: MaybeRefOrGetter<KeywordDetailRange>,
) {
  const encodedProjectId = encodeURIComponent(projectId);

  const detailKey = computed(
    () => `keyword-detail:${projectId}:${toValue(keywordId)}`,
  );
  const { data: detail, refresh: refreshDetail } = useAsyncData(
    detailKey,
    () =>
      $fetch<KeywordRankingDetail>(
        `/api/projects/${encodedProjectId}/tracked-keywords/${encodeURIComponent(
          toValue(keywordId),
        )}`,
        fetchOptionsForSsr(),
      ),
    { default: () => null, watch: [() => toValue(keywordId)] },
  );

  // Range MUST be in the key: switching 7d/90d/1y must not serve a cached
  // response fetched for a different range (the useProjectData "query-filter
  // trap", useProjectData.ts:363-368).
  const historyKey = computed(
    () => `history:${projectId}:${toValue(keywordId)}:${toValue(range)}`,
  );
  const { data: history, refresh: refreshHistory } = useAsyncData(
    historyKey,
    () =>
      $fetch<RankHistoryResponse>(
        `/api/projects/${encodedProjectId}/tracked-keywords/${encodeURIComponent(
          toValue(keywordId),
        )}/history`,
        { ...fetchOptionsForSsr(), query: { range: toValue(range) } },
      ),
    {
      default: () => ({ history: [] }),
      watch: [() => toValue(keywordId), () => toValue(range)],
    },
  );

  const snapshotKey = computed(
    () => `snapshot:${projectId}:${toValue(keywordId)}`,
  );
  const { data: snapshot, refresh: refreshSnapshot } = useAsyncData(
    snapshotKey,
    () =>
      $fetch<SerpSnapshot>(
        `/api/projects/${encodedProjectId}/tracked-keywords/${encodeURIComponent(
          toValue(keywordId),
        )}/snapshot`,
        fetchOptionsForSsr(),
      ),
    { default: () => null, watch: [() => toValue(keywordId)] },
  );

  const refresh = async () => {
    await Promise.all([refreshDetail(), refreshHistory(), refreshSnapshot()]);
  };

  return { detail, history, snapshot, refresh };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/composables/useKeywordRankings.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/composables/useKeywordRankings.ts app/composables/useKeywordRankings.test.ts
git commit -m "feat(serp): add useKeywordRankings/useKeywordRankingDetail composables"
```

---

### Task 9: i18n — `serp` namespace

**Files:**

- Modify: `i18n/locales/de.ts`
- Modify: `i18n/locales/en.ts`
- Test: `i18n/__tests__/serp-namespace.test.ts`

**Interfaces:**

- Produces: `serp.*` translation keys consumed by Tasks 10–17 templates via `$t()`.

- [ ] **Step 1: Write the failing test**

Create `i18n/__tests__/serp-namespace.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

describe("serp i18n namespace", () => {
  it("has parallel keys in de and en", () => {
    expect(de.serp).toBeDefined();
    expect(en.serp).toBeDefined();
    expect(Object.keys(de.serp).sort()).toEqual(Object.keys(en.serp).sort());
    expect(Object.keys(de.serp.rankings).sort()).toEqual(
      Object.keys(en.serp.rankings).sort(),
    );
    expect(Object.keys(de.serp.detail).sort()).toEqual(
      Object.keys(en.serp.detail).sort(),
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run i18n/__tests__/serp-namespace.test.ts`
Expected: FAIL — `de.serp` / `en.serp` undefined.

- [ ] **Step 3: Write minimal implementation**

Append to the exported object in `i18n/locales/de.ts` (add `serp:` as a sibling of
the existing top-level `common:` key at `:358`):

```ts
  serp: {
    rankings: {
      title: "SERP-Rankings",
      addKeyword: "Keyword hinzufügen",
      searchPlaceholder: "Keyword filtern",
      kpiTracked: "Getrackte Keywords",
      kpiAvgPosition: "Ø Rang (exakt)",
      kpiTop3: "Top 3",
      kpiTop10: "Top 10",
      empty:
        "Noch keine getrackten Keywords. Lege im Tab „SERP-Tracking“ Keywords an, um den Rang täglich zu messen.",
      pendingStatus: "Messung läuft",
      activeStatus: "Aktiv",
    },
    detail: {
      back: "Zurück",
      bestPosition: "Beste Position",
      worstPosition: "Schlechteste Position",
      avgPosition: "Ø Position",
      currentPosition: "Aktueller Rang",
      gscComparisonTitle: "Realitäts-Check",
      gscComparisonSubtitle:
        "GSC mittelt über Geräte, Standorte und Zeit — SERP-Tracking misst den exakten Tagesrang.",
      gscAvgPosition: "GSC Ø-Position",
      gscClicks: "GSC-Klicks (28T)",
      snapshotTitle: "Aktuelle SERP · Top 100",
      ownDomainTag: "deine Domain",
      featuresTitle: "SERP-Features",
      rangeSeven: "7 Tage",
      rangeNinety: "90 Tage",
      rangeYear: "1 Jahr",
    },
    trackDialog: {
      title: "Keyword verfolgen",
      keywordLabel: "Suchbegriff",
      keywordPlaceholder: "Ein Keyword pro Zeile",
      deviceLabel: "Gerät",
      cancel: "Abbrechen",
      submit: "Tracking starten",
    },
  },
```

Append the parallel English block to `i18n/locales/en.ts`:

```ts
  serp: {
    rankings: {
      title: "SERP rankings",
      addKeyword: "Add keyword",
      searchPlaceholder: "Filter keyword",
      kpiTracked: "Tracked keywords",
      kpiAvgPosition: "Avg. rank (exact)",
      kpiTop3: "Top 3",
      kpiTop10: "Top 10",
      empty:
        "No tracked keywords yet. Add some in the “SERP tracking” tab to measure rank daily.",
      pendingStatus: "Measuring…",
      activeStatus: "Active",
    },
    detail: {
      back: "Back",
      bestPosition: "Best position",
      worstPosition: "Worst position",
      avgPosition: "Avg. position",
      currentPosition: "Current rank",
      gscComparisonTitle: "Reality check",
      gscComparisonSubtitle:
        "GSC averages across devices, locations, and time — SERP tracking measures the exact daily rank.",
      gscAvgPosition: "GSC avg. position",
      gscClicks: "GSC clicks (28d)",
      snapshotTitle: "Current SERP · Top 100",
      ownDomainTag: "your domain",
      featuresTitle: "SERP features",
      rangeSeven: "7 days",
      rangeNinety: "90 days",
      rangeYear: "1 year",
    },
    trackDialog: {
      title: "Track keyword",
      keywordLabel: "Search term",
      keywordPlaceholder: "One keyword per line",
      deviceLabel: "Device",
      cancel: "Cancel",
      submit: "Start tracking",
    },
  },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run i18n/__tests__/serp-namespace.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add i18n/locales/de.ts i18n/locales/en.ts i18n/__tests__/serp-namespace.test.ts
git commit -m "feat(i18n): add serp namespace for rankings/detail/track-dialog"
```

---

### Task 10: `RankDeltaCell` component

**Files:**

- Create: `app/components/app/RankDeltaCell.vue`
- Test: `app/components/app/RankDeltaCell.test.ts`

**Interfaces:**

- Consumes: `metricChangeTone` (`app/utils/prototype-format.ts`, already exported),
  `formatTrendChange`.
- Produces: `<AppRankDeltaCell :change="number | null" />` — consumed by Task 14.

- [ ] **Step 1: Write the failing test**

Create `app/components/app/RankDeltaCell.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "RankDeltaCell.vue");

describe("RankDeltaCell", () => {
  it("treats rank change as lowerIsBetter (a smaller position number is an improvement)", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("lowerIsBetter: true");
    expect(source).toContain("metricChangeTone(");
    expect(source).toContain("formatTrendChange(");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/components/app/RankDeltaCell.test.ts`
Expected: FAIL — file doesn't exist.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/RankDeltaCell.vue`:

```vue
<script setup lang="ts">
import { formatTrendChange, metricChangeTone } from "~/utils/prototype-format";

const props = defineProps<{ change: number | null }>();

const tone = computed(() =>
  metricChangeTone(props.change ?? undefined, { lowerIsBetter: true }),
);
const label = computed(() => formatTrendChange(props.change));

const toneClass: Record<string, string> = {
  default: "text-muted-foreground",
  success: "text-up",
  danger: "text-down",
  warning: "text-amber-500",
};
</script>

<template>
  <span class="tnum text-xs font-medium" :class="toneClass[tone]">{{
    label
  }}</span>
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/components/app/RankDeltaCell.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/components/app/RankDeltaCell.vue app/components/app/RankDeltaCell.test.ts
git commit -m "feat(serp): add RankDeltaCell component"
```

---

### Task 11: `SearchVolumeCell` component

**Files:**

- Create: `app/components/app/SearchVolumeCell.vue`
- Test: `app/components/app/SearchVolumeCell.test.ts`

**Interfaces:**

- Consumes: `formatInt` (`app/utils/prototype-format.ts`).
- Produces: `<AppSearchVolumeCell :volume="number | null" />` — consumed by Task 14.
  (No 12-month sparkline data exists yet from the backend — Phase 0/1 only stores
  a single `searchVolume` number, not `monthlySearches`. This component renders
  the number only; the sparkline is deferred until a history-bearing volume
  endpoint exists, which is out of scope for this plan.)

- [ ] **Step 1: Write the failing test**

Create `app/components/app/SearchVolumeCell.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "SearchVolumeCell.vue");

describe("SearchVolumeCell", () => {
  it("renders a dash for null volume instead of formatting null", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain('volume === null ? "—"');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/components/app/SearchVolumeCell.test.ts`
Expected: FAIL — file doesn't exist.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/SearchVolumeCell.vue`:

```vue
<script setup lang="ts">
import { formatInt } from "~/utils/prototype-format";

const props = defineProps<{ volume: number | null }>();

const label = computed(() =>
  props.volume === null ? "—" : formatInt(props.volume),
);
</script>

<template>
  <span class="tnum text-xs text-foreground">{{ label }}</span>
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/components/app/SearchVolumeCell.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/components/app/SearchVolumeCell.vue app/components/app/SearchVolumeCell.test.ts
git commit -m "feat(serp): add SearchVolumeCell component"
```

---

### Task 12: `SerpFeatureBadge` component

**Files:**

- Create: `app/components/app/SerpFeatureBadge.vue`
- Test: `app/components/app/SerpFeatureBadge.test.ts`

**Interfaces:**

- Consumes: `SerpFeatureFlag` (`shared/types/serp-rankings.ts`).
- Produces: `<AppSerpFeatureBadge :feature="SerpFeatureFlag" :present="boolean" />`
  — consumed by Task 14 (rankings list, compact) and Task 15 (detail, full chip
  set with present/absent styling).

- [ ] **Step 1: Write the failing test**

Create `app/components/app/SerpFeatureBadge.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "SerpFeatureBadge.vue");

describe("SerpFeatureBadge", () => {
  it("covers every SerpFeatureFlag with a short label", () => {
    const source = readFileSync(componentPath, "utf8");
    for (const flag of [
      "featured_snippet",
      "people_also_ask",
      "local_pack",
      "map",
      "knowledge_graph",
      "images",
      "video",
      "shopping",
      "top_stories",
      "related_searches",
      "ai_overview",
      "sitelinks",
    ]) {
      expect(source).toContain(`${flag}:`);
    }
  });

  it("styles absent features as struck-through/muted", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("line-through");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/components/app/SerpFeatureBadge.test.ts`
Expected: FAIL — file doesn't exist.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/SerpFeatureBadge.vue`:

```vue
<script setup lang="ts">
import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";

const props = withDefaults(
  defineProps<{ feature: SerpFeatureFlag; present?: boolean }>(),
  { present: true },
);

const FEATURE_LABELS: Record<SerpFeatureFlag, string> = {
  featured_snippet: "Snippet",
  people_also_ask: "PAA",
  local_pack: "Local",
  map: "Map",
  knowledge_graph: "Knowledge",
  images: "Bilder",
  video: "Video",
  shopping: "Shopping",
  top_stories: "News",
  related_searches: "Related",
  ai_overview: "AI",
  sitelinks: "Sitelinks",
};

const label = computed(() => FEATURE_LABELS[props.feature]);
</script>

<template>
  <span
    class="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"
    :class="
      present
        ? 'border-primary/30 bg-primary/10 text-primary'
        : 'border-border text-muted-foreground line-through'
    "
    >{{ label }}</span
  >
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/components/app/SerpFeatureBadge.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/components/app/SerpFeatureBadge.vue app/components/app/SerpFeatureBadge.test.ts
git commit -m "feat(serp): add SerpFeatureBadge component"
```

---

### Task 13: `SerpSnapshotList` component

**Files:**

- Create: `app/components/app/SerpSnapshotList.vue`
- Test: `app/components/app/SerpSnapshotList.test.ts`

**Interfaces:**

- Consumes: `SerpSnapshot` (`shared/types/serp-rankings.ts`), `displayUrl`
  (`app/utils/prototype-format.ts`).
- Produces: `<AppSerpSnapshotList :snapshot="SerpSnapshot" />` — consumed by Task 15.

- [ ] **Step 1: Write the failing test**

Create `app/components/app/SerpSnapshotList.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "SerpSnapshotList.vue");

describe("SerpSnapshotList", () => {
  it("highlights the row matching the snapshot's own domain", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("item.domain === snapshot.ownDomain");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/components/app/SerpSnapshotList.test.ts`
Expected: FAIL — file doesn't exist.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/SerpSnapshotList.vue`:

```vue
<script setup lang="ts">
import { displayUrl } from "~/utils/prototype-format";
import type { SerpSnapshot } from "~~/shared/types/serp-rankings";

defineProps<{ snapshot: SerpSnapshot }>();
</script>

<template>
  <ul class="divide-y divide-border">
    <li
      v-for="item in snapshot.items"
      :key="`${item.rank}-${item.url}`"
      class="flex items-center gap-3 px-3 py-2 text-sm"
      :class="item.domain === snapshot.ownDomain ? 'bg-primary/5' : ''"
    >
      <span class="tnum w-8 shrink-0 text-xs text-muted-foreground">{{
        item.rank
      }}</span>
      <span class="flex-1 truncate">{{ displayUrl(item.url) }}</span>
      <span
        v-if="item.domain === snapshot.ownDomain"
        class="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
        >deine Domain</span
      >
    </li>
  </ul>
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/components/app/SerpSnapshotList.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/components/app/SerpSnapshotList.vue app/components/app/SerpSnapshotList.test.ts
git commit -m "feat(serp): add SerpSnapshotList component"
```

---

### Task 14: Upgrade `rankings/index.vue`

**Files:**

- Modify: `app/pages/project/[project]/rankings/index.vue`
- Test: `app/pages/project-serp-rankings-list.test.ts` (create)

**Interfaces:**

- Consumes: `useKeywordRankings` (Task 8), `AppRankDeltaCell` (Task 10),
  `AppSearchVolumeCell` (Task 11), `AppSerpFeatureBadge` (Task 12),
  `AppPrototypeDistributionBar` (existing, props `good`/`needsImprovement`/`poor`).
- Produces: clickable rows navigating to `/project/{id}/rankings/{keywordId}` —
  consumed by Task 15 as the entry point.

- [ ] **Step 1: Write the failing test**

Create `app/pages/project-serp-rankings-list.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/rankings/index.vue";

describe("SERP rankings list upgrade", () => {
  it("makes rows clickable to the keyword detail route", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain(":row-to=");
    expect(source).toContain("/rankings/");
  });

  it("maps rank buckets onto the three-segment distribution bar", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("AppPrototypeDistributionBar");
    expect(source).toContain(":good=");
    expect(source).toContain(":needs-improvement=");
    expect(source).toContain(":poor=");
  });

  it("uses useKeywordRankings instead of a page-local useAsyncData fetch", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useKeywordRankings(");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/pages/project-serp-rankings-list.test.ts`
Expected: FAIL — current page has none of these.

- [ ] **Step 3: Write minimal implementation**

Replace the full contents of
`app/pages/project/[project]/rankings/index.vue` with:

```vue
<script setup lang="ts">
import { formatInt } from "~/utils/prototype-format";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";

definePageMeta({ middleware: "auth", layout: "app", title: "SERP-Rankings" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const { data } = useKeywordRankings(projectId);

const search = ref("");

const filtered = computed(() => {
  const term = search.value.trim().toLowerCase();
  const rows = data.value.keywords;
  return term
    ? rows.filter((k) => k.keyword.toLowerCase().includes(term))
    : rows;
});

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "SERP-Rankings" },
]);

const summaryCards = computed(() => {
  const s = data.value.summary;
  return [
    {
      key: "tracked",
      label: "Getrackte Keywords",
      value: formatInt(s.trackedCount),
    },
    {
      key: "avg",
      label: "Ø Rang (exakt)",
      value: s.avgPosition === null ? "—" : s.avgPosition.toFixed(1),
    },
    { key: "top3", label: "Top 3", value: formatInt(s.top3) },
    { key: "top10", label: "Top 10", value: formatInt(s.top10) },
  ];
});

// Reuses the existing 3-segment distribution bar (good/needsImprovement/poor):
// good = Top 3, needsImprovement = rank 4-10, poor = everything else tracked
// (rank 11-100 folded together with unranked, since the component has no
// fourth slot — see design doc §6 "Rang-Buckets fest").
const distribution = computed(() => {
  const rows = filtered.value;
  const top3 = rows.filter(
    (k) => typeof k.position === "number" && k.position <= 3,
  ).length;
  const top10 = rows.filter(
    (k) => typeof k.position === "number" && k.position > 3 && k.position <= 10,
  ).length;
  const rest = rows.length - top3 - top10;
  return { good: top3, needsImprovement: top10, poor: rest };
});

const rankingColumns = [
  { key: "keyword", label: "Keyword" },
  { key: "position", label: "Rang", align: "right" as const },
  { key: "change", label: "Δ", align: "right" as const },
  { key: "volume", label: "Volumen", align: "right" as const },
  { key: "features", label: "SERP-Features" },
  { key: "device", label: "Gerät" },
  { key: "status", label: "Status" },
];

function rowFor(k: TrackedKeywordDto) {
  return {
    id: k.id,
    keyword: k.keyword,
    position: k.pending ? "—" : (k.position ?? "—"),
    change: k.change,
    volume: k.searchVolume,
    features: k.features,
    device: k.device === "mobile" ? "Mobil" : "Desktop",
    status: k.pending ? "Messung läuft" : "Aktiv",
  };
}

const rankingRows = computed(() => filtered.value.map(rowFor));

function rowTo(row: ReturnType<typeof rowFor>) {
  return localePath(`/project/${projectId}/rankings/${row.id}`);
}

const trackingSettingsPath = computed(() =>
  localePath(`/project/${projectId}/settings/serp-tracking`),
);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="SERP-Rankings" :crumbs="crumbs">
      <template #actions>
        <Button as="a" :href="trackingSettingsPath">Keyword hinzufügen</Button>
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-4"
      >
        <AppMetricCard
          v-for="card in summaryCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
        />
      </div>

      <div class="prototype-card p-4">
        <AppPrototypeDistributionBar
          :good="distribution.good"
          :needs-improvement="distribution.needsImprovement"
          :poor="distribution.poor"
        />
      </div>

      <AppPrototypeToolbar>
        <template #filters>
          <div class="relative">
            <label for="ranking-search" class="sr-only">Keyword filtern</label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="ranking-search"
              v-model="search"
              type="search"
              placeholder="Keyword filtern"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
        </template>
      </AppPrototypeToolbar>

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="rankingColumns"
          :rows="rankingRows"
          :row-to="rowTo"
          empty-text="Noch keine getrackten Keywords. Lege im Tab „SERP-Tracking“ Keywords an, um den Rang täglich zu messen."
        >
          <template #cell-change="{ row }">
            <AppRankDeltaCell :change="row.change" />
          </template>
          <template #cell-volume="{ row }">
            <AppSearchVolumeCell :volume="row.volume" />
          </template>
          <template #cell-features="{ row }">
            <div class="flex flex-wrap gap-1">
              <AppSerpFeatureBadge
                v-for="feature in row.features"
                :key="feature"
                :feature="feature"
              />
              <span
                v-if="row.features.length === 0"
                class="text-xs text-muted-foreground"
                >—</span
              >
            </div>
          </template>
        </AppPrototypeDataTable>
      </div>
    </section>
  </div>
</template>
```

**Note for the implementer:** `AppPrototypeDataTable` (`PrototypeDataTable.vue`)
does not currently expose per-column named slots (`#cell-change` etc.) — verify
this against the component's current template before assuming it works. If the
slot doesn't exist, add it to `PrototypeDataTable.vue` as part of this task: wrap
the existing cell-rendering `<span>` in a `<slot :name="\`cell-${column.key}\`"
:row="row" :column="column">`with the current rendering as the slot's default
content, so every other page consuming`AppPrototypeDataTable` keeps working
unchanged when it doesn't use the slot.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/pages/project-serp-rankings-list.test.ts`
Expected: PASS. Also run the full suite once to confirm no regression in other
`AppPrototypeDataTable` consumers: `npx vitest run app/pages`.

- [ ] **Step 5: Commit**

```bash
git add app/pages/project/[project]/rankings/index.vue app/components/app/PrototypeDataTable.vue app/pages/project-serp-rankings-list.test.ts
git commit -m "feat(serp): upgrade rankings list with clickable rows, buckets, new cells"
```

---

### Task 15: Keyword detail page `rankings/[keyword].vue`

**Files:**

- Create: `app/pages/project/[project]/rankings/[keyword].vue`
- Test: `app/pages/project-serp-rankings-detail.test.ts`

**Interfaces:**

- Consumes: `useKeywordRankingDetail` (Task 8), `AppPrototypeTrendChart` with
  `selectedMetrics: ["exactRank"]` (Task 2), `AppSerpSnapshotList` (Task 13),
  `AppSerpFeatureBadge` (Task 12).
- Produces: nothing consumed by later tasks in this plan (terminal page).

- [ ] **Step 1: Write the failing test**

Create `app/pages/project-serp-rankings-detail.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/rankings/[keyword].vue";

describe("SERP keyword detail page", () => {
  it("feeds the trend chart only the exactRank metric on a fixed inverted axis", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toMatch(/:selected-metrics="\['exactRank'\]"/);
  });

  it("renders the GSC reality-check comparison and the SERP snapshot", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("gscAvgPosition");
    expect(source).toContain("AppSerpSnapshotList");
  });

  it("uses useKeywordRankingDetail for data loading", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useKeywordRankingDetail(");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/pages/project-serp-rankings-detail.test.ts`
Expected: FAIL — file doesn't exist.

- [ ] **Step 3: Write minimal implementation**

Create `app/pages/project/[project]/rankings/[keyword].vue`:

```vue
<script setup lang="ts">
import type { PerformanceTrendPoint } from "~/utils/project-performance-chart";

definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Detail" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const keywordId = route.params.keyword as string;

const range = ref<"7d" | "90d" | "1y">("90d");
const { detail, history, snapshot } = useKeywordRankingDetail(
  projectId,
  keywordId,
  range,
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "SERP-Rankings", to: localePath(`/project/${projectId}/rankings`) },
  { label: detail.value?.keyword ?? keywordId },
]);

const kpiCards = computed(() => {
  const d = detail.value;
  if (!d) return [];
  return [
    { key: "current", label: "Aktueller Rang", value: d.position ?? "—" },
    { key: "best", label: "Beste Position", value: d.bestPosition ?? "—" },
    {
      key: "worst",
      label: "Schlechteste Position",
      value: d.worstPosition ?? "—",
    },
    { key: "avg", label: "Ø Position", value: d.avgPosition ?? "—" },
  ];
});

const chartTrend = computed<PerformanceTrendPoint[]>(() =>
  history.value.history.map((point) => ({
    date: point.date,
    clicks: point.gscClicks ?? 0,
    exactRank: point.exactRank ?? undefined,
  })),
);

const dateRange = computed(() => {
  const points = history.value.history;
  return {
    start: points[0]?.date ?? new Date().toISOString().slice(0, 10),
    end:
      points[points.length - 1]?.date ?? new Date().toISOString().slice(0, 10),
  };
});

const gscComparison = computed(() => {
  const d = detail.value;
  if (!d) return null;
  return {
    gscAvgPosition: d.gscAvgPosition,
    exactRank: d.position,
  };
});
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="detail?.keyword ?? keywordId"
      :crumbs="crumbs"
    />
    <section class="prototype-content space-y-4">
      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-4"
      >
        <AppMetricCard
          v-for="card in kpiCards"
          :key="card.key"
          :label="card.label"
          :value="String(card.value)"
        />
      </div>

      <div class="prototype-card p-4">
        <AppPrototypeTrendChart
          :trend="chartTrend"
          :date-range="dateRange"
          :selected-metrics="['exactRank']"
        />
      </div>

      <div class="grid gap-4 md:grid-cols-3">
        <div class="prototype-card space-y-2 p-4">
          <h2 class="text-sm font-semibold">Realitäts-Check</h2>
          <p class="text-xs text-muted-foreground">
            GSC mittelt über Geräte, Standorte und Zeit — SERP-Tracking misst
            den exakten Tagesrang.
          </p>
          <dl v-if="gscComparison" class="space-y-1 text-sm">
            <div class="flex justify-between">
              <dt class="text-muted-foreground">GSC Ø-Position</dt>
              <dd class="tnum">{{ gscComparison.gscAvgPosition ?? "—" }}</dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-muted-foreground">SERP-Rang (exakt)</dt>
              <dd class="tnum">{{ gscComparison.exactRank ?? "—" }}</dd>
            </div>
          </dl>
        </div>

        <div class="prototype-card space-y-2 p-4 md:col-span-2">
          <h2 class="text-sm font-semibold">Aktuelle SERP · Top 100</h2>
          <AppSerpSnapshotList v-if="snapshot" :snapshot="snapshot" />
        </div>
      </div>

      <div class="prototype-card space-y-2 p-4">
        <h2 class="text-sm font-semibold">SERP-Features</h2>
        <div class="flex flex-wrap gap-1">
          <AppSerpFeatureBadge
            v-for="flag in [
              'featured_snippet',
              'people_also_ask',
              'local_pack',
              'map',
              'knowledge_graph',
              'images',
            ]"
            :key="flag"
            :feature="flag"
            :present="detail?.features.includes(flag) ?? false"
          />
        </div>
      </div>
    </section>
  </div>
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/pages/project-serp-rankings-detail.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add "app/pages/project/[project]/rankings/[keyword].vue" app/pages/project-serp-rankings-detail.test.ts
git commit -m "feat(serp): add keyword detail page with inverted rank chart"
```

---

### Task 16: `TrackKeywordDialog` component + wire into rankings list

**Files:**

- Create: `app/components/app/TrackKeywordDialog.vue`
- Modify: `app/pages/project/[project]/rankings/index.vue` (swap the static
  "Keyword hinzufügen" link-button for the dialog)
- Test: `app/components/app/TrackKeywordDialog.test.ts`

**Interfaces:**

- Consumes: `CreateTrackedKeywordsResponse`, `SerpKeywordDevice` (existing types),
  the POST endpoint already shipped in Phase 0/1
  (`server/api/projects/[cuid]/tracked-keywords/index.post.ts`).
- Produces: `<AppTrackKeywordDialog :project-id="string" @tracked="() => void" />`
  — emits `tracked` so the list page can `refresh()`.

- [ ] **Step 1: Write the failing test**

Create `app/components/app/TrackKeywordDialog.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "TrackKeywordDialog.vue");

describe("TrackKeywordDialog", () => {
  it("posts to the tracked-keywords endpoint and emits tracked on success", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("/tracked-keywords`");
    expect(source).toContain('method: "POST"');
    expect(source).toContain('emit("tracked")');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/components/app/TrackKeywordDialog.test.ts`
Expected: FAIL — file doesn't exist.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/TrackKeywordDialog.vue`:

```vue
<script setup lang="ts">
import type { CreateTrackedKeywordsResponse } from "~~/shared/types/serp-rankings";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ tracked: [] }>();

const open = ref(false);
const keywordsInput = ref("");
const device = ref<SerpKeywordDevice>("desktop");
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

const parsedKeywords = computed(() =>
  keywordsInput.value
    .split(/[\n,]/)
    .map((k) => k.trim())
    .filter((k) => k.length > 0),
);

async function submit() {
  if (parsedKeywords.value.length === 0) {
    errorMessage.value = "Bitte mindestens ein Keyword eingeben.";
    return;
  }
  submitting.value = true;
  errorMessage.value = null;
  try {
    await $fetch<CreateTrackedKeywordsResponse>(
      `/api/projects/${encodeURIComponent(props.projectId)}/tracked-keywords`,
      {
        method: "POST",
        body: { keywords: parsedKeywords.value, device: device.value },
      },
    );
    keywordsInput.value = "";
    open.value = false;
    emit("tracked");
  } catch {
    errorMessage.value = "Speichern fehlgeschlagen. Bitte erneut versuchen.";
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div>
    <Button @click="open = true">Keyword hinzufügen</Button>
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex justify-end bg-black/40"
      @click.self="open = false"
    >
      <div class="h-full w-full max-w-sm space-y-4 bg-background p-4 shadow-xl">
        <h2 class="text-sm font-semibold">Keyword verfolgen</h2>
        <textarea
          v-model="keywordsInput"
          rows="5"
          placeholder="Ein Keyword pro Zeile"
          class="w-full rounded-sm border border-border bg-secondary px-3 py-2 text-sm"
        />
        <select
          v-model="device"
          class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
        >
          <option value="desktop">Desktop</option>
          <option value="mobile">Mobil</option>
        </select>
        <p v-if="errorMessage" class="text-xs text-destructive">
          {{ errorMessage }}
        </p>
        <div class="flex justify-end gap-2">
          <Button variant="outline" @click="open = false">Abbrechen</Button>
          <Button :disabled="submitting" @click="submit">
            {{ submitting ? "Wird gespeichert…" : "Tracking starten" }}
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
```

Wire it into `app/pages/project/[project]/rankings/index.vue`: replace the
`#actions` slot content
(`<Button as="a" :href="trackingSettingsPath">Keyword hinzufügen</Button>`) with:

```vue
<AppTrackKeywordDialog :project-id="projectId" @tracked="refresh" />
```

and destructure `refresh` from `useKeywordRankings(projectId)` (the composable
already returns it — change `const { data } = useKeywordRankings(projectId);` to
`const { data, refresh } = useKeywordRankings(projectId);`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/components/app/TrackKeywordDialog.test.ts app/pages/project-serp-rankings-list.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/components/app/TrackKeywordDialog.vue app/components/app/TrackKeywordDialog.test.ts app/pages/project/[project]/rankings/index.vue
git commit -m "feat(serp): add TrackKeywordDialog and wire into rankings list"
```

---

### Task 17: Live pending state in `settings/serp-tracking.vue` via SSE

**Files:**

- Modify: `app/pages/project/[project]/settings/serp-tracking.vue`
- Test: `app/pages/project-serp-tracking-sse.test.ts`

**Interfaces:**

- Consumes: `useProjectEvents(projectCuid: string)` (existing composable,
  `app/composables/useProjectEvents.ts`), the new `serp-measurement-complete`
  event type (Task 7).

- [ ] **Step 1: Write the failing test**

Create `app/pages/project-serp-tracking-sse.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/settings/serp-tracking.vue";

describe("SERP tracking settings SSE wiring", () => {
  it("subscribes to project events and refreshes on serp-measurement-complete", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useProjectEvents(");
    expect(source).toContain("serp-measurement-complete");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/pages/project-serp-tracking-sse.test.ts`
Expected: FAIL — current page has no SSE usage.

- [ ] **Step 3: Write minimal implementation**

In `app/pages/project/[project]/settings/serp-tracking.vue`, after the existing
`useAsyncData` block (after line 28), add the SSE subscription mirroring the
debounced-refresh pattern from `settings/syncs.vue:141-150`:

```ts
const { events: projectEvents } = useProjectEvents(projectId);
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => projectEvents.value.at(-1)?.timestamp,
  (timestamp) => {
    if (!timestamp) return;
    const latest = projectEvents.value.at(-1);
    if (latest?.type !== "serp-measurement-complete") return;

    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refresh();
    }, 1000);
  },
);

onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/pages/project-serp-tracking-sse.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/pages/project/[project]/settings/serp-tracking.vue app/pages/project-serp-tracking-sse.test.ts
git commit -m "feat(serp): flip pending keywords live via SSE instead of manual refresh"
```

---

## Final verification (run once, after Task 17)

```bash
npx vitest run
npx nuxt typecheck
```

Expected: full test suite green, no new typecheck errors (pre-existing unrelated
errors, if any, are out of scope — confirm via `git stash` + rerun to compare
baseline if uncertain).

---

## Self-Review Notes

- **Spec coverage:** all of Foundation (1a fixed axis, 1b composables, 1c SSE, 1d
  i18n) + Phase 2 (list upgrade, detail page, TrackKeywordDialog) from the design
  doc are covered by Tasks 1–17. Gapped-line (design doc §1a second half) is
  explicitly deferred — nothing in this plan's scope consumes it; noted in the
  "Explicitly out of scope" section above rather than silently dropped.
- **Type consistency:** `KeywordRankingDetail`/`RankHistoryPoint`/`SerpSnapshot`
  (Task 3) are consumed with identical field names in Tasks 4–6 (server) and
  Tasks 8, 15 (frontend) — verified `exactRank`, `gscClicks`, `ownRank`,
  `ownDomain` match across every task.
- **Placeholder scan:** every step has runnable code and an exact test command;
  the one flagged uncertainty (Task 14's per-column slot on
  `AppPrototypeDataTable`) is called out explicitly with a concrete fallback
  instruction, not left vague.
