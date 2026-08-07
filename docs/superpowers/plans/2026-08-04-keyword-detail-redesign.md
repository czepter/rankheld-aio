# Keyword Detail Page Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the SERP keyword detail page from five undifferentiated containers into a two-stage page that answers "where do I stand, how did I get here, who is around me" — rendering the SERP data already stored but never shown, and surfacing tracked competitors.

**Architecture:** Mostly frontend. Three server-side additions: competitors present on a keyword's SERP (a join of `tracked_competitor` against snapshot items), SERP movement counts (a diff of data already loaded), and a one-line fix to which column the snapshot dates itself from. Everything else — `links`, `highlighted`, `isFeaturedSnippet`, `featureItems`, `featureOwnership` — is already returned by the API and simply unrendered.

**Tech Stack:** Nuxt 4, Vue 3 `<script setup>`, TypeScript, Tailwind, vitest, Drizzle, h3.

## Global Constraints

- **Spec:** `docs/superpowers/specs/2026-08-04-keyword-detail-redesign-design.md`. Read it before starting.
- **Branch:** `feat/serp-ui-overhaul`, continuing the 2026-08-03 redesign. Do not merge; `dev` is the integration branch.
- **Copy rule (user-issued, absolute):** labels and data only. No copy explaining how a metric is computed, what a SERP feature is, or what the user should conclude. The user's words: _"niemanden bringt die methodik erklärung etwas! das ist schwachsinn und ai-slop!"_. Name a state ("du nicht zitiert", "hier nicht in Top 20"); never explain it. If you write a sentence rather than a noun phrase, delete it.
- **Test style:** `.vue` files are pinned by source-text assertions (`readFileSync` + `toContain`). Do NOT introduce `@vue/test-utils` mounting. Logic that needs real behavioral tests goes in `app/utils/*.ts` with tests in `app/utils/__tests__/` — the precedent is `app/utils/serp-snapshot-merge.ts`.
- **i18n:** German is primary. Every new key in **both** `i18n/locales/de.ts` and `en.ts`. No hardcoded German in `.vue`. All `Intl` formatters in this codebase hardcode `"de-DE"` — follow that, do not invent a third pattern.
- **Forbidden git commands:** `git stash`, `git stash pop`, `git checkout`, `git reset`, `git clean`, `git rebase`, `git commit --amend`. An earlier implementer ran an unscoped stash on this shared tree and entangled another process's work.
- **`git add` only the files a task names. Never `git add -A`.**
- **Never run `pnpm lint`** — it runs `prettier --write .` across the whole repo and reformats ~390 unrelated files. Use `npx eslint .` (currently 0 errors, 0 warnings).
- Unit: `pnpm vitest run --project unit <path>`. Full: `pnpm test:unit` (226 files / 1170 tests pass).
- Integration: `pnpm test:integration:batched` — **never** plain `test:integration`, never the whole integration project in one vitest process (Postgres `53200 Out of memory`).
- Typecheck: `pnpm nuxi typecheck`. **4 errors pre-exist** in `app/app.vue`, `PrototypeTrendChart.vue`, `daily-performance/[date].vue`. Add none.
- **`.itest` snapshots regenerate only under `test:integration:batched`.** Adding a field to a serialized DTO invalidates them and `test:unit` will never surface it. This has already cost this project two review rounds.
- **No DB-level enums.** Enum types live in code (Zod/TS), never `pgEnum`/`CREATE TYPE`.

---

## Phase 1 — Defects

### Task 1: Chart renders a hardcoded mockup date

`PrototypeTrendChart.vue:86` defaults `dateRangeLabel` to `"1. Mrz - 28. Mai 2025"`, a prototype placeholder. The detail page never passes the real label, so the header shows a fabricated range while the axis shows real dates a year apart.

**Files:**

- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`
- Modify: `app/components/app/PrototypeTrendChart.vue:86`
- Test: `app/pages/project-serp-keyword-detail.test.ts`

**Interfaces:**

- Consumes: `performanceFilters` (already on the page), `PROJECT_PERFORMANCE_PERIOD_OPTIONS`.
- Produces: nothing later tasks rely on.

- [ ] **Step 1: Write the failing test**

Add to `app/pages/project-serp-keyword-detail.test.ts`:

```ts
it("passes a real date-range-label to the chart instead of the hardcoded default", () => {
  expect(source).toContain(":date-range-label=");
  expect(source).toContain("chartDateRangeLabel");
});
```

And in `app/components/app/PrototypeTrendChart.test.ts` (create if absent, same source-assertion style):

```ts
it("has no fabricated default date range — an omitted label must not render a fake date", () => {
  const source = readFileSync(componentPath, "utf8");
  expect(source).not.toContain("1. Mrz - 28. Mai 2025");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-detail.test.ts app/components/app/PrototypeTrendChart.test.ts`
Expected: FAIL — no `:date-range-label=` on the detail page, and the placeholder string is present.

- [ ] **Step 3: Add the label computed to the detail page**

Mirror the rankings page (`rankings/index.vue`, which already does this):

```ts
const chartDateLabelFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const chartDateRangeLabel = computed(() => {
  const start = new Date(`${performanceFilters.value.startDate}T00:00:00.000Z`);
  const end = new Date(`${performanceFilters.value.endDate}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "";
  return `${chartDateLabelFormatter.format(start)} - ${chartDateLabelFormatter.format(end)}`;
});
```

Pass it on the chart: `:date-range-label="chartDateRangeLabel"`.

- [ ] **Step 4: Remove the misleading default**

In `PrototypeTrendChart.vue`, change the `withDefaults` entry for `dateRangeLabel` from `"1. Mrz - 28. Mai 2025"` to `""`. A missing label should render nothing, not a fabricated date.

**Before changing it, grep for other callers:** `grep -rn "AppPrototypeTrendChart" app/`. Any caller that relied on the default will now render an empty label rather than a wrong one — that is the intended outcome, but list those callers in your report so the controller knows which pages lost a (fake) label.

- [ ] **Step 5: Run to verify it passes**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-detail.test.ts app/components/app/PrototypeTrendChart.test.ts`
Expected: PASS.

- [ ] **Step 6: Full suite, typecheck, commit**

Run: `pnpm test:unit` and `pnpm nuxi typecheck`

```bash
git add "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue" app/components/app/PrototypeTrendChart.vue app/pages/project-serp-keyword-detail.test.ts app/components/app/PrototypeTrendChart.test.ts
git commit -m "fix(serp): stop the keyword chart rendering a mockup date

The chart's dateRangeLabel defaulted to a prototype placeholder and the
detail page never passed the real one, so the header showed March-May
2025 above an axis of 2026 dates. Removes the default so a future
omission renders nothing instead of a lie."
```

---

### Task 2: Double card border on the chart

`PrototypeTrendChart.vue:1000` is already `<div class="prototype-card overflow-hidden">`. The detail page wraps it in a second `prototype-card p-4`. The rankings page does not.

**Files:**

- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`
- Test: `app/pages/project-serp-keyword-detail.test.ts`

**Interfaces:** none.

- [ ] **Step 1: Write the failing test**

```ts
it("does not wrap the chart in a second card — the chart is already one", () => {
  expect(source).not.toMatch(
    /<div class="prototype-card p-4">\s*<AppPrototypeTrendChart/,
  );
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-detail.test.ts`
Expected: FAIL.

- [ ] **Step 3: Remove the wrapper**

Replace:

```vue
<div class="prototype-card p-4">
        <AppPrototypeTrendChart ... />
      </div>
```

with the bare `<AppPrototypeTrendChart ... />`, matching how `rankings/index.vue` renders it.

- [ ] **Step 4: Run, typecheck, commit**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-detail.test.ts && pnpm nuxi typecheck`

```bash
git add "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue" app/pages/project-serp-keyword-detail.test.ts
git commit -m "fix(serp): drop the duplicate card around the keyword chart"
```

---

### Task 3: Snapshot dates itself from the wrong column

`buildSnapshotFromRanking` sets `measuredAt`/`previousMeasuredAt` from `fetchedAt`. `upsertRanking`'s conflict `set:` block includes `fetchedAt: new Date()`, so re-measuring or reprocessing an older day stamps that row with today — two different days render as the same date. `date` is unique per `(serpKeywordId, date)` and is the correct semantic.

**Files:**

- Modify: `server/services/serp/ranking-shapes.ts:178-200`
- Modify: `server/services/serp/snapshot.ts` (pass `date` through)
- Test: `server/services/serp/__tests__/` — the file covering `buildSnapshotFromRanking` (find with `grep -rln buildSnapshotFromRanking server/`)

**Interfaces:**

- Consumes: `SerpRankingRow.date`. **Verify its runtime type first** — the column is Drizzle `date("date")`, which returns a `string` (`"YYYY-MM-DD"`) unless configured with `mode: "date"`. Check `server/db/schema.postgres.ts:210` and a sample row before writing the conversion.
- Produces: `SerpSnapshot.measuredAt` / `.previousMeasuredAt` unchanged in type (`string` / `string | null`) but now sourced from `date`.

- [ ] **Step 1: Write the failing test**

```ts
it("dates the snapshot by the day it represents, not when it was fetched", () => {
  const snapshot = buildSnapshotFromRanking(
    {
      date: "2026-08-02",
      items: [],
      features: [],
      featureItems: [],
      // reprocessed today — fetchedAt is deliberately a different day
      fetchedAt: new Date("2026-08-04T09:00:00.000Z"),
    },
    "example.com",
    {
      date: "2026-08-01",
      items: [],
      fetchedAt: new Date("2026-08-04T09:00:00.000Z"),
    },
  );

  expect(snapshot.measuredAt).toBe("2026-08-02");
  expect(snapshot.previousMeasuredAt).toBe("2026-08-01");
});
```

Adjust the exact argument shape to match the real signature — read it before writing.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit <that test file>`
Expected: FAIL — both values are the `fetchedAt` ISO timestamp.

- [ ] **Step 3: Implement**

Widen the parameter types to carry `date`, and source the two fields from it:

```ts
    measuredAt: ranking.date,
    // …
    previousMeasuredAt: previous?.date ?? null,
```

If `date` comes back as a `Date` rather than a string, normalize with `toISOString().slice(0, 10)` and say so in your report.

`snapshot.ts` passes whole rows through, so it needs no change beyond types compiling — confirm rather than assume.

- [ ] **Step 4: Check the consumer's formatter**

`SerpSnapshotList.vue`'s `formatSnapshotDate` currently parses an ISO timestamp. A bare `"2026-08-02"` parses as UTC midnight, which is fine, but verify the rendered date does not shift a day in a negative-offset timezone. If it can, parse with an explicit `T00:00:00.000Z` suffix as the codebase does elsewhere (`extremeCaption` in `[keyword].vue`).

- [ ] **Step 5: Run unit + integration**

Run: `pnpm test:unit`
Run: `pnpm test:integration:batched`

`SerpSnapshot` is serialized by `snapshot.get.ts`, so **integration snapshots will move**. Report every `.snap` that changed and confirm each delta is only the two date fields.

- [ ] **Step 6: Commit**

```bash
git add server/services/serp/ranking-shapes.ts server/services/serp/snapshot.ts server/services/serp/__tests__ server/api/projects/\[cuid\]/tracked-keywords/\[id\]/__tests__
git commit -m "fix(serp): date the snapshot by the day it represents

measuredAt read fetchedAt, which upsertRanking rewrites to now on every
conflict — so a reprocessed row reported today for an older SERP and two
distinct days rendered as the same date. date is unique per keyword-day."
```

---

## Phase 2 — Layout and KPI strip

### Task 4: Competitors on a SERP, and SERP movement

Two derived values the KPI strip and rail both need.

**Files:**

- Create: `server/services/serp/keyword-competitors.ts`
- Modify: `shared/types/serp-rankings.ts`
- Modify: `server/api/projects/[cuid]/tracked-keywords/[id]/snapshot.get.ts`
- Test: `server/services/serp/__tests__/keyword-competitors.test.ts`

**Interfaces:**

- Consumes: `trackedCompetitorRepo.listByProject(projectId)` → rows with `domain`, `label`; `normalizeDomain(input)` from `./competitors`; `SerpSnapshot.items`, `.previousItems`, `.ownRank`.
- Produces:

```ts
export type KeywordCompetitor = {
  domain: string;
  label: string | null;
  /** position on this SERP, null when the competitor doesn't rank here */
  rank: number | null;
  /** project-wide average from the competitors summary, null when unknown */
  avgPosition: number | null;
  /** positive = this many places ahead of the own result; null when either side is unranked */
  placesAhead: number | null;
};

export type SerpMovement = { entered: number; left: number };
```

Both are consumed by Tasks 5, 9 and 10.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import {
  computeSerpMovement,
  matchKeywordCompetitors,
} from "#server/services/serp/keyword-competitors";

describe("matchKeywordCompetitors", () => {
  const tracked = [
    { domain: "sophie-zahn.com", label: "Hauptkonkurrent" },
    { domain: "elisafoto.de", label: null },
  ];
  const items = [
    { rank: 2, domain: "www.sophie-zahn.com", url: "", title: "" },
    { rank: 18, domain: "example.com", url: "", title: "" },
  ];

  it("matches tracked competitors on the SERP, normalizing www", () => {
    const out = matchKeywordCompetitors(tracked, items, 18, new Map());
    const sophie = out.find((c) => c.domain === "sophie-zahn.com");

    expect(sophie?.rank).toBe(2);
    expect(sophie?.label).toBe("Hauptkonkurrent");
    expect(sophie?.placesAhead).toBe(16);
  });

  it("keeps a tracked competitor absent from this SERP, with null rank", () => {
    const out = matchKeywordCompetitors(tracked, items, 18, new Map());
    const elisa = out.find((c) => c.domain === "elisafoto.de");

    expect(elisa?.rank).toBeNull();
    expect(elisa?.placesAhead).toBeNull();
  });

  it("reports null placesAhead when the own domain does not rank", () => {
    const out = matchKeywordCompetitors(tracked, items, null, new Map());

    expect(
      out.find((c) => c.domain === "sophie-zahn.com")?.placesAhead,
    ).toBeNull();
  });
});

describe("computeSerpMovement", () => {
  it("counts urls that entered and left since the previous day", () => {
    const current = [
      { rank: 1, url: "a", domain: "a.de", title: "" },
      { rank: 2, url: "b", domain: "b.de", title: "" },
    ];
    const previous = [
      { rank: 1, url: "a", domain: "a.de", title: "" },
      { rank: 2, url: "c", domain: "c.de", title: "" },
    ];

    expect(computeSerpMovement(current, previous)).toEqual({
      entered: 1,
      left: 1,
    });
  });

  it("reports no movement when there is no previous measurement", () => {
    expect(
      computeSerpMovement(
        [{ rank: 1, url: "a", domain: "a.de", title: "" }],
        [],
      ),
    ).toEqual({
      entered: 0,
      left: 0,
    });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit server/services/serp/__tests__/keyword-competitors.test.ts`
Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement**

Create `server/services/serp/keyword-competitors.ts`:

```ts
import type { SerpResultItem } from "~~/shared/types/serp-rankings";
import { normalizeDomain } from "./competitors";

export type KeywordCompetitor = {
  domain: string;
  label: string | null;
  rank: number | null;
  avgPosition: number | null;
  placesAhead: number | null;
};

export type SerpMovement = { entered: number; left: number };

/**
 * Pairs the project's tracked competitors with their position on one SERP.
 * A competitor absent from this SERP is kept with a null rank — "not here"
 * is information, not a row to drop.
 */
export function matchKeywordCompetitors(
  tracked: readonly { domain: string; label: string | null }[],
  items: readonly Pick<SerpResultItem, "rank" | "domain">[],
  ownRank: number | null,
  avgPositionByDomain: ReadonlyMap<string, number | null>,
): KeywordCompetitor[] {
  const bestRankByDomain = new Map<string, number>();
  for (const item of items) {
    const key = normalizeDomain(item.domain);
    const existing = bestRankByDomain.get(key);
    if (existing === undefined || item.rank < existing) {
      bestRankByDomain.set(key, item.rank);
    }
  }

  return tracked.map((competitor) => {
    const key = normalizeDomain(competitor.domain);
    const rank = bestRankByDomain.get(key) ?? null;
    return {
      domain: key,
      label: competitor.label,
      rank,
      avgPosition: avgPositionByDomain.get(key) ?? null,
      placesAhead: rank !== null && ownRank !== null ? ownRank - rank : null,
    };
  });
}

/** URLs that entered or left the SERP since the previous measured day. */
export function computeSerpMovement(
  items: readonly Pick<SerpResultItem, "url">[],
  previousItems: readonly Pick<SerpResultItem, "url">[],
): SerpMovement {
  if (previousItems.length === 0) return { entered: 0, left: 0 };

  const now = new Set(items.map((i) => i.url));
  const before = new Set(previousItems.map((i) => i.url));

  let entered = 0;
  for (const url of now) if (!before.has(url)) entered += 1;

  let left = 0;
  for (const url of before) if (!now.has(url)) left += 1;

  return { entered, left };
}
```

Note `placesAhead` is positive when the competitor is _ahead_ (lower rank number). A competitor behind you yields a negative number — the UI decides how to show that.

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm vitest run --project unit server/services/serp/__tests__/keyword-competitors.test.ts`
Expected: PASS.

- [ ] **Step 5: Extend the snapshot DTO and endpoint**

Add to `SerpSnapshot` in `shared/types/serp-rankings.ts`:

```ts
  /** Tracked competitors paired with their position on this SERP; entries with a null rank don't rank here. */
  competitors: KeywordCompetitor[];
  /** URLs that entered/left since previousMeasuredAt. Both 0 when there is no previous day. */
  movement: SerpMovement;
```

Import the two types, or redeclare them in `shared/types` and have the service import from there — pick one and keep a single definition. Say which in your report.

In `snapshot.get.ts`, after building the snapshot, load tracked competitors and their summaries and attach both fields. Reuse the existing competitors service for `avgPosition` rather than recomputing it.

- [ ] **Step 6: Run both suites**

Run: `pnpm test:unit`
Run: `pnpm test:integration:batched`

`SerpSnapshot` gained two fields — **snapshot `.snap` files will move.** Report each changed file and confirm the delta is only `competitors` and `movement`.

- [ ] **Step 7: Commit**

```bash
git add server/services/serp/keyword-competitors.ts server/services/serp/__tests__/keyword-competitors.test.ts shared/types/serp-rankings.ts "server/api/projects/[cuid]/tracked-keywords/[id]/snapshot.get.ts" server/api/projects/\[cuid\]/tracked-keywords/\[id\]/__tests__
git commit -m "feat(serp): competitors and movement on the keyword snapshot

Pairs tracked competitors with their position on one SERP, keeping the
ones that don't rank here with a null rank. Movement counts URLs that
entered and left since the previous measured day, from previousItems
that were already being loaded."
```

---

### Task 5: KPI strip — eight cards

**Files:**

- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`
- Modify: `i18n/locales/de.ts`, `en.ts`
- Test: `app/pages/project-serp-keyword-detail.test.ts`

**Interfaces:**

- Consumes: `KeywordRankingDetail` (`position`, `change`, `avgPosition`, `avgPositionDelta`, `bestPosition(Date)`, `worstPosition(Date)`, `searchVolume`, `gscClicks`, `features`), `SerpSnapshot.competitors` / `.movement` / `.featureOwnership` (Task 4).
- Produces: nothing later tasks rely on.

- [ ] **Step 1: Write the failing test**

```ts
it("renders eight KPI cards, each answering a different question", () => {
  expect(source).toContain("kpi.range");
  expect(source).toContain("kpi.competitorsOnSerp");
  expect(source).toContain("kpi.serpMovement");
  expect(source).toContain("kpi.searchVolume");
  expect(source).toContain("kpi.serpFeatures");
});

it("merges best and worst onto one card — it is one span, not two values", () => {
  expect(source).toContain("kpi.bestWorst");
  expect(source).not.toContain('key: "worst"');
});

it("cards drive the chart, matching the rankings page", () => {
  expect(source).toContain(":selectable=");
  expect(source).toContain("toggleChartMetric");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-detail.test.ts`
Expected: FAIL.

- [ ] **Step 3: Add i18n keys**

Under `serp.detail` in `de.ts`:

```ts
      kpi: {
        current: "Aktuelle Position",
        avg: "Ø Position",
        bestWorst: "Beste / Schlechteste",
        range: "Spannweite",
        rangePlaces: "Plätze",
        competitorsOnSerp: "Competitors auf dieser SERP",
        competitorsTracked: "von {total} verfolgt",
        competitorsAhead: "{count} über dir",
        serpMovement: "SERP-Bewegung",
        movementChanges: "Wechsel",
        movementDetail: "{entered} neu · {left} raus",
        searchVolume: "Suchvolumen",
        searchVolumeUnit: "/ Mon",
        gscClicks: "GSC {clicks} Klicks · 28 Tage",
        serpFeatures: "SERP-Features",
        featuresPresent: "vorhanden",
        featuresOwned: "{count} deins",
      },
```

`en.ts`: `"Current position"`, `"Avg. position"`, `"Best / worst"`, `"Range"`, `"places"`, `"Competitors on this SERP"`, `"of {total} tracked"`, `"{count} ahead of you"`, `"SERP movement"`, `"changes"`, `"{entered} new · {left} gone"`, `"Search volume"`, `"/ mo"`, `"GSC {clicks} clicks · 28 days"`, `"SERP features"`, `"present"`, `"{count} yours"`.

- [ ] **Step 4: Rewrite `kpiCards`**

Replace the four-card computed with eight. `AppMetricCard` already supports `label`, `value`, `change`, `tone`, `caption`, `unit`, `selectable`, `selected`, `accentColor` — no component change needed.

```ts
const kpiCards = computed(() => {
  const d = detail.value;
  if (!d) return [];
  const s = snapshot.value;

  const range =
    d.bestPosition !== null && d.worstPosition !== null
      ? d.worstPosition - d.bestPosition
      : null;

  const competitors = s?.competitors ?? [];
  const present = competitors.filter((c) => c.rank !== null);
  const ahead = present.filter((c) => (c.placesAhead ?? 0) > 0);

  const ownedFeatureCount = s
    ? Object.values(s.featureOwnership).filter((v) => v === "owned").length
    : 0;

  return [
    {
      key: "current",
      label: t("serp.detail.kpi.current"),
      value: d.position ?? "—",
      change: formatTrendChange(d.change),
      tone: metricChangeTone(d.change ?? undefined, { lowerIsBetter: true }),
      caption: undefined,
      metric: "exactRank" as PerformanceChartMetric | null,
    },
    {
      key: "avg",
      label: t("serp.detail.kpi.avg"),
      value: d.avgPosition ?? "—",
      change: formatTrendChange(d.avgPositionDelta),
      tone: metricChangeTone(d.avgPositionDelta ?? undefined, {
        lowerIsBetter: true,
      }),
      caption: undefined,
      metric: null,
    },
    {
      key: "bestWorst",
      label: t("serp.detail.kpi.bestWorst"),
      value: `${d.bestPosition ?? "—"} / ${d.worstPosition ?? "—"}`,
      change: undefined,
      tone: undefined,
      caption:
        [
          extremeCaption(d.bestPositionDate),
          extremeCaption(d.worstPositionDate),
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
      metric: null,
    },
    {
      key: "range",
      label: t("serp.detail.kpi.range"),
      value: range ?? "—",
      unit: range !== null ? t("serp.detail.kpi.rangePlaces") : undefined,
      change: undefined,
      tone: undefined,
      caption: undefined,
      metric: null,
    },
    {
      key: "competitors",
      label: t("serp.detail.kpi.competitorsOnSerp"),
      value: present.length,
      unit: t("serp.detail.kpi.competitorsTracked", {
        total: competitors.length,
      }),
      change: undefined,
      tone: undefined,
      caption:
        ahead.length > 0
          ? t("serp.detail.kpi.competitorsAhead", { count: ahead.length })
          : undefined,
      metric: null,
    },
    {
      key: "movement",
      label: t("serp.detail.kpi.serpMovement"),
      value: (s?.movement.entered ?? 0) + (s?.movement.left ?? 0),
      unit: t("serp.detail.kpi.movementChanges"),
      change: undefined,
      tone: undefined,
      caption: s
        ? t("serp.detail.kpi.movementDetail", {
            entered: s.movement.entered,
            left: s.movement.left,
          })
        : undefined,
      metric: null,
    },
    {
      key: "volume",
      label: t("serp.detail.kpi.searchVolume"),
      value: d.searchVolume ?? "—",
      unit: t("serp.detail.kpi.searchVolumeUnit"),
      change: undefined,
      tone: undefined,
      caption:
        d.gscClicks !== null
          ? t("serp.detail.kpi.gscClicks", { clicks: d.gscClicks })
          : undefined,
      metric: null,
    },
    {
      key: "features",
      label: t("serp.detail.kpi.serpFeatures"),
      value: d.features.length,
      unit: t("serp.detail.kpi.featuresPresent"),
      change: undefined,
      tone: undefined,
      caption:
        ownedFeatureCount > 0
          ? t("serp.detail.kpi.featuresOwned", { count: ownedFeatureCount })
          : undefined,
      metric: null,
    },
  ];
});
```

Template — the 4-column grid matches the rankings page:

```vue
<div
  class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-4"
>
        <AppMetricCard
          v-for="card in kpiCards"
          :key="card.key"
          :label="card.label"
          :value="String(card.value)"
          :unit="card.unit"
          :change="card.change"
          :tone="card.tone"
          :caption="card.caption"
          :selectable="card.metric !== null"
          :selected="card.metric !== null && selectedChartMetrics.includes(card.metric)"
          @toggle="toggleChartMetric(card.metric)"
        />
      </div>
```

Add `selectedChartMetrics` / `toggleChartMetric` mirroring `rankings/index.vue`. Only `current` maps to a chart metric today (`exactRank`); the others pass `metric: null` and render unselectable. Do not invent chart metrics that the history endpoint does not return.

- [ ] **Step 5: Run, typecheck, commit**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-detail.test.ts && pnpm test:unit && pnpm nuxi typecheck`

```bash
git add "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue" app/pages/project-serp-keyword-detail.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): eight KPI cards on the keyword detail page

The four cards said one thing four ways. Best and worst merge onto one
card because they are one span; the freed slots carry range, competitors
on this SERP, SERP movement, search volume and feature count."
```

---

### Task 6: Two-stage layout, tracking dialog, Realitäts-Check removal

**Files:**

- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`
- Modify: `i18n/locales/de.ts`, `en.ts`
- Test: `app/pages/project-serp-keyword-detail.test.ts`

**Interfaces:**

- Consumes: `AppKeywordTrackingPanel` (unchanged — it already emits `patch` and does no fetching).
- Produces: nothing later tasks rely on.

- [ ] **Step 1: Write the failing test**

```ts
it("moves tracking configuration into a dialog, out of the page body", () => {
  expect(source).toContain("trackingDialogOpen");
  expect(source).toContain("<Dialog");
  expect(source).toContain("AppKeywordTrackingPanel");
});

it("drops the Realitäts-Check card — GSC average becomes a line beside the rank", () => {
  expect(source).not.toContain("gscComparisonTitle");
  expect(source).not.toContain("gscComparison");
});

it("lays the page out in two stages", () => {
  expect(source).toContain("md:grid-cols-[210px_1fr]");
  expect(source).toContain("xl:grid-cols-[1fr_290px]");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-detail.test.ts`
Expected: FAIL.

- [ ] **Step 3: i18n**

```ts
      trackingDialogTitle: "Tracking",
      trackingButton: "Tracking",
      gscAvgInline: "GSC Ø {value}",
```

`en.ts`: `"Tracking"`, `"Tracking"`, `"GSC avg {value}"`.

- [ ] **Step 4: Move the panel into a dialog**

```ts
const trackingDialogOpen = ref(false);
```

In the page header actions, beside the date-range filter:

```vue
<Button variant="outline" size="sm" @click="trackingDialogOpen = true">
          {{ $t("serp.detail.trackingButton") }}
        </Button>
```

And the dialog, following `keywords/groups/index.vue`'s existing pattern:

```vue
<Dialog v-model:open="trackingDialogOpen">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>{{ $t("serp.detail.trackingDialogTitle") }}</DialogTitle>
        </DialogHeader>
        <AppKeywordTrackingPanel
          v-if="detail"
          :detail="detail"
          :groups="groupsData.groups"
          :pages="pageOptions.pages"
          @patch="onTrackingPatch"
        />
      </DialogContent>
    </Dialog>
```

`KeywordTrackingPanel` renders its own `prototype-card` wrapper — inside a dialog that is a second frame. Remove the wrapper from the component **only if** no other caller depends on it (`grep -rn "AppKeywordTrackingPanel" app/`). If it has no other caller, drop the card class; note what you found.

- [ ] **Step 5: Delete the Realitäts-Check card**

Remove the card markup, the `gscComparison` computed, and the `serp.detail.gscComparisonTitle` key from both locales. Add the GSC average as a caption line under the rank in stage 1 instead, using `gscAvgInline`.

Grep each removed key for other consumers before deleting it.

- [ ] **Step 6: Restructure the template**

Stage 1 — rank and chart:

```vue
      <div class="grid gap-4 md:grid-cols-[210px_1fr]">
        <div class="prototype-card p-4">
          <div class="text-3xl font-bold tabular-nums">{{ detail?.position ?? "—" }}</div>
          <AppRankDeltaCell :change="detail?.change ?? null" />
          <p class="mt-2 text-xs text-muted-foreground">
            {{ $t("serp.detail.gscAvgInline", { value: detail?.gscAvgPosition ?? "—" }) }}
          </p>
        </div>
        <AppPrototypeTrendChart
          :trend="chartTrend"
          :date-range="dateRange"
          :date-range-label="chartDateRangeLabel"
          :selected-metrics="selectedChartMetrics"
        />
      </div>
```

Stage 2 — SERP and rail. The rail is filled by Task 10; for now render the snapshot in the main column and leave the rail column with the features block that already exists:

```vue
      <div class="grid gap-4 xl:grid-cols-[1fr_290px]">
        <div class="prototype-card p-4">
          <AppSerpSnapshotList v-if="snapshot" :snapshot="snapshot" />
          <p v-else class="text-xs text-muted-foreground">{{ $t("serp.detail.noSnapshot") }}</p>
        </div>
        <div class="prototype-card space-y-2 p-4">
          <!-- existing features block moves here -->
        </div>
      </div>
```

- [ ] **Step 7: Run, typecheck, commit**

Run: `pnpm test:unit && pnpm nuxi typecheck`

```bash
git add "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue" app/components/app/KeywordTrackingPanel.vue app/pages/project-serp-keyword-detail.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "refactor(serp): two-stage layout, tracking behind a dialog

Configuration was stranded mid-page between two analysis sections. The
Realitäts-Check card loses its reason to exist once its prose is gone —
the GSC average becomes a line beside the real rank."
```

---

## Phase 3 — SERP rendering

### Task 7: Render the organic result like a search result

`SerpSnapshotList` reads six of the twelve fields it stores. `links`, `highlighted`, `isFeaturedSnippet` and `rankAbsolute` are captured on every row and never shown.

**Files:**

- Create: `app/components/app/SerpResultRow.vue`
- Create: `app/utils/serp-snippet.ts`
- Modify: `app/components/app/SerpSnapshotList.vue`
- Test: `app/utils/__tests__/serp-snippet.test.ts`, `app/components/app/SerpResultRow.test.ts`

**Interfaces:**

- Consumes: `SerpResultItem` (`title`, `url`, `domain`, `description`, `breadcrumb`, `highlighted`, `links`, `isFeaturedSnippet`).
- Produces: `<AppSerpResultRow :item :is-own :is-competitor :competitor-label>`; `splitSnippetByHighlights(text, terms): { text: string; bold: boolean }[]`.

- [ ] **Step 1: Write the failing test for the snippet splitter**

```ts
import { describe, expect, it } from "vitest";
import { splitSnippetByHighlights } from "~/utils/serp-snippet";

describe("splitSnippetByHighlights", () => {
  it("marks highlighted terms as bold segments", () => {
    expect(
      splitSnippetByHighlights("Hochzeitsfotograf in Jena", ["Jena"]),
    ).toEqual([
      { text: "Hochzeitsfotograf in ", bold: false },
      { text: "Jena", bold: true },
    ]);
  });

  it("matches case-insensitively but preserves the original casing", () => {
    expect(splitSnippetByHighlights("Jena und jena", ["JENA"])).toEqual([
      { text: "Jena", bold: true },
      { text: " und ", bold: false },
      { text: "jena", bold: true },
    ]);
  });

  it("treats regex metacharacters in a term literally", () => {
    expect(splitSnippetByHighlights("Preis (ab 500€)", ["(ab 500€)"])).toEqual([
      { text: "Preis ", bold: false },
      { text: "(ab 500€)", bold: true },
    ]);
  });

  it("returns one plain segment when there are no terms", () => {
    expect(splitSnippetByHighlights("Text", [])).toEqual([
      { text: "Text", bold: false },
    ]);
  });

  it("returns an empty array for empty text", () => {
    expect(splitSnippetByHighlights("", ["Jena"])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit app/utils/__tests__/serp-snippet.test.ts`
Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement the splitter**

```ts
/**
 * Splits a snippet into plain and bold segments using DataForSEO's
 * `highlighted` terms — the same words Google bolds. Returns segments rather
 * than HTML so the template can render them without v-html.
 */
export function splitSnippetByHighlights(
  text: string,
  terms: readonly string[],
): { text: string; bold: boolean }[] {
  if (!text) return [];
  const usable = terms.filter((t) => t.trim().length > 0);
  if (usable.length === 0) return [{ text, bold: false }];

  // Longest first so "Hochzeitsfotograf" wins over "Hochzeit".
  const pattern = [...usable]
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");

  const segments: { text: string; bold: boolean }[] = [];
  const regex = new RegExp(`(${pattern})`, "gi");
  let lastIndex = 0;

  for (const match of text.matchAll(regex)) {
    const start = match.index!;
    if (start > lastIndex) {
      segments.push({ text: text.slice(lastIndex, start), bold: false });
    }
    segments.push({ text: match[0], bold: true });
    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), bold: false });
  }
  return segments;
}
```

Rendering segments (not `v-html`) is deliberate: snippet text is third-party content and must never reach `v-html`.

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm vitest run --project unit app/utils/__tests__/serp-snippet.test.ts`
Expected: PASS.

- [ ] **Step 5: Build the row component**

`app/components/app/SerpResultRow.vue` — props `{ item: SerpResultItem; isOwn: boolean; isCompetitor: boolean; competitorLabel: string | null; rankDelta: number | null; isNew: boolean }`, rendering: favicon initial from `domain`, site line (`domain` + optional competitor chip + delta), breadcrumb path, title, snippet segments, and `links` as a two-column sitelink list. `isFeaturedSnippet` gets a distinct treatment.

Its test asserts, in source-text style:

```ts
it("renders the fields the snapshot has always stored but never shown", () => {
  expect(source).toContain("splitSnippetByHighlights");
  expect(source).toContain("item.links");
  expect(source).toContain("isFeaturedSnippet");
});

it("never passes third-party snippet text through v-html", () => {
  expect(source).not.toContain("v-html");
});
```

- [ ] **Step 6: Swap it into the list, run, commit**

Replace the inline organic markup in `SerpSnapshotList.vue` with `<AppSerpResultRow>`. Keep the existing merge/window logic in `app/utils/serp-snapshot-merge.ts` untouched — it was fixed across two rounds and ordering is not this task's concern.

Run: `pnpm test:unit && pnpm nuxi typecheck`

```bash
git add app/components/app/SerpResultRow.vue app/components/app/SerpResultRow.test.ts app/utils/serp-snippet.ts app/utils/__tests__/serp-snippet.test.ts app/components/app/SerpSnapshotList.vue
git commit -m "feat(serp): render the SERP result like a search result

Sitelinks, bolded query terms and featured-snippet state were captured
on every row and never shown. Snippet highlighting renders as segments
rather than v-html — the text is third-party content."
```

---

### Task 8: Feature blocks carry their content

**Files:**

- Create: `app/components/app/SerpFeatureBlock.vue`
- Modify: `app/components/app/SerpSnapshotList.vue`
- Modify: `i18n/locales/de.ts`, `en.ts`
- Test: `app/components/app/SerpFeatureBlock.test.ts`

**Interfaces:**

- Consumes: `SerpFeatureItem[]` grouped by `type`, plus `featureOwnership[type]`.
- Produces: `<AppSerpFeatureBlock :type :items :ownership>`.

- [ ] **Step 1: Write the failing test**

```ts
it("renders the block's own items, not just its type", () => {
  expect(source).toContain("props.items");
  expect(source).toContain("item.title");
  expect(source).toContain("item.domain");
});

it("names ownership as a state, without explaining it", () => {
  expect(source).toContain("featureBlock.notCited");
  expect(source).not.toMatch(/erklär|bedeutet|weil /i);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/SerpFeatureBlock.test.ts`
Expected: FAIL.

- [ ] **Step 3: i18n**

```ts
        featureBlock: {
          notCited: "du nicht zitiert",
          notListed: "du nicht gelistet",
          owned: "du dabei",
          itemCount: "{count} Einträge",
        },
```

`en.ts`: `"you're not cited"`, `"you're not listed"`, `"you're in"`, `"{count} entries"`.

These name a state. Do not extend them into sentences.

- [ ] **Step 4: Build the component and swap it in**

The block renders its type label, an ownership state chip driven by `ownership` (`"owned" | "present" | undefined`), and its items — `title` and `domain` per entry. `ai_overview` shows citation chips; the rest show a list.

In `SerpSnapshotList.vue`, feature rows currently render inline. Group consecutive feature rows of the same `type` and render one `<AppSerpFeatureBlock>` per group, preserving the sort position established by `serp-snapshot-merge.ts`. **Do not change the sort or window logic** — grouping happens at render time.

- [ ] **Step 5: Run, typecheck, commit**

Run: `pnpm test:unit && pnpm nuxi typecheck`

```bash
git add app/components/app/SerpFeatureBlock.vue app/components/app/SerpFeatureBlock.test.ts app/components/app/SerpSnapshotList.vue i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): feature blocks carry their content

An AI overview showed as a type label; now it shows its citations and
whether the own domain is among them. Same for local pack and PAA."
```

---

## Phase 4 — Competitors

### Task 9: Mark tracked competitors in the SERP

**Files:**

- Modify: `app/components/app/SerpSnapshotList.vue`
- Test: `app/components/app/SerpSnapshotList.test.ts`

**Interfaces:**

- Consumes: `SerpSnapshot.competitors` (Task 4), `<AppSerpResultRow>`'s `isCompetitor` / `competitorLabel` props (Task 7).

- [ ] **Step 1: Write the failing test**

```ts
it("marks tracked competitors in the SERP with their label", () => {
  expect(source).toContain("competitorByDomain");
  expect(source).toContain(":is-competitor=");
  expect(source).toContain(":competitor-label=");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/SerpSnapshotList.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

```ts
const competitorByDomain = computed(() => {
  const map = new Map<string, { label: string | null }>();
  for (const c of props.snapshot.competitors) {
    if (c.rank !== null) map.set(c.domain, { label: c.label });
  }
  return map;
});
```

Match rows through the same normalization `isOwnDomain` already uses — a competitor's `www.` subdomain must match, exactly as the own domain does. Reuse that helper rather than writing a second comparison; the two disagreeing about one domain is a bug this codebase has already shipped once.

- [ ] **Step 4: Run, commit**

Run: `pnpm test:unit && pnpm nuxi typecheck`

```bash
git add app/components/app/SerpSnapshotList.vue app/components/app/SerpSnapshotList.test.ts
git commit -m "feat(serp): mark tracked competitors in the SERP snapshot"
```

---

### Task 10: Competitor rail and chart line

**Files:**

- Create: `app/components/app/KeywordCompetitorRail.vue`
- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`
- Modify: `i18n/locales/de.ts`, `en.ts`
- Test: `app/components/app/KeywordCompetitorRail.test.ts`

**Interfaces:**

- Consumes: `SerpSnapshot.competitors`, `.movement`, `.featureOwnership`.
- Produces: `<AppKeywordCompetitorRail :competitors :movement :own-rank>`.

- [ ] **Step 1: Write the failing test**

```ts
it("shows each competitor's position here against their project-wide average", () => {
  expect(source).toContain("competitor.rank");
  expect(source).toContain("competitor.avgPosition");
  expect(source).toContain("rail.placesAhead");
});

it("keeps competitors absent from this SERP visible", () => {
  expect(source).toContain("rail.notHere");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/KeywordCompetitorRail.test.ts`
Expected: FAIL.

- [ ] **Step 3: i18n**

```ts
        rail: {
          competitorsTitle: "Competitors auf dieser SERP",
          movementTitle: "Bewegung",
          placesAhead: "{count} vor dir",
          placesBehind: "{count} hinter dir",
          notHere: "hier nicht in Top 20",
          projectAvg: "projektweit Ø {value}",
        },
```

`en.ts`: `"Competitors on this SERP"`, `"Movement"`, `"{count} ahead of you"`, `"{count} behind you"`, `"not in the top 20 here"`, `"project avg {value}"`.

- [ ] **Step 4: Build the rail and place it in stage 2**

Competitors ranking here sort by `rank` ascending; absent ones render last, dimmed, with `notHere`. `placesAhead` is positive when ahead — render `placesBehind` with the absolute value when negative.

Replace Task 6's placeholder rail column with `<AppKeywordCompetitorRail>`, keeping the features block beneath it.

- [ ] **Step 5: Chart line for the leading competitor**

`AppPrototypeTrendChart` renders series from `PerformanceTrendPoint`. A competitor rank series is **not** available from the history endpoint today.

**Decide and report:** either (a) skip the chart line entirely this task, or (b) add a competitor rank series to `getTrackedKeywordHistory`. Do not fake a series from a single current value — a line drawn from one point implies history that was never measured. If in doubt, choose (a) and say so; the rail already carries the comparison.

- [ ] **Step 6: Run, typecheck, commit**

Run: `pnpm test:unit && pnpm nuxi typecheck`

```bash
git add app/components/app/KeywordCompetitorRail.vue app/components/app/KeywordCompetitorRail.test.ts "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue" i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): competitor rail on the keyword detail page

Position here against the project-wide average, and the gap to the own
result. A tracked competitor absent from this SERP stays listed — that
is information too."
```

---

### Task 11: Track a competitor from the SERP

**Files:**

- Modify: `app/components/app/SerpResultRow.vue`
- Modify: `app/components/app/SerpSnapshotList.vue`
- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`
- Modify: `i18n/locales/de.ts`, `en.ts`
- Test: `app/components/app/SerpSnapshotList.test.ts`

**Interfaces:**

- Consumes: the existing `POST /api/projects/{cuid}/competitors` endpoint — read `competitors/index.post.ts` for its exact body shape before wiring. `AGGREGATOR_DOMAIN_BLOCKLIST` from `~~/shared/utils/aggregator-domain-blocklist`.

- [ ] **Step 1: Write the failing test**

```ts
it("offers tracking an untracked domain straight from its row", () => {
  expect(source).toContain("track-competitor");
  expect(source).toContain("AGGREGATOR_DOMAIN_BLOCKLIST");
});

it("does not offer to track the own domain", () => {
  expect(source).toContain("!isOwnDomain(");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/SerpSnapshotList.test.ts`
Expected: FAIL.

- [ ] **Step 3: i18n**

```ts
        trackCompetitor: "verfolgen",
        aggregatorDomain: "Aggregator",
```

`en.ts`: `"track"`, `"Aggregator"`.

- [ ] **Step 4: Implement**

`SerpResultRow` emits `track-competitor` with the domain. The action shows only when the row is neither the own domain nor an already-tracked competitor. A domain on `AGGREGATOR_DOMAIN_BLOCKLIST` renders the disabled `aggregatorDomain` label instead of an action — the suggestion endpoint filters those anyway.

The page POSTs, then refreshes the snapshot. **Wrap the POST in try/catch and surface a failure** — the pattern is `keywords/groups/index.vue`'s `errorMessage` + `role="alert"`. A silent failure on a write is a defect this project has already fixed twice.

- [ ] **Step 5: Run, typecheck, commit**

Run: `pnpm test:unit && pnpm nuxi typecheck`

```bash
git add app/components/app/SerpResultRow.vue app/components/app/SerpSnapshotList.vue "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue" app/components/app/SerpSnapshotList.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): track a competitor from the SERP row

The detail page is where you discover who beats you and was the only
place with no way to start tracking them."
```

---

### Task 12: Full-suite verification

- [ ] **Step 1: Unit suite**

Run: `pnpm test:unit`
Expected: PASS. Any failure is a real regression — fix it, do not skip the test.

- [ ] **Step 2: Integration suite**

Run: `pnpm test:integration:batched`
Expected: PASS, `EXIT_CODE=0`, all batches. Tasks 3 and 4 both changed `SerpSnapshot`, so confirm every `.snap` delta is accounted for.

- [ ] **Step 3: Typecheck and lint**

Run: `pnpm nuxi typecheck` — expected: the same 4 pre-existing errors, no more.
Run: `npx eslint .` — expected: 0 errors. **Do not run `pnpm lint`.**

- [ ] **Step 4: Manual check**

With the dev server on port 9999, open a keyword detail page and confirm:

- The chart header date matches its own axis.
- One border around the chart.
- The snapshot header shows two different dates.
- Eight KPI cards.
- Tracking opens in a dialog; no settings in the page body.
- No Realitäts-Check card.
- Results show sitelinks and bolded query terms; feature blocks show content.
- Tracked competitors are marked; the rail shows positions; `+ verfolgen` appears on untracked rows.

- [ ] **Step 5: Commit any fixes**

Stage only the files you actually changed — `git add -A` is forbidden by the
Global Constraints, and `npx eslint .` never rewrites files, so an unexpected
modification is a signal to investigate rather than to stage.

```bash
git add <the specific files you fixed>
git commit -m "fix(serp): resolve regressions surfaced by the full suite"
```

---

## Notes for the implementer

**Tests here assert source text, not behavior.** `expect(source).toContain(...)` breaks when a string moves even if behavior is right. When one fails after a change this plan asked for, read the assertion before assuming the code is wrong.

**Two tasks change a serialized DTO** (3 and 4). Both must run `pnpm test:integration:batched` and account for every `.snap` that moves. `pnpm test:unit` cannot see stale integration snapshots — this has already cost this project two review rounds.

**The copy rule is absolute.** Labels name a state; they never explain one. The user rejected an entire card's worth of methodology prose, and the reaction was not mild.
