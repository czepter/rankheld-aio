# Competitors Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the competitors page — today a bare list of untracked suggestion domains — with a four-zone board: share-of-voice trend, ranking with the project's own domain pinned first, a keyword-by-competitor matrix, and discovery demoted to a panel.

**Architecture:** One new read service (`competitor-board.ts`) reduces ranking rows that are already loaded today and discarded, treating the project's own domain as just another participant. One new endpoint serves all three zones from a single scan. Three new presentational components plus a suggestions panel; pure logic lives in `shared/utils/competitor-board.ts` and is tested without Vue.

**Tech Stack:** Nuxt 4 / Vue 3 `<script setup>`, Drizzle + Postgres, vitest (`unit` project), Tailwind v4 with CSS custom properties, `@nuxtjs/i18n` (de + en).

**Spec:** `docs/superpowers/specs/2026-08-06-competitors-board-design.md`

## Global Constraints

- Tests run with `pnpm test:unit` (vitest project `unit`). Integration tests (`*.itest.ts`) are out of scope for this plan.
- **Component tests in this repo are source-text assertions**, not mounted components: `readFileSync(resolve(import.meta.dirname, "X.vue"), "utf8")` then `expect(source).toContain(...)`. Follow that idiom — see `app/components/app/KeywordCompetitorRail.test.ts`.
- No German (or any) copy hardcoded in components. Every string goes through `$t(...)` / `t(...)` under the `serp.competitors.*` namespace in `i18n/locales/de.ts` and `i18n/locales/en.ts`. Existing component tests assert `expect(source).not.toMatch(/[äöüßÄÖÜ]/)` — keep that assertion in every new component test.
- Server code must not import from `app/`. Date-range parsing uses `server/utils/project-performance-filters.ts` (`getProjectPerformanceRequestFilters`, `getProjectPerformanceComparisonDateRange`).
- Colour rules from the spec, enforced in review: `--primary` (yellow) appears exactly twice on the page — the "add competitor" button and the own chart line. Green/red is reserved for competitive standing. Colour is never the sole carrier of meaning: matrix cells always show the number, deltas always show the sign.
- Tie threshold is **±2 places**; unranked position constant is **101**. Both exported from `shared/utils/competitor-board.ts`, never inlined.
- Run `pnpm lint` before each commit; the repo's CI runs prettier and eslint and the working tree must stay clean.
- Commit after every task. Never combine two tasks in one commit.

---

### Task 1: Pure board maths

**Files:**

- Create: `shared/utils/competitor-board.ts`
- Test: `shared/utils/__tests__/competitor-board.test.ts`

**Interfaces:**

- Consumes: nothing.
- Produces:
  - `UNRANKED_POSITION: 101`
  - `CELL_TIE_THRESHOLD: 2`
  - `type CompetitorCellState = "ahead" | "tie" | "behind" | "absent"`
  - `classifyCompetitorCell(ownPosition: number | null, competitorPosition: number | null): CompetitorCellState`
  - `competitorGapScore(ownPosition: number | null, competitorPositions: readonly (number | null)[], volume: number | null): number`
  - `weekStartIso(date: string): string`
  - `shouldDownsampleToWeeks(startDate: string, endDate: string): boolean`

- [ ] **Step 1: Write the failing test**

Create `shared/utils/__tests__/competitor-board.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import {
  CELL_TIE_THRESHOLD,
  classifyCompetitorCell,
  competitorGapScore,
  shouldDownsampleToWeeks,
  UNRANKED_POSITION,
  weekStartIso,
} from "../competitor-board";

describe("classifyCompetitorCell", () => {
  it("calls a gap of exactly the threshold a tie", () => {
    expect(CELL_TIE_THRESHOLD).toBe(2);
    expect(classifyCompetitorCell(4, 6)).toBe("tie");
    expect(classifyCompetitorCell(6, 4)).toBe("tie");
  });

  it("calls one place past the threshold a win or a loss", () => {
    expect(classifyCompetitorCell(4, 7)).toBe("ahead");
    expect(classifyCompetitorCell(7, 4)).toBe("behind");
  });

  it("treats an unranked own domain as behind any placed competitor", () => {
    expect(classifyCompetitorCell(null, 100)).toBe("behind");
    expect(classifyCompetitorCell(null, 1)).toBe("behind");
  });

  it("treats an unranked competitor as behind when the project ranks", () => {
    expect(classifyCompetitorCell(100, null)).toBe("ahead");
  });

  it("leaves a cell unmarked when neither side ranks", () => {
    expect(classifyCompetitorCell(null, null)).toBe("absent");
  });
});

describe("competitorGapScore", () => {
  it("counts only the competitors that are ahead", () => {
    // own 10; competitors at 2 (gap 8) and 30 (no gap). volume 0 -> weight log10(10) = 1
    expect(competitorGapScore(10, [2, 30], 0)).toBe(8);
  });

  it("weights the gap by search volume", () => {
    // log10(990 + 10) = 3
    expect(competitorGapScore(10, [2], 990)).toBe(24);
  });

  it("uses weight 1 when volume is unknown rather than dropping the keyword", () => {
    expect(competitorGapScore(10, [2], null)).toBe(8);
  });

  it("scores an unranked own domain against ranked competitors highest", () => {
    const unranked = competitorGapScore(null, [1], 0);
    const ranked = competitorGapScore(50, [1], 0);
    expect(UNRANKED_POSITION).toBe(101);
    expect(unranked).toBe(100);
    expect(unranked).toBeGreaterThan(ranked);
  });

  it("scores unranked competitors as no gap at all", () => {
    expect(competitorGapScore(10, [null, null], 0)).toBe(0);
  });
});

describe("weekStartIso", () => {
  it("snaps any day to that week's Monday", () => {
    expect(weekStartIso("2026-08-06")).toBe("2026-08-03"); // Thursday -> Monday
    expect(weekStartIso("2026-08-03")).toBe("2026-08-03"); // Monday stays
    expect(weekStartIso("2026-08-09")).toBe("2026-08-03"); // Sunday -> same Monday
  });

  it("crosses a month boundary", () => {
    expect(weekStartIso("2026-08-01")).toBe("2026-07-27");
  });
});

describe("shouldDownsampleToWeeks", () => {
  it("keeps daily points for a window of exactly 90 days", () => {
    expect(shouldDownsampleToWeeks("2026-05-09", "2026-08-07")).toBe(false);
  });

  it("downsamples once the window is longer than 90 days", () => {
    expect(shouldDownsampleToWeeks("2026-05-08", "2026-08-07")).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit shared/utils/__tests__/competitor-board.test.ts`
Expected: FAIL — `Failed to resolve import "../competitor-board"`.

- [ ] **Step 3: Write minimal implementation**

Create `shared/utils/competitor-board.ts`:

```ts
/**
 * Pure maths behind the competitors board. Kept out of the Vue components and
 * out of the service so the two thresholds that carry all the meaning — what
 * counts as "level" and how an unranked domain is scored — are visible in one
 * place and testable without a database or a DOM.
 */

/** Stand-in position for "not in the top 100", used only inside gap scoring. */
export const UNRANKED_POSITION = 101;

/** Places of difference still shown as level rather than a win or a loss. */
export const CELL_TIE_THRESHOLD = 2;

export type CompetitorCellState = "ahead" | "tie" | "behind" | "absent";

/**
 * Reads a matrix cell from the project's point of view. Unranked is handled
 * explicitly rather than through UNRANKED_POSITION so that a competitor sitting
 * at position 100 still counts as ahead of a project that does not rank at all.
 */
export function classifyCompetitorCell(
  ownPosition: number | null,
  competitorPosition: number | null,
): CompetitorCellState {
  if (ownPosition === null && competitorPosition === null) return "absent";
  if (ownPosition === null) return "behind";
  if (competitorPosition === null) return "ahead";

  const diff = competitorPosition - ownPosition;
  if (diff > CELL_TIE_THRESHOLD) return "ahead";
  if (diff < -CELL_TIE_THRESHOLD) return "behind";
  return "tie";
}

/**
 * How much ground a keyword loses, weighted by search volume. Without the
 * weight a keyword with ten searches a month would top the list purely because
 * the project sits at position 90 there. Unknown volume yields weight 1 rather
 * than excluding the keyword.
 */
export function competitorGapScore(
  ownPosition: number | null,
  competitorPositions: readonly (number | null)[],
  volume: number | null,
): number {
  const own = ownPosition ?? UNRANKED_POSITION;
  const weight = Math.log10((volume ?? 0) + 10);
  const gap = competitorPositions.reduce<number>((sum, position) => {
    const other = position ?? UNRANKED_POSITION;
    return sum + Math.max(0, own - other);
  }, 0);

  return Math.round(gap * weight * 100) / 100;
}

/** The Monday of the ISO week containing `date`, as an ISO date. */
export function weekStartIso(date: string): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  const mondayOffset = (value.getUTCDay() + 6) % 7;
  value.setUTCDate(value.getUTCDate() - mondayOffset);
  return value.toISOString().slice(0, 10);
}

/**
 * The date filter allows up to twelve months, while the rest of the SERP code
 * is built around a 90-day lookback. Past that, series points are bucketed to
 * weeks so the response stays small.
 */
export function shouldDownsampleToWeeks(
  startDate: string,
  endDate: string,
): boolean {
  const start = new Date(`${startDate}T00:00:00.000Z`).getTime();
  const end = new Date(`${endDate}T00:00:00.000Z`).getTime();
  return (end - start) / 86_400_000 > 90;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit shared/utils/__tests__/competitor-board.test.ts`
Expected: PASS, 13 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add shared/utils/competitor-board.ts shared/utils/__tests__/competitor-board.test.ts
git commit -m "feat(serp): add the pure maths behind the competitors board

Cell classification, volume-weighted gap scoring and week bucketing live in
one testable module so the two thresholds that carry the meaning — what
counts as level, and how an unranked domain scores — are not scattered
across a service and three components."
```

---

### Task 2: Pin a row to the top of AppPrototypeDataTable

**Files:**

- Modify: `app/components/app/PrototypeDataTable.vue:22-46` (props), `:84-117` (`sortedRows`)
- Test: `app/components/app/PrototypeDataTable.test.ts`

**Interfaces:**

- Consumes: nothing.
- Produces: optional prop `rowSortsFirst?: (row: DataRow) => boolean` on `AppPrototypeDataTable`, mirroring the existing `rowSortsLast`. Rows answering true stay first in every sort state and in DOM order.

- [ ] **Step 1: Write the failing test**

Append to `app/components/app/PrototypeDataTable.test.ts`:

```ts
describe("PrototypeDataTable pinned-first rows", () => {
  it("declares a rowSortsFirst prop mirroring rowSortsLast", () => {
    expect(source).toContain("rowSortsFirst?: (row: DataRow) => boolean");
  });

  it("applies pinning before the sorted comparison, so the pinned row is first in the DOM", () => {
    expect(source).toContain("props.rowSortsFirst?.(left.row)");
    expect(source).toContain("props.rowSortsFirst?.(right.row)");
    expect(source).toContain(
      "if (leftFirst !== rightFirst) return leftFirst ? -1 : 1;",
    );
  });

  it("still sorts when rowSortsFirst is the only reason to reorder", () => {
    expect(source).toContain(
      "const hasPinned = Boolean(props.rowSortsLast || props.rowSortsFirst);",
    );
  });
});
```

Note: the file already opens with a `readFileSync` of `PrototypeDataTable.vue` into `source` — reuse that binding, do not create a second one.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/PrototypeDataTable.test.ts`
Expected: FAIL on all three new assertions.

- [ ] **Step 3: Write minimal implementation**

In `app/components/app/PrototypeDataTable.vue`, add the prop next to `rowSortsLast`:

```ts
    /** Rows answering true sort to the end in every sort state — for "no result yet", which is not a rank. */
    rowSortsLast?: (row: DataRow) => boolean;
    /** Rows answering true stay first in every sort state — for the viewer's own row, which is a reference point rather than an entry. */
    rowSortsFirst?: (row: DataRow) => boolean;
```

Then in `sortedRows`, change the guard and add the comparison ahead of the existing `rowSortsLast` block:

```ts
const sortedRows = computed(() => {
  const hasPinned = Boolean(props.rowSortsLast || props.rowSortsFirst);
  if (!sortState.value.columnKey && !hasPinned) {
    return props.rows;
  }

  const rowsWithIndex = props.rows.map((row, index) => ({ row, index }));

  rowsWithIndex.sort((left, right) => {
    // Pinned-first rows are a reference point, not a competitor for a place.
    // Ordering them here rather than with CSS keeps DOM order equal to visual
    // order, so keyboard and screen-reader traversal match what is on screen.
    const leftFirst = props.rowSortsFirst?.(left.row) ?? false;
    const rightFirst = props.rowSortsFirst?.(right.row) ?? false;
    if (leftFirst !== rightFirst) return leftFirst ? -1 : 1;

    // Pinned rows leave the ranking entirely: "not measured yet" is a missing
    // result, not a bad one, so it stays last in both directions.
    const leftLast = props.rowSortsLast?.(left.row) ?? false;
    const rightLast = props.rowSortsLast?.(right.row) ?? false;
    if (leftLast !== rightLast) return leftLast ? 1 : -1;
```

Leave the rest of the comparator untouched.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/PrototypeDataTable.test.ts`
Expected: PASS. Then run the whole unit suite to prove no existing caller regressed:
Run: `pnpm test:unit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add app/components/app/PrototypeDataTable.vue app/components/app/PrototypeDataTable.test.ts
git commit -m "feat(ui): let a data-table row pin to the top of every sort state

The competitors ranking shows the project's own domain as a reference point
rather than an entry competing for a place. Pinning it in the comparator,
not with CSS, keeps DOM order equal to visual order under every sort, so
keyboard and screen-reader traversal match the screen."
```

---

### Task 3: Board service

**Files:**

- Create: `server/services/serp/competitor-board.ts`
- Test: `server/services/serp/__tests__/competitor-board.test.ts`

**Interfaces:**

- Consumes: `classifyCompetitorCell` is _not_ used here (classification is presentation); `competitorGapScore`, `weekStartIso`, `shouldDownsampleToWeeks` from `~~/shared/utils/competitor-board`. `normalizeDomain` from `./competitors`. `visibilityScore` from `./ranking-shapes`, `avgPosition` from `~~/shared/utils/serp-position`. `getProjectPerformanceComparisonDateRange` from `#server/utils/project-performance-filters`.
- Produces:
  - `type CompetitorBoardFilters = { startDate: string; endDate: string; compare: "previous" | "year" }`
  - `type CompetitorBoardSeriesPoint = { date: string; visibility: number; avgPosition: number | null; coverage: number }`
  - `type CompetitorBoardSeries = { domain: string; own: boolean; points: CompetitorBoardSeriesPoint[] }`
  - `type CompetitorBoardRankingRow = { id: string | null; domain: string; label: string | null; own: boolean; rank: number; visibility: number; visibilityDelta: number | null; avgPosition: number | null; coveragePct: number; overlapCount: number | null }`
  - `type CompetitorBoardMatrix = { keywords: { cuid: string; keyword: string; volume: number | null; gapScore: number }[]; domains: string[]; cells: (number | null)[][] }`
  - `type CompetitorBoard = { ownDomain: string; meta: { competitorCount: number; keywordCount: number; lastMeasuredAt: string | null }; series: CompetitorBoardSeries[]; ranking: CompetitorBoardRankingRow[]; matrix: CompetitorBoardMatrix }`
  - `buildCompetitorBoard(projectId: number, rootUrl: string, filters: CompetitorBoardFilters): Promise<CompetitorBoard>`

**Semantics decided in the spec, restated because they drive every assertion below:** ranking metrics and matrix positions both come from _the latest measurement of each keyword inside the window_, so the two zones can never disagree. `visibilityDelta` compares that state against the same reduction over the comparison window. Only `series` walks every measured day.

- [ ] **Step 1: Write the failing test**

Create `server/services/serp/__tests__/competitor-board.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tracked: [] as {
    cuid: string;
    keyword: string;
    serpKeywordId: number;
    active: boolean;
  }[],
  competitors: [] as { cuid: string; domain: string; label: string | null }[],
  rows: [] as { serpKeywordId: number; date: string; items: unknown }[],
  comparisonRows: [] as {
    serpKeywordId: number;
    date: string;
    items: unknown;
  }[],
  keywords: [] as {
    id: number;
    normalizedKeyword: string;
    locationCode: number;
    languageCode: string;
  }[],
  volumes: [] as {
    normalizedKeyword: string;
    locationCode: number;
    languageCode: string;
    searchVolume: number | null;
  }[],
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: vi.fn(async () => mocks.tracked),
}));

vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: vi.fn(async () => mocks.competitors),
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: vi.fn(async () => mocks.keywords),
  findVolumesByNormalizedKeywords: vi.fn(async () => mocks.volumes),
}));

vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listDateItemsBySerpKeywordIdsInRange: vi.fn(
    async (_ids: number[], startDate: string) =>
      startDate === "2026-05-01" ? mocks.rows : mocks.comparisonRows,
  ),
}));

const { buildCompetitorBoard } = await import("../competitor-board");

const FILTERS = {
  startDate: "2026-05-01",
  endDate: "2026-08-01",
  compare: "previous" as const,
};

function item(rank: number, domain: string) {
  return { rank, url: `https://${domain}/x`, domain, title: domain };
}

beforeEach(() => {
  mocks.tracked = [
    { cuid: "kw-a", keyword: "fotograf jena", serpKeywordId: 1, active: true },
    { cuid: "kw-b", keyword: "babyfotos jena", serpKeywordId: 2, active: true },
  ];
  mocks.competitors = [
    { cuid: "c-1", domain: "allefotografen.de", label: null },
    { cuid: "c-2", domain: "fotojana.de", label: "Jana" },
  ];
  mocks.keywords = [
    {
      id: 1,
      normalizedKeyword: "fotograf jena",
      locationCode: 2276,
      languageCode: "de",
    },
    {
      id: 2,
      normalizedKeyword: "babyfotos jena",
      locationCode: 2276,
      languageCode: "de",
    },
  ];
  mocks.volumes = [
    {
      normalizedKeyword: "fotograf jena",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 2400,
    },
    {
      normalizedKeyword: "babyfotos jena",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 320,
    },
  ];
  mocks.rows = [
    {
      serpKeywordId: 1,
      date: "2026-08-01",
      items: [
        item(2, "meine-domain.de"),
        item(5, "allefotografen.de"),
        item(18, "fotojana.de"),
      ],
    },
    {
      serpKeywordId: 2,
      date: "2026-08-01",
      items: [item(1, "allefotografen.de"), item(7, "fotojana.de")],
    },
  ];
  mocks.comparisonRows = [
    {
      serpKeywordId: 1,
      date: "2026-04-01",
      items: [item(9, "meine-domain.de"), item(3, "allefotografen.de")],
    },
  ];
});

describe("buildCompetitorBoard", () => {
  it("puts the project's own domain into the ranking as a participant", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://www.meine-domain.de/",
      FILTERS,
    );

    expect(board.ownDomain).toBe("meine-domain.de");
    expect(board.ranking.map((r) => r.domain)).toContain("meine-domain.de");
    expect(board.ranking.find((r) => r.own)?.id).toBeNull();
  });

  it("ranks participants by visibility, own domain included", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    const ranks = Object.fromEntries(
      board.ranking.map((r) => [r.domain, r.rank]),
    );
    expect(ranks["allefotografen.de"]).toBe(1);
    expect(ranks["meine-domain.de"]).toBe(2);
    expect(board.ranking.every((r, index) => r.rank === index + 1)).toBe(true);
  });

  it("leaves overlapCount null for the own row, where it would be meaningless", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );
    expect(board.ranking.find((r) => r.own)?.overlapCount).toBeNull();
    expect(
      board.ranking.find((r) => r.domain === "allefotografen.de")?.overlapCount,
    ).toBe(2);
  });

  it("computes the visibility delta against the comparison window", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );
    const own = board.ranking.find((r) => r.own);
    // own moved from position 9 to position 2 on the only comparable keyword
    expect(own?.visibilityDelta).not.toBeNull();
    expect(own?.visibilityDelta ?? 0).toBeGreaterThan(0);
  });

  it("emits raw positions in the matrix, own domain first, null when absent", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    expect(board.matrix.domains[0]).toBe("meine-domain.de");
    const babyIndex = board.matrix.keywords.findIndex((k) => k.cuid === "kw-b");
    expect(board.matrix.cells[babyIndex]?.[0]).toBeNull();
    expect(board.matrix.cells[babyIndex]?.[1]).toBe(1);
  });

  it("orders matrix keywords by volume-weighted gap, biggest first", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );
    expect(board.matrix.keywords[0]?.cuid).toBe("kw-b");
    expect(board.matrix.keywords[0]?.gapScore).toBeGreaterThan(
      board.matrix.keywords[1]?.gapScore ?? 0,
    );
  });

  it("reports the last measured day", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );
    expect(board.meta.lastMeasuredAt).toBe("2026-08-01");
    expect(board.meta.competitorCount).toBe(2);
    expect(board.meta.keywordCount).toBe(2);
  });

  it("returns an empty board without querying rankings when no keyword is tracked", async () => {
    mocks.tracked = [];
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    expect(board.series).toEqual([]);
    expect(board.matrix.keywords).toEqual([]);
    expect(board.meta.lastMeasuredAt).toBeNull();
  });

  it("still returns the own participant when no competitor is tracked", async () => {
    mocks.competitors = [];
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    expect(board.ranking).toHaveLength(1);
    expect(board.ranking[0]?.own).toBe(true);
    expect(board.matrix.domains).toEqual(["meine-domain.de"]);
  });

  it("emits one series per participant with a point per measured day", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    expect(board.series).toHaveLength(3);
    expect(board.series.find((s) => s.own)?.domain).toBe("meine-domain.de");
    expect(board.series[0]?.points.map((p) => p.date)).toEqual(["2026-08-01"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit server/services/serp/__tests__/competitor-board.test.ts`
Expected: FAIL — `Failed to resolve import "../competitor-board"`.

- [ ] **Step 3: Write minimal implementation**

Create `server/services/serp/competitor-board.ts`:

```ts
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import {
  competitorGapScore,
  shouldDownsampleToWeeks,
  weekStartIso,
} from "~~/shared/utils/competitor-board";
import { avgPosition } from "~~/shared/utils/serp-position";
import { normalizeDomain } from "./competitors";
import { toItems, visibilityScore } from "./ranking-shapes";

/**
 * The competitors board. One scan of the ranking rows in the selected window
 * feeds all three zones, because computing them separately would repeat the
 * same expensive read two or three times.
 *
 * The project's own domain is a participant like any other: resolveCompetitor-
 * Ranking-style domain matching does not care whose domain it is, so no new
 * ranking maths is needed here, only a different reduction of the same rows.
 *
 * Ranking metrics and matrix positions both come from the LATEST measurement
 * of each keyword inside the window, so the two zones can never disagree.
 * `series` is the only part that walks every measured day.
 */

export type CompetitorBoardFilters = {
  startDate: string;
  endDate: string;
  compare: "previous" | "year";
};

export type CompetitorBoardSeriesPoint = {
  date: string;
  visibility: number;
  avgPosition: number | null;
  coverage: number;
};

export type CompetitorBoardSeries = {
  domain: string;
  own: boolean;
  points: CompetitorBoardSeriesPoint[];
};

export type CompetitorBoardRankingRow = {
  id: string | null;
  domain: string;
  label: string | null;
  own: boolean;
  rank: number;
  visibility: number;
  visibilityDelta: number | null;
  avgPosition: number | null;
  coveragePct: number;
  overlapCount: number | null;
};

export type CompetitorBoardMatrix = {
  keywords: {
    cuid: string;
    keyword: string;
    volume: number | null;
    gapScore: number;
  }[];
  domains: string[];
  cells: (number | null)[][];
};

export type CompetitorBoard = {
  ownDomain: string;
  meta: {
    competitorCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  series: CompetitorBoardSeries[];
  ranking: CompetitorBoardRankingRow[];
  matrix: CompetitorBoardMatrix;
};

type Participant = {
  id: string | null;
  domain: string;
  label: string | null;
  own: boolean;
};
type KeywordMeta = {
  cuid: string;
  keyword: string;
  serpKeywordId: number;
  volume: number | null;
};
type Positions = Map<number, Map<string, number | null>>;

function emptyBoard(
  ownDomain: string,
  competitorCount: number,
): CompetitorBoard {
  return {
    ownDomain,
    meta: { competitorCount, keywordCount: 0, lastMeasuredAt: null },
    series: [],
    ranking: [],
    matrix: { keywords: [], domains: [], cells: [] },
  };
}

function rankFor(
  items: ReturnType<typeof toItems>,
  domain: string,
): number | null {
  const match = items.find((entry) => normalizeDomain(entry.domain) === domain);
  return match?.rank ?? null;
}

/** Latest measurement per keyword inside the window, plus one series point per measured day. */
function reduceWindow(
  rows: readonly { serpKeywordId: number; date: string; items: unknown }[],
  keywords: readonly KeywordMeta[],
  participants: readonly Participant[],
  bucketToWeeks: boolean,
) {
  const volumeByKeywordId = new Map(
    keywords.map((k) => [k.serpKeywordId, k.volume]),
  );

  const latestDateByKeyword = new Map<number, string>();
  const latest: Positions = new Map();
  // date -> keywordId -> domain -> rank
  const byDate = new Map<string, Positions>();
  let lastMeasuredAt: string | null = null;

  for (const row of rows) {
    const items = toItems(row.items);
    const perDomain = new Map<string, number | null>();
    for (const participant of participants) {
      perDomain.set(participant.domain, rankFor(items, participant.domain));
    }

    const bucketDate = bucketToWeeks ? weekStartIso(row.date) : row.date;
    const dateBucket = byDate.get(bucketDate) ?? new Map();
    dateBucket.set(row.serpKeywordId, perDomain);
    byDate.set(bucketDate, dateBucket);

    if (!lastMeasuredAt || row.date > lastMeasuredAt) lastMeasuredAt = row.date;

    const seen = latestDateByKeyword.get(row.serpKeywordId);
    if (!seen || row.date >= seen) {
      latestDateByKeyword.set(row.serpKeywordId, row.date);
      latest.set(row.serpKeywordId, perDomain);
    }
  }

  const summarize = (positions: Positions, domain: string) => {
    const entries = keywords.map((keyword) => ({
      rank: positions.get(keyword.serpKeywordId)?.get(domain) ?? null,
      volume: volumeByKeywordId.get(keyword.serpKeywordId) ?? null,
    }));
    const ranked = entries.filter((entry) => entry.rank !== null);
    return {
      visibility: Math.round(visibilityScore(entries).score * 10) / 10,
      avgPosition: avgPosition(entries.map((entry) => entry.rank)).value,
      coveragePct:
        entries.length > 0
          ? Math.round((ranked.length / entries.length) * 1000) / 10
          : 0,
      overlapCount: ranked.length,
    };
  };

  const seriesByDomain = new Map<string, CompetitorBoardSeriesPoint[]>();
  for (const participant of participants)
    seriesByDomain.set(participant.domain, []);

  for (const date of [...byDate.keys()].sort()) {
    const positions = byDate.get(date) as Positions;
    for (const participant of participants) {
      const summary = summarize(positions, participant.domain);
      seriesByDomain.get(participant.domain)?.push({
        date,
        visibility: summary.visibility,
        avgPosition: summary.avgPosition,
        coverage: summary.coveragePct,
      });
    }
  }

  return { latest, lastMeasuredAt, seriesByDomain, summarize };
}

export async function buildCompetitorBoard(
  projectId: number,
  rootUrl: string,
  filters: CompetitorBoardFilters,
): Promise<CompetitorBoard> {
  const ownDomain = rootUrl ? normalizeDomain(rootUrl) : "";

  const [tracked, competitors] = await Promise.all([
    trackedKeywordRepo.listByProject(projectId),
    trackedCompetitorRepo.listByProject(projectId),
  ]);

  const participants: Participant[] = [
    { id: null, domain: ownDomain, label: null, own: true },
    ...competitors.map((row) => ({
      id: row.cuid,
      domain: normalizeDomain(row.domain),
      label: row.label,
      own: false,
    })),
  ];

  const active = tracked.filter((entry) => entry.active);
  if (active.length === 0) return emptyBoard(ownDomain, competitors.length);

  const serpKeywordIds = [
    ...new Set(active.map((entry) => entry.serpKeywordId)),
  ];
  const keywordRows = await serpKeywordRepo.findByIds(serpKeywordIds);
  const volumeRows = await serpKeywordRepo.findVolumesByNormalizedKeywords([
    ...new Set(keywordRows.map((row) => row.normalizedKeyword)),
  ]);
  const volumeByKey = new Map(
    volumeRows.map((row) => [
      `${row.normalizedKeyword}:${row.locationCode}:${row.languageCode}`,
      row.searchVolume,
    ]),
  );
  const keywordById = new Map(keywordRows.map((row) => [row.id, row]));

  const keywords: KeywordMeta[] = active.map((entry) => {
    const unit = keywordById.get(entry.serpKeywordId);
    return {
      cuid: entry.cuid,
      keyword: entry.keyword,
      serpKeywordId: entry.serpKeywordId,
      volume: unit
        ? (volumeByKey.get(
            `${unit.normalizedKeyword}:${unit.locationCode}:${unit.languageCode}`,
          ) ?? null)
        : null,
    };
  });

  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);
  const [rows, comparisonRows] = await Promise.all([
    serpRankingRepo.listDateItemsBySerpKeywordIdsInRange(
      serpKeywordIds,
      filters.startDate,
      filters.endDate,
    ),
    serpRankingRepo.listDateItemsBySerpKeywordIdsInRange(
      serpKeywordIds,
      comparisonRange.startDate,
      comparisonRange.endDate,
    ),
  ]);

  const current = reduceWindow(
    rows,
    keywords,
    participants,
    shouldDownsampleToWeeks(filters.startDate, filters.endDate),
  );
  const previous = reduceWindow(comparisonRows, keywords, participants, false);

  const ranking: CompetitorBoardRankingRow[] = participants
    .map((participant) => {
      const now = current.summarize(current.latest, participant.domain);
      const before = previous.summarize(previous.latest, participant.domain);
      return {
        id: participant.id,
        domain: participant.domain,
        label: participant.label,
        own: participant.own,
        rank: 0,
        visibility: now.visibility,
        visibilityDelta:
          before.overlapCount > 0
            ? Math.round((now.visibility - before.visibility) * 10) / 10
            : null,
        avgPosition: now.avgPosition,
        coveragePct: now.coveragePct,
        overlapCount: participant.own ? null : now.overlapCount,
      };
    })
    .sort((left, right) => right.visibility - left.visibility)
    .map((row, index) => ({ ...row, rank: index + 1 }));

  const domains = participants.map((participant) => participant.domain);
  const scored = keywords.map((keyword) => {
    const perDomain = current.latest.get(keyword.serpKeywordId);
    const cells = domains.map((domain) => perDomain?.get(domain) ?? null);
    return {
      cuid: keyword.cuid,
      keyword: keyword.keyword,
      volume: keyword.volume,
      gapScore: competitorGapScore(
        cells[0] ?? null,
        cells.slice(1),
        keyword.volume,
      ),
      cells,
    };
  });
  scored.sort((left, right) => right.gapScore - left.gapScore);

  return {
    ownDomain,
    meta: {
      competitorCount: competitors.length,
      keywordCount: keywords.length,
      lastMeasuredAt: current.lastMeasuredAt,
    },
    series: participants.map((participant) => ({
      domain: participant.domain,
      own: participant.own,
      points: current.seriesByDomain.get(participant.domain) ?? [],
    })),
    ranking,
    matrix: {
      domains,
      keywords: scored.map(({ cuid, keyword, volume, gapScore }) => ({
        cuid,
        keyword,
        volume,
        gapScore,
      })),
      cells: scored.map((entry) => entry.cells),
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit server/services/serp/__tests__/competitor-board.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add server/services/serp/competitor-board.ts server/services/serp/__tests__/competitor-board.test.ts
git commit -m "feat(serp): build the competitors board from one window scan

Ranking, matrix and trend all come from the same reduction of ranking rows
the competitors service already loads and throws away today. The project's
own domain runs through the pipeline as an ordinary participant, which is
what gives the matrix an anchor to colour against.

Ranking metrics and matrix positions both read the latest measurement of
each keyword inside the window, so the two zones cannot disagree; only the
series walks every measured day."
```

---

### Task 4: Board endpoint

**Files:**

- Create: `server/api/projects/[cuid]/competitors/board.get.ts`
- Test: `server/api/projects/__tests__/competitors-endpoints.test.ts` (extend)

**Interfaces:**

- Consumes: `buildCompetitorBoard` from Task 3; `getProjectPerformanceRequestFilters` from `#server/utils/project-performance-filters`.
- Produces: `GET /api/projects/:cuid/competitors/board?startDate&endDate&compare` returning `CompetitorBoard`.

- [ ] **Step 1: Write the failing test**

Append to `server/api/projects/__tests__/competitors-endpoints.test.ts` — follow the mocking style already used in that file for `auth`, `requireOwnedProject` and the service module:

```ts
describe("GET /api/projects/:cuid/competitors/board", () => {
  it("rejects an unauthenticated request", async () => {
    mocks.session = null;
    const handler = (
      await import("../../../api/projects/[cuid]/competitors/board.get")
    ).default;

    await expect(handler(makeEvent({}))).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it("passes the normalised date range and compare mode to the service", async () => {
    mocks.session = { user: { id: "user-1" } };
    mocks.project = { id: 7, rootUrl: "https://meine-domain.de" };

    const handler = (
      await import("../../../api/projects/[cuid]/competitors/board.get")
    ).default;

    await handler(
      makeEvent({
        startDate: "2026-05-01",
        endDate: "2026-08-01",
        compare: "year",
      }),
    );

    expect(mocks.buildCompetitorBoard).toHaveBeenCalledWith(
      7,
      "https://meine-domain.de",
      {
        startDate: "2026-05-01",
        endDate: "2026-08-01",
        compare: "year",
      },
    );
  });

  it("falls back to the default range when the query dates are unusable", async () => {
    mocks.session = { user: { id: "user-1" } };
    mocks.project = { id: 7, rootUrl: "https://meine-domain.de" };

    const handler = (
      await import("../../../api/projects/[cuid]/competitors/board.get")
    ).default;

    await handler(makeEvent({ startDate: "nonsense", endDate: "2026-08-01" }));

    const call = mocks.buildCompetitorBoard.mock.calls.at(-1);
    expect(call?.[2].startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(call?.[2].compare).toBe("previous");
  });
});
```

If the existing file has no `makeEvent` helper, add one next to the other helpers:

```ts
function makeEvent(query: Record<string, string>) {
  return {
    headers: new Headers(),
    context: { params: { cuid: "project-cuid" } },
    node: { req: { url: `/?${new URLSearchParams(query).toString()}` } },
  } as unknown as Parameters<typeof handler>[0];
}
```

and register the service mock alongside the file's existing ones:

```ts
vi.mock("#server/services/serp/competitor-board", () => ({
  buildCompetitorBoard: mocks.buildCompetitorBoard,
}));
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit server/api/projects/__tests__/competitors-endpoints.test.ts`
Expected: FAIL — cannot resolve `board.get`.

- [ ] **Step 3: Write minimal implementation**

Create `server/api/projects/[cuid]/competitors/board.get.ts`:

```ts
import { createError, defineEventHandler, getRouterParams } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { buildCompetitorBoard } from "#server/services/serp/competitor-board";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    const project = await requireOwnedProject(session.user.id, cuid as string);
    // Same date-range contract as every GSC and SERP page: the page reuses
    // AppPrototypeDateRangeFilter and this parser rather than owning a second,
    // competitors-only time picker.
    const { startDate, endDate, compare } =
      getProjectPerformanceRequestFilters(event);

    return await buildCompetitorBoard(project.id, project.rootUrl ?? "", {
      startDate,
      endDate,
      compare,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit server/api/projects/__tests__/competitors-endpoints.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add "server/api/projects/[cuid]/competitors/board.get.ts" server/api/projects/__tests__/competitors-endpoints.test.ts
git commit -m "feat(serp): serve the competitors board from one endpoint

Splitting trend, ranking and matrix across separate routes would repeat the
same window scan two or three times. The route reuses the shared performance
date-range parser so the page needs no time-picker state of its own."
```

---

### Task 5: Richer competitor suggestions

**Files:**

- Modify: `server/services/serp/competitors.ts:171-208` (`suggestCompetitorDomains`)
- Test: `server/services/serp/__tests__/competitors.test.ts` (extend)

**Interfaces:**

- Consumes: nothing new.
- Produces: `suggestCompetitorDomains` now resolves `{ domain: string; occurrenceCount: number; totalKeywordCount: number; avgPosition: number | null; kind: "site" | "directory" }[]`.

- [ ] **Step 1: Write the failing test**

Append to `server/services/serp/__tests__/competitors.test.ts`:

```ts
describe("suggestCompetitorDomains enrichment", () => {
  it("reports how many keywords the suggestion was measured against", async () => {
    const suggestions = await suggestCompetitorDomains(
      1,
      "https://meine-domain.de",
    );
    expect(suggestions[0]?.totalKeywordCount).toBeGreaterThan(0);
    expect(suggestions[0]?.occurrenceCount).toBeLessThanOrEqual(
      suggestions[0]?.totalKeywordCount ?? 0,
    );
  });

  it("marks a broadly present, mid-ranking domain as a directory", async () => {
    const suggestions = await suggestCompetitorDomains(
      1,
      "https://meine-domain.de",
    );
    const directory = suggestions.find((s) => s.domain === "bridebook.com");
    expect(directory?.kind).toBe("directory");
  });

  it("leaves a focused competitor marked as an ordinary site", async () => {
    const suggestions = await suggestCompetitorDomains(
      1,
      "https://meine-domain.de",
    );
    const site = suggestions.find((s) => s.domain === "fotograf-jena.com");
    expect(site?.kind).toBe("site");
  });
});
```

Extend the file's existing `mocks.tracked` / ranking fixtures so that, across at least five tracked keywords, `bridebook.com` appears in every one at positions in the twenties, and `fotograf-jena.com` appears in three at positions under 10.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit server/services/serp/__tests__/competitors.test.ts`
Expected: FAIL — `totalKeywordCount` and `kind` are undefined.

- [ ] **Step 3: Write minimal implementation**

In `server/services/serp/competitors.ts`, replace the return block of `suggestCompetitorDomains`:

```ts
/**
 * Directories rank broadly but shallowly: present for most of a project's
 * keywords, rarely inside the top ten. That pattern is the only signal
 * available without a curated list, so it is what the label is based on —
 * and the suggestion is still shown, only marked.
 */
const DIRECTORY_COVERAGE = 0.6;
const DIRECTORY_MIN_AVG_POSITION = 10;
const totalKeywordCount = byKeyword.size;

return [...occurrenceByDomain.entries()]
  .filter(([, count]) => count >= 3)
  .map(([domain, occurrenceCount]) => {
    const rankings = resolveCompetitorRanking(byKeyword, domain);
    const ranked = rankings
      .filter((r) => typeof r.rank === "number")
      .map((r) => r.rank);
    const average = avgPosition(ranked).value;
    const broad =
      totalKeywordCount > 0 &&
      occurrenceCount / totalKeywordCount >= DIRECTORY_COVERAGE;
    const shallow = average !== null && average > DIRECTORY_MIN_AVG_POSITION;

    return {
      domain,
      occurrenceCount,
      totalKeywordCount,
      avgPosition: average,
      kind: broad && shallow ? ("directory" as const) : ("site" as const),
    };
  })
  .sort((a, b) => b.occurrenceCount - a.occurrenceCount);
```

Update the function's return type annotation to match:

```ts
export async function suggestCompetitorDomains(
  projectId: number,
  rootUrl: string,
): Promise<
  {
    domain: string;
    occurrenceCount: number;
    totalKeywordCount: number;
    avgPosition: number | null;
    kind: "site" | "directory";
  }[]
> {
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit server/services/serp/__tests__/competitors.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add server/services/serp/competitors.ts server/services/serp/__tests__/competitors.test.ts
git commit -m "feat(serp): give competitor suggestions enough to decide on

A suggestion showing only \"7 hits\" cannot be judged without opening the
domain. Each one now carries the keyword count it was measured against and
a directory marker derived from the broad-but-shallow ranking pattern that
distinguishes an aggregator from a local rival."
```

---

### Task 6: Trend chart component

**Files:**

- Create: `app/components/app/CompetitorTrendChart.vue`
- Test: `app/components/app/CompetitorTrendChart.test.ts`

**Interfaces:**

- Consumes: `CompetitorBoardSeries` shape from Task 3 (declared locally as a prop type — components do not import server types).
- Produces: `<AppCompetitorTrendChart :series="…" :metric="'visibility' | 'avgPosition' | 'coverage'" />`

- [ ] **Step 1: Write the failing test**

Create `app/components/app/CompetitorTrendChart.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorTrendChart.vue"),
  "utf8",
);

describe("CompetitorTrendChart", () => {
  it("draws one line per series", () => {
    expect(source).toContain('v-for="line in lines"');
    expect(source).toContain("<polyline");
  });

  it("gives the project's own line the only colour on the chart", () => {
    expect(source).toContain("stroke-[var(--primary)]");
    expect(source).toContain("line.own");
  });

  it("greys competitors by rank instead of assigning each a hue", () => {
    expect(source).toContain("competitorStroke");
  });

  it("inverts the axis for average position, where 1 is the best value", () => {
    expect(source).toContain("metric === 'avgPosition'");
    expect(source).toContain("inverted");
  });

  it("labels each line at its end rather than in a separate legend", () => {
    expect(source).toContain("labelX");
    expect(source).not.toContain('<ul class="legend"');
  });

  it("renders an explanatory state instead of an empty axis when nothing was measured", () => {
    expect(source).toContain("serp.competitors.chart.noMeasurements");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/CompetitorTrendChart.test.ts`
Expected: FAIL — `ENOENT` on `CompetitorTrendChart.vue`.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/CompetitorTrendChart.vue`:

```vue
<script setup lang="ts">
type SeriesPoint = {
  date: string;
  visibility: number;
  avgPosition: number | null;
  coverage: number;
};

type Series = { domain: string; own: boolean; points: SeriesPoint[] };

const props = defineProps<{
  series: Series[];
  metric: "visibility" | "avgPosition" | "coverage";
}>();

const VIEWBOX = {
  width: 1000,
  height: 210,
  left: 40,
  right: 800,
  top: 10,
  bottom: 190,
};

const inverted = computed(() => props.metric === "avgPosition");

const dates = computed(() => {
  const all = new Set<string>();
  for (const entry of props.series)
    for (const point of entry.points) all.add(point.date);
  return [...all].sort();
});

const valueOf = (point: SeriesPoint) =>
  props.metric === "visibility"
    ? point.visibility
    : props.metric === "coverage"
      ? point.coverage
      : point.avgPosition;

const bounds = computed(() => {
  const values: number[] = [];
  for (const entry of props.series)
    for (const point of entry.points) {
      const value = valueOf(point);
      if (value !== null) values.push(value);
    }
  if (values.length === 0) return { min: 0, max: 1 };
  const max = Math.max(...values);
  return { min: 0, max: max === 0 ? 1 : max };
});

const xFor = (date: string) => {
  const index = dates.value.indexOf(date);
  if (dates.value.length <= 1) return VIEWBOX.left;
  const span = VIEWBOX.right - VIEWBOX.left;
  return VIEWBOX.left + (index / (dates.value.length - 1)) * span;
};

const yFor = (value: number) => {
  const span = VIEWBOX.bottom - VIEWBOX.top;
  const ratio =
    (value - bounds.value.min) / (bounds.value.max - bounds.value.min || 1);
  // Average position reads better small, so the axis flips: 1 sits at the top.
  return inverted.value
    ? VIEWBOX.top + ratio * span
    : VIEWBOX.bottom - ratio * span;
};

/**
 * Competitors are greys stepped by rank, not a palette. One coloured line means
 * the eye finds the project instantly and then only has to watch which grey
 * line crosses it.
 */
const competitorStroke = (index: number) => {
  const shades = ["#8a8a8a", "#6f6f6f", "#5c5c5c", "#4d4d4d", "#414141"];
  return shades[Math.min(index, shades.length - 1)] as string;
};

const lines = computed(() =>
  props.series.map((entry, index) => {
    const drawable = entry.points.filter((point) => valueOf(point) !== null);
    const last = drawable.at(-1);
    return {
      domain: entry.domain,
      own: entry.own,
      stroke: entry.own ? undefined : competitorStroke(index),
      points: drawable
        .map((point) => `${xFor(point.date)},${yFor(valueOf(point) as number)}`)
        .join(" "),
      labelX: VIEWBOX.right + 12,
      labelY: last ? yFor(valueOf(last) as number) + 3 : VIEWBOX.top,
      hasPoints: drawable.length > 0,
    };
  }),
);

const hasData = computed(() => lines.value.some((line) => line.hasPoints));
</script>

<template>
  <div class="prototype-card p-4">
    <p v-if="!hasData" class="py-10 text-center text-xs text-muted-foreground">
      {{ $t("serp.competitors.chart.noMeasurements") }}
    </p>
    <svg
      v-else
      :viewBox="`0 0 ${VIEWBOX.width} ${VIEWBOX.height}`"
      class="w-full overflow-visible"
      role="img"
      :aria-label="$t('serp.competitors.chart.ariaLabel')"
    >
      <polyline
        v-for="line in lines"
        :key="line.domain"
        :points="line.points"
        fill="none"
        :stroke="line.stroke"
        :stroke-width="line.own ? 2.5 : 1.5"
        stroke-linejoin="round"
        stroke-linecap="round"
        :class="line.own ? 'stroke-[var(--primary)]' : ''"
        :data-own="line.own ? 'true' : 'false'"
      />
      <text
        v-for="line in lines"
        :key="`${line.domain}-label`"
        :x="line.labelX"
        :y="line.labelY"
        class="text-[10.5px]"
        :fill="line.own ? 'var(--primary)' : 'var(--muted-foreground)'"
        :font-weight="line.own ? 700 : 400"
      >
        {{ line.domain }}
      </text>
    </svg>
  </div>
</template>
```

Add to `i18n/locales/de.ts` under `serp.competitors`:

```ts
      chart: {
        ariaLabel: "Sichtbarkeit im Verlauf, eine Linie je Domain",
        noMeasurements: "Für diesen Zeitraum liegt noch keine Messung vor.",
      },
```

and to `i18n/locales/en.ts`:

```ts
      chart: {
        ariaLabel: "Visibility over time, one line per domain",
        noMeasurements: "No measurement exists for this period yet.",
      },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/CompetitorTrendChart.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add app/components/app/CompetitorTrendChart.vue app/components/app/CompetitorTrendChart.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): add a competitor trend chart

PrototypeTrendChart is bound to the performance metric registry, bars and
annotations, so it stays untouched rather than being generalised on a branch
that already modifies it. This chart does one thing: n lines on a shared time
axis, the project's own in the only colour, competitors stepped in grey."
```

---

### Task 7: Ranking table component

**Files:**

- Create: `app/components/app/CompetitorRankingTable.vue`
- Test: `app/components/app/CompetitorRankingTable.test.ts`

**Interfaces:**

- Consumes: `rowSortsFirst` from Task 2; `CompetitorBoardRankingRow` shape from Task 3 (declared locally).
- Produces: `<AppCompetitorRankingTable :rows="…" :compare="…" @remove="id => …" />`

- [ ] **Step 1: Write the failing test**

Create `app/components/app/CompetitorRankingTable.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorRankingTable.vue"),
  "utf8",
);

describe("CompetitorRankingTable", () => {
  it("pins the project's own row to the top of every sort state", () => {
    expect(source).toContain(":row-sorts-first=");
    expect(source).toContain("row.own");
  });

  it("keeps the real standing visible on the pinned row", () => {
    expect(source).toContain("serp.competitors.ranking.placeOf");
  });

  it("labels the delta with the active comparison mode rather than a fixed window", () => {
    expect(source).toContain("compare === 'year'");
    expect(source).toContain("serp.competitors.ranking.deltaPrevious");
    expect(source).toContain("serp.competitors.ranking.deltaYear");
  });

  it("shows the delta sign, so colour is not the only carrier", () => {
    expect(source).toContain("formatDelta");
    expect(source).toContain('"+"');
  });

  it("offers no remove action on the project's own row", () => {
    expect(source).toContain('v-if="!row.own"');
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/CompetitorRankingTable.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/CompetitorRankingTable.vue`:

```vue
<script setup lang="ts">
type RankingRow = {
  id: string | null;
  domain: string;
  label: string | null;
  own: boolean;
  rank: number;
  visibility: number;
  visibilityDelta: number | null;
  avgPosition: number | null;
  coveragePct: number;
  overlapCount: number | null;
};

const props = defineProps<{
  rows: RankingRow[];
  compare: "previous" | "year";
}>();

defineEmits<{ remove: [id: string] }>();

const { t } = useI18n();

const deltaLabel = computed(() =>
  props.compare === "year"
    ? t("serp.competitors.ranking.deltaYear")
    : t("serp.competitors.ranking.deltaPrevious"),
);

const columns = computed(() => [
  { key: "place", label: t("serp.competitors.ranking.place") },
  { key: "domain", label: t("serp.competitors.ranking.domain") },
  {
    key: "visibility",
    label: t("serp.competitors.columns.visibility"),
    align: "right" as const,
  },
  { key: "delta", label: deltaLabel.value, align: "right" as const },
  {
    key: "avgPosition",
    label: t("serp.competitors.columns.avgPosition"),
    align: "right" as const,
  },
  {
    key: "coverage",
    label: t("serp.competitors.columns.coverage"),
    align: "right" as const,
  },
  {
    key: "overlap",
    label: t("serp.competitors.columns.overlap"),
    align: "right" as const,
  },
  {
    key: "actions",
    label: "",
    ariaLabel: t("serp.competitors.ranking.actionsColumn"),
  },
]);

/** The sign carries the direction on its own, so colour never has to. */
function formatDelta(value: number | null) {
  if (value === null) return "—";
  if (value === 0) return "±0";
  return value > 0 ? `+${value.toFixed(1)}` : value.toFixed(1);
}

const tableRows = computed(() =>
  props.rows.map((row) => ({
    id: row.id ?? "",
    own: row.own,
    place: row.own
      ? t("serp.competitors.ranking.placeOf", {
          rank: row.rank,
          total: props.rows.length,
        })
      : String(row.rank),
    domain: row.label ? `${row.domain} (${row.label})` : row.domain,
    visibility: `${row.visibility.toFixed(1)} %`,
    delta: formatDelta(row.visibilityDelta),
    deltaValue: row.visibilityDelta,
    avgPosition: row.avgPosition ?? "—",
    coverage: `${row.coveragePct.toFixed(1)} %`,
    overlap: row.overlapCount ?? "—",
  })),
);

const deltaClass = (value: unknown) => {
  if (typeof value !== "number" || value === 0) return "text-muted-foreground";
  return value > 0 ? "text-emerald-400" : "text-destructive";
};
</script>

<template>
  <div class="prototype-card overflow-hidden">
    <AppPrototypeDataTable
      :columns="columns"
      :rows="tableRows"
      :row-sorts-first="(row) => row.own === true"
    >
      <template #cell-domain="{ row }">
        <span :class="row.own ? 'font-semibold' : ''">{{ row.domain }}</span>
        <span
          v-if="row.own"
          class="ml-2 text-[10px] uppercase tracking-wider text-muted-foreground"
        >
          {{ $t("serp.competitors.ranking.yourDomain") }}
        </span>
      </template>
      <template #cell-delta="{ row }">
        <span
          class="font-mono tabular-nums"
          :class="deltaClass(row.deltaValue)"
          >{{ row.delta }}</span
        >
      </template>
      <template #cell-actions="{ row }">
        <span class="flex justify-end">
          <Button
            v-if="!row.own"
            variant="ghost"
            size="sm"
            :aria-label="$t('serp.competitors.remove')"
            @click.stop="$emit('remove', String(row.id))"
          >
            ×
          </Button>
        </span>
      </template>
    </AppPrototypeDataTable>
  </div>
</template>
```

Add to `i18n/locales/de.ts` under `serp.competitors`:

```ts
      ranking: {
        place: "Platz",
        placeOf: "{rank} / {total}",
        domain: "Domain",
        yourDomain: "deine Domain",
        deltaPrevious: "Δ vs. Vorperiode",
        deltaYear: "Δ vs. Vorjahr",
        actionsColumn: "Aktionen",
      },
```

and to `i18n/locales/en.ts`:

```ts
      ranking: {
        place: "Place",
        placeOf: "{rank} / {total}",
        domain: "Domain",
        yourDomain: "your domain",
        deltaPrevious: "Δ vs. previous period",
        deltaYear: "Δ vs. last year",
        actionsColumn: "Actions",
      },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/CompetitorRankingTable.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add app/components/app/CompetitorRankingTable.vue app/components/app/CompetitorRankingTable.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): rank the project inside the competitor field

The old baseline strip parked the project's own numbers outside the ranking,
where no comparison forms. The own row now sits in the table, pinned first
but carrying its real standing as \"2 / 7\", and the delta follows whichever
comparison mode the shared date filter is set to."
```

---

### Task 8: Matrix component

**Files:**

- Create: `app/components/app/CompetitorMatrix.vue`
- Test: `app/components/app/CompetitorMatrix.test.ts`

**Interfaces:**

- Consumes: `classifyCompetitorCell`, `CompetitorCellState` from Task 1; `CompetitorBoardMatrix` shape from Task 3 (declared locally).
- Produces: `<AppCompetitorMatrix :matrix="…" :project-id="…" />`

- [ ] **Step 1: Write the failing test**

Create `app/components/app/CompetitorMatrix.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorMatrix.vue"),
  "utf8",
);

describe("CompetitorMatrix", () => {
  it("classifies cells with the shared helper rather than an inline threshold", () => {
    expect(source).toContain("classifyCompetitorCell");
    expect(source).not.toMatch(/[<>]=?\s*2\b.*\bdiff\b/);
  });

  it("always prints the position, so colour is never the only signal", () => {
    expect(source).toContain("cell.position ?? ");
  });

  it("puts the project's own column first and marks it", () => {
    expect(source).toContain("columnIndex === 0");
  });

  it("defaults to the biggest volume-weighted gap", () => {
    expect(source).toContain('const sortMode = ref<SortMode>("gap")');
  });

  it("offers a losing-only filter", () => {
    expect(source).toContain("onlyLosing");
    expect(source).toContain('"behind"');
  });

  it("links a cell to the keyword detail page", () => {
    expect(source).toContain("serp-tracking/rankings/");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/CompetitorMatrix.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/CompetitorMatrix.vue`:

```vue
<script setup lang="ts">
import {
  classifyCompetitorCell,
  type CompetitorCellState,
} from "~~/shared/utils/competitor-board";

type Matrix = {
  keywords: {
    cuid: string;
    keyword: string;
    volume: number | null;
    gapScore: number;
  }[];
  domains: string[];
  cells: (number | null)[][];
};

type SortMode = "gap" | "volume" | "alpha";

const props = defineProps<{ matrix: Matrix; projectId: string }>();

const localePath = useLocalePath();

const sortMode = ref<SortMode>("gap");
const onlyLosing = ref(false);

const rows = computed(() =>
  props.matrix.keywords.map((keyword, keywordIndex) => {
    const positions = props.matrix.cells[keywordIndex] ?? [];
    const ownPosition = positions[0] ?? null;
    return {
      cuid: keyword.cuid,
      keyword: keyword.keyword,
      volume: keyword.volume,
      gapScore: keyword.gapScore,
      cells: positions.map((position, columnIndex) => ({
        position,
        columnIndex,
        // The own column is the anchor; it is outlined, never classified
        // against itself.
        state:
          columnIndex === 0
            ? ("own" as const)
            : (classifyCompetitorCell(
                ownPosition,
                position,
              ) as CompetitorCellState),
      })),
    };
  }),
);

const visibleRows = computed(() => {
  const filtered = onlyLosing.value
    ? rows.value.filter((row) =>
        row.cells.some((cell) => cell.state === "behind"),
      )
    : rows.value;

  const sorted = [...filtered];
  if (sortMode.value === "volume") {
    sorted.sort((left, right) => (right.volume ?? 0) - (left.volume ?? 0));
  } else if (sortMode.value === "alpha") {
    sorted.sort((left, right) => left.keyword.localeCompare(right.keyword));
  } else {
    sorted.sort((left, right) => right.gapScore - left.gapScore);
  }
  return sorted;
});

const cellClass = (state: string) => {
  const classes: Record<string, string> = {
    own: "ring-1 ring-[var(--primary)]/35 font-semibold",
    ahead: "bg-emerald-500/15 text-emerald-200",
    behind: "bg-destructive/15 text-red-200",
    tie: "bg-white/5 text-muted-foreground",
    absent: "text-muted-foreground/45",
  };
  return classes[state] ?? "";
};

const keywordHref = (cuid: string) =>
  localePath(`/project/${props.projectId}/serp-tracking/rankings/${cuid}`);
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-end gap-2">
      <div class="inline-flex overflow-hidden rounded-sm border border-border">
        <button
          v-for="mode in ['gap', 'volume', 'alpha'] as SortMode[]"
          :key="mode"
          type="button"
          class="px-2.5 py-1 text-xs"
          :class="
            sortMode === mode
              ? 'bg-secondary text-foreground'
              : 'text-muted-foreground'
          "
          @click="sortMode = mode"
        >
          {{ $t(`serp.competitors.matrix.sort.${mode}`) }}
        </button>
      </div>
      <button
        type="button"
        class="rounded-sm border border-border px-2.5 py-1 text-xs"
        :class="
          onlyLosing ? 'bg-secondary text-foreground' : 'text-muted-foreground'
        "
        :aria-pressed="onlyLosing"
        @click="onlyLosing = !onlyLosing"
      >
        {{ $t("serp.competitors.matrix.onlyLosing") }}
      </button>
    </div>

    <div class="prototype-card overflow-x-auto p-2">
      <table class="w-full border-separate border-spacing-[3px] text-xs">
        <thead>
          <tr class="text-[11px] uppercase tracking-wide text-muted-foreground">
            <th class="w-52 px-1 py-2 text-left">
              {{ $t("serp.competitors.matrix.keyword") }}
            </th>
            <th class="w-16 px-1 py-2 text-right">
              {{ $t("serp.competitors.matrix.volume") }}
            </th>
            <th
              v-for="(domain, columnIndex) in matrix.domains"
              :key="domain"
              class="px-1 py-2 text-center"
              :class="columnIndex === 0 ? 'text-[var(--primary)]' : ''"
            >
              {{
                columnIndex === 0 ? $t("serp.competitors.matrix.you") : domain
              }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in visibleRows" :key="row.cuid">
            <td class="max-w-52 truncate px-1 py-1.5 text-left">
              <NuxtLink :to="keywordHref(row.cuid)" class="hover:underline">{{
                row.keyword
              }}</NuxtLink>
            </td>
            <td
              class="px-1 py-1.5 text-right tabular-nums text-muted-foreground"
            >
              {{ row.volume ?? "—" }}
            </td>
            <td
              v-for="cell in row.cells"
              :key="`${row.cuid}-${cell.columnIndex}`"
              class="rounded-sm px-1 py-1.5 text-center tabular-nums"
              :class="cellClass(cell.state)"
            >
              {{ cell.position ?? "—" }}
            </td>
          </tr>
        </tbody>
      </table>

      <ul
        class="flex flex-wrap gap-4 px-2 pt-2 text-[11px] text-muted-foreground"
      >
        <li>{{ $t("serp.competitors.matrix.legend.ahead") }}</li>
        <li>{{ $t("serp.competitors.matrix.legend.tie") }}</li>
        <li>{{ $t("serp.competitors.matrix.legend.behind") }}</li>
        <li>{{ $t("serp.competitors.matrix.legend.absent") }}</li>
      </ul>
    </div>
  </div>
</template>
```

Add to `i18n/locales/de.ts` under `serp.competitors`:

```ts
      matrix: {
        title: "Keyword × Konkurrent",
        subtitle: "Zahl = Position in den Suchergebnissen, Farbe = wer vorn liegt",
        keyword: "Keyword",
        volume: "Vol.",
        you: "du",
        onlyLosing: "nur wo ich verliere",
        sort: { gap: "größte Lücke", volume: "Volumen", alpha: "A–Z" },
        legend: {
          ahead: "du liegst vorn",
          tie: "gleichauf (±2)",
          behind: "du liegst hinten",
          absent: "nicht in den Top 100",
        },
      },
```

and to `i18n/locales/en.ts`:

```ts
      matrix: {
        title: "Keyword × competitor",
        subtitle: "Number = position in the results, colour = who leads",
        keyword: "Keyword",
        volume: "Vol.",
        you: "you",
        onlyLosing: "only where I lose",
        sort: { gap: "biggest gap", volume: "Volume", alpha: "A–Z" },
        legend: {
          ahead: "you lead",
          tie: "level (±2)",
          behind: "you trail",
          absent: "not in the top 100",
        },
      },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/CompetitorMatrix.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add app/components/app/CompetitorMatrix.vue app/components/app/CompetitorMatrix.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): add the keyword-by-competitor matrix

A whole red row is the page's real finding: a topic that belongs to someone
else. Ordering by volume-weighted gap puts those rows on top instead of the
ones where the project happens to sit at position 90 on a keyword nobody
searches. Every cell keeps its number, so colour is never the only signal."
```

---

### Task 9: Suggestions panel

**Files:**

- Create: `app/components/app/CompetitorSuggestionsPanel.vue`
- Test: `app/components/app/CompetitorSuggestionsPanel.test.ts`

**Interfaces:**

- Consumes: the enriched suggestion shape from Task 5.
- Produces: `<AppCompetitorSuggestionsPanel v-model:open="…" :suggestions="…" @add="domain => …" @decline="domain => …" />`

- [ ] **Step 1: Write the failing test**

Create `app/components/app/CompetitorSuggestionsPanel.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorSuggestionsPanel.vue"),
  "utf8",
);

describe("CompetitorSuggestionsPanel", () => {
  it("shows how many of the tracked keywords each suggestion appears in", () => {
    expect(source).toContain("serp.competitors.suggestions.occurrence");
    expect(source).toContain("totalKeywordCount");
  });

  it("marks directories instead of hiding them", () => {
    expect(source).toContain("kind === 'directory'");
    expect(source).toContain("serp.competitors.suggestions.directory");
  });

  it("keeps tracking secondary and declining quiet, since declining is permanent", () => {
    expect(source).toContain('variant="outline"');
    expect(source).toContain('variant="ghost"');
    expect(source).not.toContain("<Button>\n");
  });

  it("shows only the first five until asked for more", () => {
    expect(source).toContain("VISIBLE_SUGGESTIONS");
    expect(source).toContain("serp.competitors.suggestions.showMore");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/CompetitorSuggestionsPanel.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/CompetitorSuggestionsPanel.vue`:

```vue
<script setup lang="ts">
type Suggestion = {
  domain: string;
  occurrenceCount: number;
  totalKeywordCount: number;
  avgPosition: number | null;
  kind: "site" | "directory";
};

const VISIBLE_SUGGESTIONS = 5;

const props = defineProps<{ open: boolean; suggestions: Suggestion[] }>();
defineEmits<{
  "update:open": [value: boolean];
  add: [domain: string];
  decline: [domain: string];
}>();

const expanded = ref(false);

const visible = computed(() =>
  expanded.value
    ? props.suggestions
    : props.suggestions.slice(0, VISIBLE_SUGGESTIONS),
);

const hiddenCount = computed(() =>
  Math.max(0, props.suggestions.length - VISIBLE_SUGGESTIONS),
);
</script>

<template>
  <Sheet :open="open" @update:open="$emit('update:open', $event)">
    <SheetContent side="right" class="w-[380px] sm:max-w-[380px]">
      <SheetHeader>
        <SheetTitle>{{ $t("serp.competitors.suggestions.title") }}</SheetTitle>
        <SheetDescription>{{
          $t("serp.competitors.suggestions.description")
        }}</SheetDescription>
      </SheetHeader>

      <ul class="mt-4 divide-y divide-border">
        <li
          v-for="suggestion in visible"
          :key="suggestion.domain"
          class="flex items-center gap-2 py-2.5"
        >
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm">{{ suggestion.domain }}</p>
            <p class="text-[11px] tabular-nums text-muted-foreground">
              {{
                $t("serp.competitors.suggestions.occurrence", {
                  count: suggestion.occurrenceCount,
                  total: suggestion.totalKeywordCount,
                })
              }}
              ·
              {{
                $t("serp.competitors.suggestions.avgPosition", {
                  value: suggestion.avgPosition ?? "—",
                })
              }}
              <span
                v-if="suggestion.kind === 'directory'"
                class="text-foreground"
              >
                · {{ $t("serp.competitors.suggestions.directory") }}
              </span>
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            @click="$emit('add', suggestion.domain)"
          >
            {{ $t("serp.competitors.suggestions.track") }}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            :aria-label="$t('serp.competitors.decline')"
            @click="$emit('decline', suggestion.domain)"
          >
            ×
          </Button>
        </li>
      </ul>

      <Button
        v-if="!expanded && hiddenCount > 0"
        variant="ghost"
        size="sm"
        class="mt-2 w-full"
        @click="expanded = true"
      >
        {{
          $t("serp.competitors.suggestions.showMore", { count: hiddenCount })
        }}
      </Button>
    </SheetContent>
  </Sheet>
</template>
```

Add to `i18n/locales/de.ts` under `serp.competitors`:

```ts
      suggestions: {
        title: "Vorschläge",
        description: "Domains, die regelmäßig in deinen Suchergebnissen auftauchen.",
        occurrence: "{count} von {total} Keywords",
        avgPosition: "Ø-Pos {value}",
        directory: "Verzeichnis",
        track: "Tracken",
        showMore: "{count} weitere anzeigen",
        inline: "{count} Domains tauchen regelmäßig in deinen Suchergebnissen auf",
        open: "Ansehen",
      },
```

and to `i18n/locales/en.ts`:

```ts
      suggestions: {
        title: "Suggestions",
        description: "Domains that keep showing up in your search results.",
        occurrence: "{count} of {total} keywords",
        avgPosition: "avg pos {value}",
        directory: "Directory",
        track: "Track",
        showMore: "Show {count} more",
        inline: "{count} domains keep showing up in your search results",
        open: "View",
      },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/CompetitorSuggestionsPanel.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add app/components/app/CompetitorSuggestionsPanel.vue app/components/app/CompetitorSuggestionsPanel.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): move competitor discovery into a panel

Twenty-five suggestion rows above the analysis is what made the page
worthless. The list moves behind a button and each entry now carries the
keyword count, the average position and a directory marker, which is enough
to decide without opening the domain."
```

---

### Task 10: Rebuild the page

**Files:**

- Rewrite: `app/pages/project/[project]/serp-tracking/competitors/index.vue`
- Test: `app/pages/project-serp-competitors.test.ts` (rewrite the assertions that describe the old layout)

**Interfaces:**

- Consumes: every component from Tasks 6–9 and the `board.get` endpoint from Task 4.
- Produces: nothing further.

- [ ] **Step 1: Write the failing test**

Replace the layout-describing assertions in `app/pages/project-serp-competitors.test.ts` with:

```ts
describe("competitors page layout", () => {
  it("uses the shared date-range filter in the header, not a bespoke picker", () => {
    expect(source).toContain("AppPrototypeDateRangeFilter");
    expect(source).toContain("PROJECT_PERFORMANCE_PERIOD_OPTIONS");
    expect(source).not.toContain("90 T");
  });

  it("fetches the whole board from one endpoint", () => {
    expect(source).toContain("/competitors/board");
    expect(source.match(/\$fetch</g)?.length).toBeLessThanOrEqual(5);
  });

  it("rebuilds the board when the date range changes", () => {
    expect(source).toContain("`competitor-board:${projectId}:${");
    expect(source).toContain("watch");
  });

  it("renders the four zones in order", () => {
    const chart = source.indexOf("AppCompetitorTrendChart");
    const ranking = source.indexOf("AppCompetitorRankingTable");
    const matrix = source.indexOf("AppCompetitorMatrix");
    const discovery = source.indexOf("AppCompetitorSuggestionsPanel");
    expect(chart).toBeGreaterThan(-1);
    expect(ranking).toBeGreaterThan(chart);
    expect(matrix).toBeGreaterThan(ranking);
    expect(discovery).toBeGreaterThan(-1);
  });

  it("teaches the page instead of rendering an empty board when nothing is tracked", () => {
    expect(source).toContain("hasCompetitors");
    expect(source).toContain("serp.competitors.emptyStateTitle");
    expect(source).toContain("topSuggestions");
  });

  it("hides the suggestions badge rather than rendering a zero", () => {
    expect(source).toContain("suggestionCount > 0");
  });

  it("keeps exactly one primary button on the page", () => {
    expect(source.match(/<Button>\s/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit app/pages/project-serp-competitors.test.ts`
Expected: FAIL on every new assertion.

- [ ] **Step 3: Write minimal implementation**

Rewrite `app/pages/project/[project]/serp-tracking/competitors/index.vue`:

```vue
<script setup lang="ts">
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  type ProjectPerformanceFilterQuery,
  type ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";

definePageMeta({ middleware: "auth", layout: "app", title: "Competitors" });

type BoardResponse = {
  ownDomain: string;
  meta: {
    competitorCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  series: {
    domain: string;
    own: boolean;
    points: {
      date: string;
      visibility: number;
      avgPosition: number | null;
      coverage: number;
    }[];
  }[];
  ranking: {
    id: string | null;
    domain: string;
    label: string | null;
    own: boolean;
    rank: number;
    visibility: number;
    visibilityDelta: number | null;
    avgPosition: number | null;
    coveragePct: number;
    overlapCount: number | null;
  }[];
  matrix: {
    keywords: {
      cuid: string;
      keyword: string;
      volume: number | null;
      gapScore: number;
    }[];
    domains: string[];
    cells: (number | null)[][];
  };
};

type Suggestion = {
  domain: string;
  occurrenceCount: number;
  totalKeywordCount: number;
  avgPosition: number | null;
  kind: "site" | "directory";
};

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

// Same filter mechanism as every GSC and SERP page — the page owns no time
// state of its own, the URL query is the source of truth.
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

function updateFilters(value: Partial<ProjectPerformanceFilters>) {
  router.replace({ query: { ...route.query, ...value } });
}

// SSR cookie forwarding — without this, a direct/refresh load of this page
// 401s server-side and the board renders empty even when data exists.
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const emptyBoard: BoardResponse = {
  ownDomain: "",
  meta: { competitorCount: 0, keywordCount: 0, lastMeasuredAt: null },
  series: [],
  ranking: [],
  matrix: { keywords: [], domains: [], cells: [] },
};

const boardKey = computed(() => {
  const f = performanceFilters.value;
  return `competitor-board:${projectId}:${f.startDate}:${f.endDate}:${f.compare}`;
});

const { data: board, refresh: refreshBoard } = await useAsyncData(
  boardKey,
  () =>
    $fetch<BoardResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/competitors/board`,
      { ...fetchOptions, query: performanceFilters.value },
    ),
  { default: () => emptyBoard, watch: [performanceFilters] },
);

const { data: suggestionsData, refresh: refreshSuggestions } =
  await useAsyncData(
    `competitor-suggestions:${projectId}`,
    () =>
      $fetch<{ suggestions: Suggestion[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions`,
        fetchOptions,
      ),
    { default: () => ({ suggestions: [] as Suggestion[] }) },
  );

const metric = ref<"visibility" | "avgPosition" | "coverage">("visibility");
const panelOpen = ref(false);
const addDialogOpen = ref(false);
const domainInput = ref("");
const labelInput = ref("");
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

const suggestionCount = computed(
  () => suggestionsData.value.suggestions.length,
);
const topSuggestions = computed(() =>
  suggestionsData.value.suggestions.slice(0, 3),
);
const hasCompetitors = computed(() => board.value.meta.competitorCount > 0);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.competitors.title") },
]);

async function addCompetitor(domain: string, label?: string) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/competitors`, {
      method: "POST",
      body: { domain, label },
    });
    domainInput.value = "";
    labelInput.value = "";
    addDialogOpen.value = false;
    await Promise.all([refreshBoard(), refreshSuggestions()]);
  } catch {
    errorMessage.value = t("serp.competitors.errorSubmit");
  } finally {
    submitting.value = false;
  }
}

async function removeCompetitor(id: string) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  await refreshBoard();
}

async function declineSuggestion(domain: string) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions/${encodeURIComponent(domain)}/decline`,
    { method: "POST" },
  );
  await refreshSuggestions();
}
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="$t('serp.competitors.title')"
      :crumbs="crumbs"
    >
      <template #actions>
        <AppPrototypeDateRangeFilter
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :label="$t('serp.competitors.dateRangeLabel')"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
        <Button
          v-if="suggestionCount > 0"
          variant="outline"
          @click="panelOpen = true"
        >
          {{ $t("serp.competitors.suggestions.title") }}
          <span
            class="ml-1.5 rounded-full bg-secondary px-1.5 text-[11px] tabular-nums"
          >
            {{ suggestionCount }}
          </span>
        </Button>
        <Dialog v-model:open="addDialogOpen">
          <DialogTrigger as-child>
            <Button>
              <Icon name="lucide:plus" class="size-4" />
              {{ $t("serp.competitors.addButton") }}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{{
                $t("serp.competitors.dialogTitle")
              }}</DialogTitle>
              <DialogDescription>{{
                $t("serp.competitors.dialogDescription")
              }}</DialogDescription>
            </DialogHeader>
            <div class="space-y-3">
              <div class="space-y-1">
                <label for="competitor-domain" class="text-xs font-medium">
                  {{ $t("serp.competitors.domainLabel") }}
                </label>
                <input
                  id="competitor-domain"
                  v-model="domainInput"
                  type="text"
                  :placeholder="$t('serp.competitors.domainPlaceholder')"
                  class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
                />
              </div>
              <div class="space-y-1">
                <label for="competitor-label" class="text-xs font-medium">
                  {{ $t("serp.competitors.labelLabel") }}
                </label>
                <input
                  id="competitor-label"
                  v-model="labelInput"
                  type="text"
                  class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
                />
              </div>
              <p v-if="errorMessage" class="text-xs text-destructive">
                {{ errorMessage }}
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" @click="addDialogOpen = false">
                {{ $t("serp.competitors.cancel") }}
              </Button>
              <Button
                variant="outline"
                :disabled="submitting || !domainInput.trim()"
                @click="addCompetitor(domainInput, labelInput || undefined)"
              >
                {{
                  submitting
                    ? $t("serp.competitors.submitting")
                    : $t("serp.competitors.submit")
                }}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </template>
    </AppPrototypePageHeader>

    <section class="prototype-content space-y-8">
      <p class="text-xs text-muted-foreground">
        {{
          $t("serp.competitors.meta", {
            competitors: board.meta.competitorCount,
            keywords: board.meta.keywordCount,
            measuredAt: board.meta.lastMeasuredAt ?? "—",
          })
        }}
      </p>

      <AppEmptyState
        v-if="!hasCompetitors"
        icon="lucide:swords"
        :title="$t('serp.competitors.emptyStateTitle')"
        :description="$t('serp.competitors.empty')"
      >
        <ul class="mt-4 space-y-2">
          <li
            v-for="suggestion in topSuggestions"
            :key="suggestion.domain"
            class="flex items-center justify-between gap-3 text-sm"
          >
            <span>
              {{ suggestion.domain }}
              <span class="text-xs text-muted-foreground">
                {{
                  $t("serp.competitors.suggestions.occurrence", {
                    count: suggestion.occurrenceCount,
                    total: suggestion.totalKeywordCount,
                  })
                }}
              </span>
            </span>
            <Button
              variant="outline"
              size="sm"
              @click="addCompetitor(suggestion.domain)"
            >
              {{ $t("serp.competitors.suggestions.track") }}
            </Button>
          </li>
        </ul>
      </AppEmptyState>

      <template v-else>
        <div class="space-y-3">
          <div class="flex items-end justify-between gap-4">
            <div>
              <h2 class="text-sm font-semibold">
                {{ $t("serp.competitors.chart.title") }}
              </h2>
              <p class="text-xs text-muted-foreground">
                {{ $t("serp.competitors.chart.subtitle") }}
              </p>
            </div>
            <div
              class="inline-flex overflow-hidden rounded-sm border border-border"
            >
              <button
                v-for="option in [
                  'visibility',
                  'avgPosition',
                  'coverage',
                ] as const"
                :key="option"
                type="button"
                class="px-2.5 py-1 text-xs"
                :class="
                  metric === option
                    ? 'bg-secondary text-foreground'
                    : 'text-muted-foreground'
                "
                @click="metric = option"
              >
                {{ $t(`serp.competitors.chart.metric.${option}`) }}
              </button>
            </div>
          </div>
          <AppCompetitorTrendChart :series="board.series" :metric="metric" />
        </div>

        <div class="space-y-3">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.competitors.ranking.title") }}
          </h2>
          <AppCompetitorRankingTable
            :rows="board.ranking"
            :compare="performanceFilters.compare"
            @remove="removeCompetitor"
          />
        </div>

        <div class="space-y-3">
          <div>
            <h2 class="text-sm font-semibold">
              {{ $t("serp.competitors.matrix.title") }}
            </h2>
            <p class="text-xs text-muted-foreground">
              {{ $t("serp.competitors.matrix.subtitle") }}
            </p>
          </div>
          <AppCompetitorMatrix :matrix="board.matrix" :project-id="projectId" />
        </div>

        <div
          v-if="suggestionCount > 0"
          class="flex items-center justify-between gap-4 rounded-md border border-dashed border-border p-4"
        >
          <p class="text-sm text-muted-foreground">
            {{
              $t("serp.competitors.suggestions.inline", {
                count: suggestionCount,
              })
            }}
          </p>
          <Button variant="outline" @click="panelOpen = true">
            {{ $t("serp.competitors.suggestions.open") }}
          </Button>
        </div>
      </template>

      <AppCompetitorSuggestionsPanel
        v-model:open="panelOpen"
        :suggestions="suggestionsData.suggestions"
        @add="addCompetitor"
        @decline="declineSuggestion"
      />
    </section>
  </div>
</template>
```

Add the remaining keys to `i18n/locales/de.ts` under `serp.competitors`:

```ts
      dateRangeLabel: "Zeitraum",
      meta: "{competitors} Konkurrenten · {keywords} Keywords · zuletzt gemessen {measuredAt}",
      chart: {
        title: "Sichtbarkeit im Verlauf",
        subtitle: "Volumengewichtet nach CTR-Kurve — dieselbe Kennzahl wie dein Projekt-KPI",
        metric: { visibility: "Sichtbarkeit", avgPosition: "Ø-Position", coverage: "Abdeckung" },
      },
```

(merge into the `chart` object created in Task 6 rather than declaring a second one), plus `ranking.title: "Rangliste"`. Mirror all of it in `i18n/locales/en.ts`:

```ts
      dateRangeLabel: "Period",
      meta: "{competitors} competitors · {keywords} keywords · last measured {measuredAt}",
      chart: {
        title: "Visibility over time",
        subtitle: "Volume-weighted by CTR curve — the same metric as your project KPI",
        metric: { visibility: "Visibility", avgPosition: "Avg position", coverage: "Coverage" },
      },
```

plus `ranking.title: "Ranking"`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/pages/project-serp-competitors.test.ts`
Expected: PASS.
Run: `pnpm test:unit`
Expected: PASS — the whole suite.
Run: `pnpm typecheck`
Expected: no new errors.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add "app/pages/project/[project]/serp-tracking/competitors/index.vue" app/pages/project-serp-competitors.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): rebuild the competitors page as a board

The page gave its whole viewport to a list of domains the project does not
track, and pushed the actual comparison below the fold. It now opens with
where the project stands: a visibility trend, a ranking the project sits
inside, and a matrix showing which keywords belong to someone else.
Discovery keeps the main surface only when there is nothing to compare yet,
which is the one moment it is the actual task."
```

---

### Task 11: Remove the dead layout and verify the whole flow

**Files:**

- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`
- Test: existing suite

**Interfaces:**

- Consumes: everything above.
- Produces: nothing.

- [ ] **Step 1: Find the keys the rebuild orphaned**

Run:

```bash
for key in suggestionsTitle suggestionsEmpty suggestionsEmptyTitle occurrenceCount baselineLabel add decline; do
  printf '%s: ' "$key"
  grep -rl "serp.competitors.$key\|competitors\.$key" app/ server/ --include="*.vue" --include="*.ts" | grep -v i18n/ | wc -l
done
```

Expected: every key whose count is `0` is orphaned. `add` and `decline` are expected to survive (the panel still declines); `suggestionsTitle`, `suggestionsEmpty`, `suggestionsEmptyTitle`, `occurrenceCount` and `baselineLabel` are expected to be orphaned.

- [ ] **Step 2: Write the failing test**

Add to `i18n/__tests__/locale-parity.test.ts` (or create it if the repo has no parity test yet):

```ts
import { describe, expect, it } from "vitest";

import de from "../locales/de";
import en from "../locales/en";

function flatten(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

describe("competitors locale keys", () => {
  it("keeps de and en in step", () => {
    expect(flatten(de.serp.competitors).sort()).toEqual(
      flatten(en.serp.competitors).sort(),
    );
  });

  it("no longer carries the removed suggestion-table keys", () => {
    const keys = flatten(de.serp.competitors);
    expect(keys).not.toContain("suggestionsTitle");
    expect(keys).not.toContain("suggestionsEmpty");
    expect(keys).not.toContain("suggestionsEmptyTitle");
    expect(keys).not.toContain("occurrenceCount");
    expect(keys).not.toContain("baselineLabel");
  });
});
```

Adjust the import shape to whatever `i18n/locales/de.ts` actually exports (default object vs named export) — check the file before writing the import.

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm vitest run --project unit i18n`
Expected: FAIL — the removed keys are still present.

- [ ] **Step 4: Delete the orphaned keys**

Remove `suggestionsTitle`, `suggestionsEmpty`, `suggestionsEmptyTitle`, `occurrenceCount` and `baselineLabel` from the `serp.competitors` block in both `i18n/locales/de.ts` and `i18n/locales/en.ts`. Leave `columns.*`, `add`, `decline`, `remove`, `errorSubmit` and the dialog keys — all are still referenced.

- [ ] **Step 5: Run the full verification**

Run: `pnpm vitest run --project unit i18n`
Expected: PASS.
Run: `pnpm test:unit`
Expected: PASS.
Run: `pnpm typecheck`
Expected: no new errors.
Run: `pnpm lint`
Expected: clean tree afterwards.

Then start the app (`pnpm dev`) and open
`/project/<cuid>/serp-tracking/competitors` and confirm by eye:

1. The date filter in the header changes the chart and the delta column.
2. The own row is the first row of the ranking under every column sort.
3. Switching the matrix to "only where I lose" removes rows with no red cell.
4. A project with zero tracked competitors shows the teaching empty state, not an empty board.

- [ ] **Step 6: Commit**

```bash
git add i18n/locales/de.ts i18n/locales/en.ts i18n/__tests__/locale-parity.test.ts
git commit -m "chore(i18n): drop the copy the old competitors layout owned

The suggestion table and the baseline strip are gone, so their strings are
dead weight. A parity test now fails when de and en drift apart under
serp.competitors, which is how these accumulate in the first place."
```

---

## Self-Review

**Spec coverage**

| Spec section                                                      | Task                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------- |
| Board service, single scan                                        | 3                                                             |
| Board endpoint, shared date contract                              | 4                                                             |
| Own domain as participant                                         | 3                                                             |
| Suggestion enrichment (`totalKeywordCount`, `kind`)               | 5                                                             |
| Zone 1 chart, own line only coloured, inverted axis               | 6                                                             |
| Zone 2 ranking, pinned own row, delta follows compare             | 2 + 7                                                         |
| Zone 3 matrix, three-state colouring, gap ordering, losing filter | 1 + 8                                                         |
| Zone 4 discovery panel, secondary track / quiet decline           | 9                                                             |
| Colour and hierarchy rules                                        | Global Constraints + 10                                       |
| States: 0 competitors, no measurement, 0 suggestions              | 10 (empty state, suggestion badge) + 6 (`noMeasurements`)     |
| Downsampling past 90 days                                         | 1 (`shouldDownsampleToWeeks`) + 3 (applied in `reduceWindow`) |
| i18n                                                              | 6, 7, 8, 9, 10, 11                                            |
| Tests                                                             | every task                                                    |

**Not covered by a task, deliberately:** `withDbRetry` around the board query. The spec lists it as a mitigation, but `serp_rankings` is not a hypertable (`serp-ranking.repo.ts:124-130`) and the repository layer owns retry policy for every other caller; adding it for one service would put the policy in the wrong layer. If the board query starts failing under a twelve-month range, the fix belongs in `serp-ranking.repo.ts` and applies to `getProjectSerpTrend` too. Skeleton loading states are also not a task — `useAsyncData` with a `default` renders the empty board shape, which reads as the zone frames already.

**Type consistency:** `CompetitorBoardRankingRow`, `CompetitorBoardMatrix` and `CompetitorBoardSeries` are defined in Task 3 and re-declared structurally (not imported) in Tasks 6, 7, 8 and 10, because components in this repo do not import server types. Field names were checked across all five occurrences: `id`, `domain`, `label`, `own`, `rank`, `visibility`, `visibilityDelta`, `avgPosition`, `coveragePct`, `overlapCount`; `keywords`/`domains`/`cells`; `date`/`visibility`/`avgPosition`/`coverage`. `classifyCompetitorCell` and `competitorGapScore` keep the same signatures in Tasks 1, 3 and 8.
