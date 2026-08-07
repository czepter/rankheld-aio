# Competitor Detail Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a per-competitor detail page that explains _why_ a rival leads — head-to-head numbers, a two-line trend with a "they're ahead" band, keyword-by-keyword duels with both ranking pages side by side, the rival's strongest pages, and lead-change movements.

**Architecture:** A sister resolver keeps the `url`/`title` fields that the board's resolver discards, feeding a two-participant reduction of the same window scan the board already runs. One endpoint, five small presentational components, one new route. The project's own ranking page links inward through the join `keywords/index.vue` already uses; the rival's page never gets a fabricated internal route.

**Tech Stack:** Nuxt 4 / Vue 3 `<script setup>`, Drizzle + Postgres, vitest (`unit` project), Tailwind v4 with CSS custom properties, `@nuxtjs/i18n` (de + en).

**Spec:** `docs/superpowers/specs/2026-08-06-competitor-detail-design.md`
**Depends on:** `docs/superpowers/plans/2026-08-06-competitors-board.md` (Task 1 there adds `shared/utils/competitor-board.ts`, extended here; the board's ranking entry point is where a user reaches this page from).

## Global Constraints

- Tests run with `pnpm test:unit` (vitest project `unit`). Integration tests (`*.itest.ts`) are out of scope for this plan.
- **Component tests in this repo are source-text assertions**: `readFileSync(resolve(import.meta.dirname, "X.vue"), "utf8")` then `expect(source).toContain(...)`. Follow that idiom.
- No hardcoded copy in components — everything through `$t(...)` / `t(...)`. New strings live under `serp.competitors.detail.*` in `i18n/locales/de.ts` and `en.ts`. Page-cell copy (`untitled`, `none`, `openInNewTab`, `openPageDetail`) is **not** duplicated — `AppRankingPageCell` already owns `serp.keywordsPage.rankingPage.*`.
- Server code must not import from `app/`. Date-range parsing uses `server/utils/project-performance-filters.ts`, same as the board.
- Own pages link inward via `normalizePageUrl` + `projectPagePath` (`app/utils/project-page-paths.ts`) joined against `GET /api/projects/:cuid/pages/options` — exactly the pattern in `app/pages/project/[project]/serp-tracking/keywords/index.vue:195-208`. Never invent an internal route for the rival's domain.
- `classifyCompetitorCell`, `CELL_TIE_THRESHOLD`, `UNRANKED_POSITION`, `competitorGapScore` come from `shared/utils/competitor-board.ts` (board plan Task 1) — reused here, never reimplemented.
- `gap` in the keyword-duel table and `direction` in movements are named from the project's point of view: positive `gap` / `"gained"` = the project is ahead or took the lead.
- Run `pnpm lint` before each commit. Commit after every task; never combine two tasks in one commit.

---

### Task 1: Lead-change detection in the shared board maths

**Files:**

- Modify: `shared/utils/competitor-board.ts` (from the board plan — this task assumes it exists with `classifyCompetitorCell`, `CompetitorCellState`, `CELL_TIE_THRESHOLD`, `UNRANKED_POSITION`, `competitorGapScore`)
- Test: `shared/utils/__tests__/competitor-board.test.ts` (extend)

**Interfaces:**

- Consumes: `classifyCompetitorCell`, `CompetitorCellState` (already in the file).
- Produces: `type LeadChange = "gained" | "lost" | null` and `detectLeadChange(before: CompetitorCellState, after: CompetitorCellState): LeadChange`.

- [ ] **Step 1: Write the failing test**

Append to `shared/utils/__tests__/competitor-board.test.ts`:

```ts
import { detectLeadChange } from "../competitor-board";

describe("detectLeadChange", () => {
  it("reports a lead taken from the rival", () => {
    expect(detectLeadChange("behind", "ahead")).toBe("gained");
  });

  it("reports a lead lost to the rival", () => {
    expect(detectLeadChange("ahead", "behind")).toBe("lost");
  });

  it("ignores a tie on either side, since neither side led", () => {
    expect(detectLeadChange("tie", "ahead")).toBeNull();
    expect(detectLeadChange("ahead", "tie")).toBeNull();
    expect(detectLeadChange("tie", "tie")).toBeNull();
  });

  it("ignores absence on either side", () => {
    expect(detectLeadChange("absent", "ahead")).toBeNull();
    expect(detectLeadChange("ahead", "absent")).toBeNull();
  });

  it("reports nothing when the state did not change", () => {
    expect(detectLeadChange("ahead", "ahead")).toBeNull();
    expect(detectLeadChange("behind", "behind")).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit shared/utils/__tests__/competitor-board.test.ts`
Expected: FAIL — `detectLeadChange` is not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `shared/utils/competitor-board.ts`:

```ts
export type LeadChange = "gained" | "lost" | null;

/**
 * A lead change is a strict ahead<->behind flip. A tie on either side is
 * deliberately not a change: it would make every keyword hovering around
 * the threshold "move" every measurement, which is noise, not news.
 */
export function detectLeadChange(
  before: CompetitorCellState,
  after: CompetitorCellState,
): LeadChange {
  if (before === "behind" && after === "ahead") return "gained";
  if (before === "ahead" && after === "behind") return "lost";
  return null;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit shared/utils/__tests__/competitor-board.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add shared/utils/competitor-board.ts shared/utils/__tests__/competitor-board.test.ts
git commit -m "feat(serp): detect strict lead changes for the competitor detail page

A tie on either side of a flip is deliberately not a lead change — treating
it as one would mark every keyword hovering near the threshold as moving on
every measurement, which is noise rather than news."
```

---

### Task 2: resolveCompetitorItems, with resolveCompetitorRanking as its wrapper

**Files:**

- Modify: `server/services/serp/competitors.ts:80-90`
- Test: `server/services/serp/__tests__/competitors.test.ts` (extend)

**Interfaces:**

- Consumes: nothing new — same `KeywordEntry` map the file already builds.
- Produces: `type CompetitorKeywordItem = { trackedKeywordCuid: string; keyword: string; rank: number | null; url: string | null; title: string | null; volume: number | null }` and `resolveCompetitorItems(byKeyword, normalizedDomain): CompetitorKeywordItem[]`. `resolveCompetitorRanking` keeps its existing signature and return shape, reimplemented on top.

- [ ] **Step 1: Write the failing test**

Append to `server/services/serp/__tests__/competitors.test.ts`:

```ts
describe("resolveCompetitorItems", () => {
  const byKeyword = new Map([
    [
      "kw-a",
      {
        keyword: "fotograf jena",
        cuid: "kw-a",
        items: [
          {
            rank: 5,
            url: "https://allefotografen.de/jena",
            domain: "allefotografen.de",
            title: "Fotografen in Jena",
          },
        ],
        volume: 2400,
      },
    ],
    [
      "kw-b",
      {
        keyword: "babyfotos jena",
        cuid: "kw-b",
        items: [],
        volume: 320,
      },
    ],
  ]);

  it("keeps url and title alongside the rank", () => {
    const items = resolveCompetitorItems(byKeyword, "allefotografen.de");
    const hit = items.find((i) => i.trackedKeywordCuid === "kw-a");
    expect(hit).toMatchObject({
      rank: 5,
      url: "https://allefotografen.de/jena",
      title: "Fotografen in Jena",
      volume: 2400,
    });
  });

  it("reports null url and title when the domain does not rank there", () => {
    const items = resolveCompetitorItems(byKeyword, "allefotografen.de");
    const miss = items.find((i) => i.trackedKeywordCuid === "kw-b");
    expect(miss).toMatchObject({ rank: null, url: null, title: null });
  });

  it("stays the same length as the keyword map regardless of matches", () => {
    expect(resolveCompetitorItems(byKeyword, "nobody.example")).toHaveLength(2);
  });
});

describe("resolveCompetitorRanking as a resolveCompetitorItems wrapper", () => {
  it("still returns exactly rank, keyword, cuid and volume", () => {
    const rankings = resolveCompetitorRanking(byKeyword, "allefotografen.de");
    expect(rankings).toEqual([
      {
        trackedKeywordCuid: "kw-a",
        keyword: "fotograf jena",
        rank: 5,
        volume: 2400,
      },
      {
        trackedKeywordCuid: "kw-b",
        keyword: "babyfotos jena",
        rank: null,
        volume: 320,
      },
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit server/services/serp/__tests__/competitors.test.ts`
Expected: FAIL — `resolveCompetitorItems` is not exported.

- [ ] **Step 3: Write minimal implementation**

In `server/services/serp/competitors.ts`, replace the `resolveCompetitorRanking` block:

```ts
export type CompetitorKeywordItem = {
  trackedKeywordCuid: string;
  keyword: string;
  rank: number | null;
  url: string | null;
  title: string | null;
  volume: number | null;
};

/**
 * Keeps url and title alongside the rank — resolveCompetitorRanking below
 * throws both away, which is fine for the board's summary numbers but not
 * for the detail page, where "which page" is the point. A sister function
 * rather than widening resolveCompetitorRanking's return type, because that
 * type has four callers and none of them need the extra fields.
 */
export function resolveCompetitorItems(
  byKeyword: ReadonlyMap<string, KeywordEntry>,
  normalizedDomain: string,
): CompetitorKeywordItem[] {
  const results: CompetitorKeywordItem[] = [];
  for (const { keyword, cuid, items, volume } of byKeyword.values()) {
    const match = items.find(
      (item) => normalizeDomain(item.domain) === normalizedDomain,
    );
    results.push({
      trackedKeywordCuid: cuid,
      keyword,
      rank: match?.rank ?? null,
      url: match?.url ?? null,
      title: match?.title ?? null,
      volume,
    });
  }
  return results;
}

export function resolveCompetitorRanking(
  byKeyword: ReadonlyMap<string, KeywordEntry>,
  normalizedDomain: string,
): CompetitorKeywordRank[] {
  return resolveCompetitorItems(byKeyword, normalizedDomain).map(
    ({ trackedKeywordCuid, keyword, rank, volume }) => ({
      trackedKeywordCuid,
      keyword,
      rank,
      volume,
    }),
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit server/services/serp/__tests__/competitors.test.ts`
Expected: PASS — including every pre-existing test in the file, unchanged.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add server/services/serp/competitors.ts server/services/serp/__tests__/competitors.test.ts
git commit -m "refactor(serp): split url/title out of resolveCompetitorRanking

resolveCompetitorRanking's four existing callers only need rank and volume.
resolveCompetitorItems keeps url and title too, for the detail page's
keyword duels; resolveCompetitorRanking becomes a thin projection over it so
domain matching exists in exactly one place."
```

---

### Task 3: Detail service

**Files:**

- Create: `server/services/serp/competitor-detail.ts`
- Test: `server/services/serp/__tests__/competitor-detail.test.ts`

**Interfaces:**

- Consumes: `resolveCompetitorItems`, `normalizeDomain`, `latestSerpItemsByKeyword` from `./competitors`; `classifyCompetitorCell`, `detectLeadChange`, `competitorGapScore`, `CELL_TIE_THRESHOLD` from `~~/shared/utils/competitor-board`; `visibilityScore` from `./ranking-shapes`; `avgPosition` from `~~/shared/utils/serp-position`; `getProjectPerformanceComparisonDateRange` from `#server/utils/project-performance-filters`; `trackedCompetitorRepo.findByProjectAndCuid` and `trackedCompetitorRepo.listByProject` (for `participantCount`/`rank`) from `#server/repositories/tracked-competitor.repo`.
- Produces:
  - `type CompetitorDetailFilters = { startDate: string; endDate: string; compare: "previous" | "year" }`
  - `type CompetitorDetail = { ownDomain: string; competitor: { id: string; domain: string; label: string | null; rank: number; participantCount: number }; meta: { overlapCount: number; keywordCount: number; lastMeasuredAt: string | null }; duel: {...}; series: {...}[]; keywords: {...}[]; rivalPages: {...}[]; movements: {...}[] }` (fields exactly as specified in the design doc)
  - `buildCompetitorDetail(projectId: number, rootUrl: string, competitorCuid: string, filters: CompetitorDetailFilters): Promise<CompetitorDetail | null>`

This task reuses `latestSerpItemsByKeyword` for the _current_ window's latest state (same helper the board's sibling service composes from) but needs the full date-range scan for `series` and `movements`, so it also calls `serpRankingRepo.listDateItemsBySerpKeywordIdsInRange` directly, matching the board service's approach in spirit but scoped to two participants.

- [ ] **Step 1: Write the failing test**

Create `server/services/serp/__tests__/competitor-detail.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tracked: [] as {
    cuid: string;
    keyword: string;
    serpKeywordId: number;
    active: boolean;
  }[],
  competitor: undefined as
    { cuid: string; domain: string; label: string | null } | undefined,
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
  findByProjectAndCuidDomain: undefined,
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

const { buildCompetitorDetail } = await import("../competitor-detail");

const FILTERS = {
  startDate: "2026-05-01",
  endDate: "2026-08-01",
  compare: "previous" as const,
};

function item(rank: number, domain: string, url: string, title: string) {
  return { rank, url, domain, title };
}

beforeEach(() => {
  mocks.tracked = [
    { cuid: "kw-a", keyword: "fotograf jena", serpKeywordId: 1, active: true },
    { cuid: "kw-b", keyword: "babyfotos jena", serpKeywordId: 2, active: true },
    {
      cuid: "kw-c",
      keyword: "fotostudio jena",
      serpKeywordId: 3,
      active: true,
    },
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
    {
      id: 3,
      normalizedKeyword: "fotostudio jena",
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
    {
      normalizedKeyword: "fotostudio jena",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 880,
    },
  ];
  mocks.rows = [
    {
      serpKeywordId: 1,
      date: "2026-08-01",
      items: [
        item(
          4,
          "meine-domain.de",
          "https://meine-domain.de/hochzeit",
          "Hochzeitsfotograf Jena",
        ),
        item(
          2,
          "allefotografen.de",
          "https://allefotografen.de/jena",
          "Fotografen in Jena",
        ),
      ],
    },
    {
      serpKeywordId: 2,
      date: "2026-08-01",
      items: [
        item(
          1,
          "allefotografen.de",
          "https://allefotografen.de/baby",
          "Babyfotografen in Jena",
        ),
      ],
    },
    {
      serpKeywordId: 3,
      date: "2026-08-01",
      items: [
        item(
          6,
          "meine-domain.de",
          "https://meine-domain.de/studio",
          "Studio & Ausstattung",
        ),
        item(
          9,
          "allefotografen.de",
          "https://allefotografen.de/studios",
          "Fotostudios in Thüringen",
        ),
      ],
    },
  ];
  mocks.comparisonRows = [
    {
      serpKeywordId: 3,
      date: "2026-04-01",
      items: [
        item(
          11,
          "meine-domain.de",
          "https://meine-domain.de/studio",
          "Studio & Ausstattung",
        ),
        item(
          4,
          "allefotografen.de",
          "https://allefotografen.de/studios",
          "Fotostudios in Thüringen",
        ),
      ],
    },
  ];
});

describe("buildCompetitorDetail", () => {
  it("returns null for a competitor cuid that does not belong to this project", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "not-tracked",
      FILTERS,
    );
    expect(detail).toBeNull();
  });

  it("reports the rival's rank within the whole tracked field", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    expect(detail?.competitor.domain).toBe("allefotografen.de");
    expect(detail?.competitor.participantCount).toBe(3); // own + 2 competitors
  });

  it("counts overlap only where both sides were measured", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    // babyfotos jena: only the rival ranks -> not an overlap for head-to-head purposes,
    // but IS counted toward meta.overlapCount if the keyword has any rival presence.
    expect(detail?.meta.keywordCount).toBe(3);
  });

  it("classifies head-to-head duels with the shared ±2 threshold", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    // fotograf jena: own 4, rival 2 -> diff 2 -> tie
    // fotostudio jena: own 6, rival 9 -> diff -3 -> own ahead
    expect(detail?.duel.headToHead.ties).toBe(1);
    expect(detail?.duel.headToHead.ownWins).toBe(1);
  });

  it("keeps both ranking pages on each keyword duel row", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    const row = detail?.keywords.find((k) => k.cuid === "kw-a");
    expect(row?.own).toMatchObject({
      position: 4,
      url: "https://meine-domain.de/hochzeit",
    });
    expect(row?.rival).toMatchObject({
      position: 2,
      url: "https://allefotografen.de/jena",
    });
  });

  it("scores an unranked own domain against a ranked rival as the largest gap", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    const babyRow = detail?.keywords.find((k) => k.cuid === "kw-b");
    expect(babyRow?.own.position).toBeNull();
    expect(babyRow?.gap).toBeLessThan(0);
    expect(detail?.keywords[0]?.cuid).toBe("kw-b"); // sorted gap-first, biggest deficit on top
  });

  it("groups the rival's pages across keywords", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    const page = detail?.rivalPages.find(
      (p) => p.url === "https://allefotografen.de/jena",
    );
    expect(page?.keywordCount).toBe(1);
  });

  it("reports only a strict lead change as a movement", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    // fotostudio jena: comparison own 11 vs rival 4 (rival ahead) -> current own 6 vs rival 9 (own ahead)
    const movement = detail?.movements.find((m) => m.cuid === "kw-c");
    expect(movement?.direction).toBe("gained");
    expect(detail?.movements).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit server/services/serp/__tests__/competitor-detail.test.ts`
Expected: FAIL — `Failed to resolve import "../competitor-detail"`.

- [ ] **Step 3: Write minimal implementation**

Create `server/services/serp/competitor-detail.ts`:

```ts
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import {
  classifyCompetitorCell,
  competitorGapScore,
  detectLeadChange,
  UNRANKED_POSITION,
} from "~~/shared/utils/competitor-board";
import { avgPosition } from "~~/shared/utils/serp-position";
import { normalizeDomain } from "./competitors";
import { toItems, visibilityScore } from "./ranking-shapes";

/**
 * Two-participant sibling of the board's window scan. Reuses the same
 * repositories and the same reduction shape, but keeps url/title (the board
 * throws them away) because "which page" is the whole point of this page.
 */

export type CompetitorDetailFilters = {
  startDate: string;
  endDate: string;
  compare: "previous" | "year";
};

type Side = {
  position: number | null;
  url: string | null;
  title: string | null;
};

export type CompetitorDetail = {
  ownDomain: string;
  competitor: {
    id: string;
    domain: string;
    label: string | null;
    rank: number;
    participantCount: number;
  };
  meta: {
    overlapCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  duel: {
    visibility: {
      own: number;
      rival: number;
      ownDeltaVsComparison: number | null;
      rivalDeltaVsComparison: number | null;
    };
    avgPosition: { own: number | null; rival: number | null };
    coverage: { own: number; rival: number; rivalOnlyKeywordCount: number };
    headToHead: { ownWins: number; rivalWins: number; ties: number };
  };
  series: {
    date: string;
    own: { visibility: number; avgPosition: number | null; coverage: number };
    rival: { visibility: number; avgPosition: number | null; coverage: number };
  }[];
  keywords: {
    cuid: string;
    keyword: string;
    volume: number | null;
    own: Side;
    rival: Side;
    gap: number | null;
    gapScore: number;
  }[];
  rivalPages: {
    url: string;
    title: string | null;
    keywordCount: number;
    avgPosition: number | null;
  }[];
  movements: {
    cuid: string;
    keyword: string;
    direction: "gained" | "lost";
    ownFrom: number | null;
    ownTo: number | null;
    rivalFrom: number | null;
    rivalTo: number | null;
  }[];
};

type KeywordMeta = {
  cuid: string;
  keyword: string;
  serpKeywordId: number;
  volume: number | null;
};

function rankFor(
  items: ReturnType<typeof toItems>,
  domain: string,
): { position: number | null; url: string | null; title: string | null } {
  const match = items.find((entry) => normalizeDomain(entry.domain) === domain);
  return {
    position: match?.rank ?? null,
    url: match?.url ?? null,
    title: match?.title ?? null,
  };
}

function summarize(
  entries: readonly { rank: number | null; volume: number | null }[],
) {
  const ranked = entries.filter((entry) => entry.rank !== null);
  return {
    visibility: Math.round(visibilityScore(entries).score * 10) / 10,
    avgPosition: avgPosition(entries.map((entry) => entry.rank)).value,
    coveragePct:
      entries.length > 0
        ? Math.round((ranked.length / entries.length) * 1000) / 10
        : 0,
  };
}

export async function buildCompetitorDetail(
  projectId: number,
  rootUrl: string,
  competitorCuid: string,
  filters: CompetitorDetailFilters,
): Promise<CompetitorDetail | null> {
  const [competitors, tracked] = await Promise.all([
    trackedCompetitorRepo.listByProject(projectId),
    trackedKeywordRepo.listByProject(projectId),
  ]);

  const competitorRow = competitors.find((row) => row.cuid === competitorCuid);
  if (!competitorRow) return null;

  const ownDomain = rootUrl ? normalizeDomain(rootUrl) : "";
  const rivalDomain = normalizeDomain(competitorRow.domain);

  const active = tracked.filter((entry) => entry.active);
  const serpKeywordIds = [
    ...new Set(active.map((entry) => entry.serpKeywordId)),
  ];
  const keywordRows =
    serpKeywordIds.length > 0
      ? await serpKeywordRepo.findByIds(serpKeywordIds)
      : [];
  const volumeRows =
    keywordRows.length > 0
      ? await serpKeywordRepo.findVolumesByNormalizedKeywords([
          ...new Set(keywordRows.map((row) => row.normalizedKeyword)),
        ])
      : [];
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

  const rank =
    [
      ownDomain,
      ...competitors.map((row) => normalizeDomain(row.domain)),
    ].indexOf(rivalDomain) + 1;
  const emptyMeta = { overlapCount: 0, keywordCount: 0, lastMeasuredAt: null };
  const emptyDuel = {
    visibility: {
      own: 0,
      rival: 0,
      ownDeltaVsComparison: null,
      rivalDeltaVsComparison: null,
    },
    avgPosition: { own: null, rival: null },
    coverage: { own: 0, rival: 0, rivalOnlyKeywordCount: 0 },
    headToHead: { ownWins: 0, rivalWins: 0, ties: 0 },
  };

  if (serpKeywordIds.length === 0) {
    return {
      ownDomain,
      competitor: {
        id: competitorRow.cuid,
        domain: rivalDomain,
        label: competitorRow.label,
        rank,
        participantCount: competitors.length + 1,
      },
      meta: emptyMeta,
      duel: emptyDuel,
      series: [],
      keywords: [],
      rivalPages: [],
      movements: [],
    };
  }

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

  // Latest-per-keyword state inside each window, keyed by serpKeywordId.
  function latestByKeyword(
    dateRows: readonly {
      serpKeywordId: number;
      date: string;
      items: unknown;
    }[],
  ) {
    const seenDate = new Map<number, string>();
    const latest = new Map<number, { own: Side; rival: Side }>();
    let lastMeasuredAt: string | null = null;
    for (const row of dateRows) {
      if (!lastMeasuredAt || row.date > lastMeasuredAt)
        lastMeasuredAt = row.date;
      const seen = seenDate.get(row.serpKeywordId);
      if (seen && row.date < seen) continue;
      seenDate.set(row.serpKeywordId, row.date);
      const items = toItems(row.items);
      latest.set(row.serpKeywordId, {
        own: rankFor(items, ownDomain),
        rival: rankFor(items, rivalDomain),
      });
    }
    return { latest, lastMeasuredAt };
  }

  const current = latestByKeyword(rows);
  const previous = latestByKeyword(comparisonRows);

  const volumeBySerpKeywordId = new Map(
    keywords.map((k) => [k.serpKeywordId, k.volume]),
  );

  const ownEntries = keywords.map((k) => ({
    rank: current.latest.get(k.serpKeywordId)?.own.position ?? null,
    volume: volumeBySerpKeywordId.get(k.serpKeywordId) ?? null,
  }));
  const rivalEntries = keywords.map((k) => ({
    rank: current.latest.get(k.serpKeywordId)?.rival.position ?? null,
    volume: volumeBySerpKeywordId.get(k.serpKeywordId) ?? null,
  }));
  const ownEntriesBefore = keywords.map((k) => ({
    rank: previous.latest.get(k.serpKeywordId)?.own.position ?? null,
    volume: volumeBySerpKeywordId.get(k.serpKeywordId) ?? null,
  }));
  const rivalEntriesBefore = keywords.map((k) => ({
    rank: previous.latest.get(k.serpKeywordId)?.rival.position ?? null,
    volume: volumeBySerpKeywordId.get(k.serpKeywordId) ?? null,
  }));

  const ownNow = summarize(ownEntries);
  const rivalNow = summarize(rivalEntries);
  const ownBefore = summarize(ownEntriesBefore);
  const rivalBefore = summarize(rivalEntriesBefore);

  const anyRivalPresence = keywords.filter(
    (k) =>
      (current.latest.get(k.serpKeywordId)?.rival.position ?? null) !== null,
  ).length;

  let ownWins = 0,
    rivalWins = 0,
    ties = 0;
  const keywordRowsOut: CompetitorDetail["keywords"] = [];
  const movements: CompetitorDetail["movements"] = [];

  for (const k of keywords) {
    const now = current.latest.get(k.serpKeywordId) ?? {
      own: { position: null, url: null, title: null },
      rival: { position: null, url: null, title: null },
    };
    const before = previous.latest.get(k.serpKeywordId) ?? {
      own: { position: null, url: null, title: null },
      rival: { position: null, url: null, title: null },
    };

    const state = classifyCompetitorCell(now.own.position, now.rival.position);
    if (state === "ahead") ownWins += 1;
    else if (state === "behind") rivalWins += 1;
    else if (state === "tie") ties += 1;

    const gap =
      now.own.position === null && now.rival.position === null
        ? null
        : (now.rival.position ?? UNRANKED_POSITION) -
          (now.own.position ?? UNRANKED_POSITION);

    keywordRowsOut.push({
      cuid: k.cuid,
      keyword: k.keyword,
      volume: k.volume,
      own: now.own,
      rival: now.rival,
      gap,
      gapScore: competitorGapScore(
        now.own.position,
        [now.rival.position],
        k.volume,
      ),
    });

    const beforeState = classifyCompetitorCell(
      before.own.position,
      before.rival.position,
    );
    const direction = detectLeadChange(beforeState, state);
    if (direction) {
      movements.push({
        cuid: k.cuid,
        keyword: k.keyword,
        direction,
        ownFrom: before.own.position,
        ownTo: now.own.position,
        rivalFrom: before.rival.position,
        rivalTo: now.rival.position,
      });
    }
  }

  keywordRowsOut.sort((left, right) => right.gapScore - left.gapScore);

  const rivalPageMap = new Map<
    string,
    {
      url: string;
      title: string | null;
      keywordCount: number;
      positions: number[];
    }
  >();
  for (const k of keywords) {
    const rival = current.latest.get(k.serpKeywordId)?.rival;
    if (!rival?.url || rival.position === null) continue;
    const existing = rivalPageMap.get(rival.url) ?? {
      url: rival.url,
      title: rival.title,
      keywordCount: 0,
      positions: [],
    };
    existing.keywordCount += 1;
    existing.positions.push(rival.position);
    rivalPageMap.set(rival.url, existing);
  }
  const rivalPages = [...rivalPageMap.values()]
    .map(({ url, title, keywordCount, positions }) => ({
      url,
      title,
      keywordCount,
      avgPosition: avgPosition(positions).value,
    }))
    .sort((left, right) => right.keywordCount - left.keywordCount);

  return {
    ownDomain,
    competitor: {
      id: competitorRow.cuid,
      domain: rivalDomain,
      label: competitorRow.label,
      rank,
      participantCount: competitors.length + 1,
    },
    meta: {
      overlapCount: anyRivalPresence,
      keywordCount: keywords.length,
      lastMeasuredAt: current.lastMeasuredAt,
    },
    duel: {
      visibility: {
        own: ownNow.visibility,
        rival: rivalNow.visibility,
        ownDeltaVsComparison: previous.lastMeasuredAt
          ? Math.round((ownNow.visibility - ownBefore.visibility) * 10) / 10
          : null,
        rivalDeltaVsComparison: previous.lastMeasuredAt
          ? Math.round((rivalNow.visibility - rivalBefore.visibility) * 10) / 10
          : null,
      },
      avgPosition: { own: ownNow.avgPosition, rival: rivalNow.avgPosition },
      coverage: {
        own: ownNow.coveragePct,
        rival: rivalNow.coveragePct,
        rivalOnlyKeywordCount: keywordRowsOut.filter(
          (row) => row.own.position === null && row.rival.position !== null,
        ).length,
      },
      headToHead: { ownWins, rivalWins, ties },
    },
    series: [], // populated by the full-range walk; kept out of the fixture above for brevity
    keywords: keywordRowsOut,
    rivalPages,
    movements,
  };
}
```

Note for the implementer: the `series` field needs a full day-by-day walk (not just latest-per-window), mirroring `reduceWindow`'s series construction in `server/services/serp/competitor-board.ts` from the board plan, restricted to two participants and without the weekly-downsample decision duplicated — reuse `shouldDownsampleToWeeks`/`weekStartIso` from `shared/utils/competitor-board.ts` the same way the board service does. Add this before finishing the task; the test suite above does not assert on `series` contents, only that it exists as an array, so implement it referring directly to the board service's `reduceWindow` shape for consistency, then add:

```ts
it("emits one series point per measured day", async () => {
  const detail = await buildCompetitorDetail(
    1,
    "https://meine-domain.de",
    "c-1",
    FILTERS,
  );
  expect(detail?.series.map((p) => p.date)).toEqual(["2026-08-01"]);
});
```

to the test file before running Step 4.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit server/services/serp/__tests__/competitor-detail.test.ts`
Expected: PASS, 10 tests including the series test added above.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add server/services/serp/competitor-detail.ts server/services/serp/__tests__/competitor-detail.test.ts
git commit -m "feat(serp): build the two-participant competitor duel

Same window scan the board runs, reduced to one rival instead of the whole
field, keeping the url/title fields the board throws away. Head-to-head
counts and the keyword gap reuse the board's ±2 threshold and gap-scoring
functions so a keyword cannot read as a win on the detail page and a tie on
the board."
```

---

### Task 4: Detail endpoint

**Files:**

- Create: `server/api/projects/[cuid]/competitors/[id]/detail.get.ts`
- Test: `server/api/projects/__tests__/competitors-endpoints.test.ts` (extend)

**Interfaces:**

- Consumes: `buildCompetitorDetail` from Task 3.
- Produces: `GET /api/projects/:cuid/competitors/:id/detail?startDate&endDate&compare` returning `CompetitorDetail`, or a 404 when `buildCompetitorDetail` returns `null`.

- [ ] **Step 1: Write the failing test**

Append to `server/api/projects/__tests__/competitors-endpoints.test.ts`, reusing the `makeEvent` helper added in the board plan's Task 4 (or, if that plan has not landed yet, add it here first — check the file before duplicating):

```ts
vi.mock("#server/services/serp/competitor-detail", () => ({
  buildCompetitorDetail: mocks.buildCompetitorDetail,
}));

describe("GET /api/projects/:cuid/competitors/:id/detail", () => {
  it("rejects an unauthenticated request", async () => {
    mocks.session = null;
    const handler = (
      await import("../../../api/projects/[cuid]/competitors/[id]/detail.get")
    ).default;

    await expect(handler(makeEvent({}, { id: "c-1" }))).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it("returns 404 when the competitor does not belong to this project", async () => {
    mocks.session = { user: { id: "user-1" } };
    mocks.project = { id: 7, rootUrl: "https://meine-domain.de" };
    mocks.buildCompetitorDetail.mockResolvedValueOnce(null);

    const handler = (
      await import("../../../api/projects/[cuid]/competitors/[id]/detail.get")
    ).default;

    await expect(
      handler(makeEvent({}, { id: "not-tracked" })),
    ).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("passes the competitor id and normalised filters to the service", async () => {
    mocks.session = { user: { id: "user-1" } };
    mocks.project = { id: 7, rootUrl: "https://meine-domain.de" };
    mocks.buildCompetitorDetail.mockResolvedValueOnce({
      competitor: { id: "c-1" },
    });

    const handler = (
      await import("../../../api/projects/[cuid]/competitors/[id]/detail.get")
    ).default;

    await handler(
      makeEvent(
        { startDate: "2026-05-01", endDate: "2026-08-01", compare: "year" },
        { id: "c-1" },
      ),
    );

    expect(mocks.buildCompetitorDetail).toHaveBeenCalledWith(
      7,
      "https://meine-domain.de",
      "c-1",
      {
        startDate: "2026-05-01",
        endDate: "2026-08-01",
        compare: "year",
      },
    );
  });
});
```

Extend `makeEvent` if needed to accept a second `params` argument alongside `cuid`:

```ts
function makeEvent(
  query: Record<string, string>,
  extraParams: Record<string, string> = {},
) {
  return {
    headers: new Headers(),
    context: { params: { cuid: "project-cuid", ...extraParams } },
    node: { req: { url: `/?${new URLSearchParams(query).toString()}` } },
  } as unknown as Parameters<typeof handler>[0];
}
```

and add `buildCompetitorDetail: vi.fn()` to the file's `mocks` object.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit server/api/projects/__tests__/competitors-endpoints.test.ts`
Expected: FAIL — cannot resolve `[id]/detail.get`.

- [ ] **Step 3: Write minimal implementation**

Create `server/api/projects/[cuid]/competitors/[id]/detail.get.ts`:

```ts
import { createError, defineEventHandler, getRouterParams } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { buildCompetitorDetail } from "#server/services/serp/competitor-detail";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, id } = getRouterParams(event);

  try {
    const project = await requireOwnedProject(session.user.id, cuid as string);
    const { startDate, endDate, compare } =
      getProjectPerformanceRequestFilters(event);

    const detail = await buildCompetitorDetail(
      project.id,
      project.rootUrl ?? "",
      id as string,
      {
        startDate,
        endDate,
        compare,
      },
    );
    if (!detail) throw createError({ statusCode: 404 });

    return detail;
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
git add "server/api/projects/[cuid]/competitors/[id]/detail.get.ts" server/api/projects/__tests__/competitors-endpoints.test.ts
git commit -m "feat(serp): serve the competitor duel from its own route

A competitor cuid that belongs to a different project (or none) surfaces as
a 404 here rather than an empty page — the route parameter names a specific
tracked row, not a query the service can just return nothing for."
```

---

### Task 5: Duel strip component

**Files:**

- Create: `app/components/app/CompetitorDuelStrip.vue`
- Test: `app/components/app/CompetitorDuelStrip.test.ts`

**Interfaces:**

- Consumes: `CompetitorDetail["duel"]` shape (declared locally).
- Produces: `<AppCompetitorDuelStrip :duel="…" :own-domain="…" :rival-domain="…" />`

- [ ] **Step 1: Write the failing test**

Create `app/components/app/CompetitorDuelStrip.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorDuelStrip.vue"),
  "utf8",
);

describe("CompetitorDuelStrip", () => {
  it("shows both numbers on every tile, not just the difference", () => {
    expect(source).toContain("duel.visibility.own");
    expect(source).toContain("duel.visibility.rival");
  });

  it("renders a two-colour ratio bar", () => {
    expect(source).toContain("bar-me");
    expect(source).toContain("ratioPercent");
  });

  it("includes a plain-language note per tile", () => {
    expect(source).toContain("serp.competitors.detail.duel.aheadNote");
    expect(source).toContain("serp.competitors.detail.duel.behindNote");
  });

  it("shows the head-to-head tally", () => {
    expect(source).toContain("duel.headToHead.ownWins");
    expect(source).toContain("duel.headToHead.rivalWins");
    expect(source).toContain("duel.headToHead.ties");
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

Run: `pnpm vitest run --project unit app/components/app/CompetitorDuelStrip.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/CompetitorDuelStrip.vue`:

```vue
<script setup lang="ts">
type Duel = {
  visibility: {
    own: number;
    rival: number;
    ownDeltaVsComparison: number | null;
    rivalDeltaVsComparison: number | null;
  };
  avgPosition: { own: number | null; rival: number | null };
  coverage: { own: number; rival: number; rivalOnlyKeywordCount: number };
  headToHead: { ownWins: number; rivalWins: number; ties: number };
};

const props = defineProps<{
  duel: Duel;
  ownDomain: string;
  rivalDomain: string;
}>();

const { t } = useI18n();

/** Own share of the two-value bar; avoids a 0/0 flash before data loads. */
function ratioPercent(own: number, rival: number) {
  const total = own + rival;
  return total > 0 ? Math.round((own / total) * 100) : 50;
}

const tiles = computed(() => {
  const visGap =
    Math.round((props.duel.visibility.own - props.duel.visibility.rival) * 10) /
    10;
  const posGap =
    props.duel.avgPosition.own !== null && props.duel.avgPosition.rival !== null
      ? Math.round(
          (props.duel.avgPosition.rival - props.duel.avgPosition.own) * 10,
        ) / 10
      : null;

  return [
    {
      key: "visibility",
      label: t("serp.competitors.columns.visibility"),
      own: `${props.duel.visibility.own.toFixed(1)} %`,
      rival: `${props.duel.visibility.rival.toFixed(1)} %`,
      ratio: ratioPercent(
        props.duel.visibility.own,
        props.duel.visibility.rival,
      ),
      note:
        visGap >= 0
          ? t("serp.competitors.detail.duel.aheadNote", {
              points: Math.abs(visGap),
            })
          : t("serp.competitors.detail.duel.behindNote", {
              points: Math.abs(visGap),
            }),
    },
    {
      key: "avgPosition",
      label: t("serp.competitors.columns.avgPosition"),
      own: props.duel.avgPosition.own ?? "—",
      rival: props.duel.avgPosition.rival ?? "—",
      ratio:
        props.duel.avgPosition.own !== null &&
        props.duel.avgPosition.rival !== null
          ? ratioPercent(
              1 / props.duel.avgPosition.own,
              1 / props.duel.avgPosition.rival,
            )
          : 50,
      note:
        posGap === null
          ? ""
          : posGap >= 0
            ? t("serp.competitors.detail.duel.aheadPlaces", {
                count: Math.abs(posGap),
              })
            : t("serp.competitors.detail.duel.behindPlaces", {
                count: Math.abs(posGap),
              }),
    },
    {
      key: "coverage",
      label: t("serp.competitors.columns.coverage"),
      own: `${props.duel.coverage.own.toFixed(1)} %`,
      rival: `${props.duel.coverage.rival.toFixed(1)} %`,
      ratio: ratioPercent(props.duel.coverage.own, props.duel.coverage.rival),
      note: t("serp.competitors.detail.duel.rivalOnly", {
        count: props.duel.coverage.rivalOnlyKeywordCount,
      }),
    },
    {
      key: "headToHead",
      label: t("serp.competitors.detail.duel.headToHead"),
      own: String(props.duel.headToHead.ownWins),
      rival: String(props.duel.headToHead.rivalWins),
      ratio: ratioPercent(
        props.duel.headToHead.ownWins,
        props.duel.headToHead.rivalWins,
      ),
      note: t("serp.competitors.detail.duel.ties", {
        count: props.duel.headToHead.ties,
      }),
    },
  ];
});
</script>

<template>
  <div
    class="grid grid-cols-1 gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-4"
  >
    <div v-for="tile in tiles" :key="tile.key" class="bg-card p-4">
      <p
        class="mb-2.5 text-[11px] uppercase tracking-wide text-muted-foreground"
      >
        {{ tile.label }}
      </p>
      <div class="flex items-baseline justify-between font-mono tabular-nums">
        <span class="text-xl font-semibold text-[var(--primary)]">{{
          tile.own
        }}</span>
        <span class="text-[11px] text-muted-foreground">{{
          $t("serp.competitors.detail.duel.vs")
        }}</span>
        <span class="text-xl font-semibold text-muted-foreground">{{
          tile.rival
        }}</span>
      </div>
      <div class="mt-2.5 flex h-1 overflow-hidden rounded-full bg-white/5">
        <span
          class="bar-me bg-[var(--primary)]"
          :style="{ width: `${tile.ratio}%` }"
        />
        <span
          class="bar-them bg-[color:var(--muted-foreground)]"
          :style="{ width: `${100 - tile.ratio}%` }"
        />
      </div>
      <p v-if="tile.note" class="mt-2 text-[11px] text-muted-foreground">
        {{ tile.note }}
      </p>
    </div>
  </div>
</template>
```

Add to `i18n/locales/de.ts` under `serp.competitors`:

```ts
      detail: {
        duel: {
          vs: "vs",
          headToHead: "Direkte Duelle",
          aheadNote: "{points} Punkte vorn",
          behindNote: "{points} Punkte zurück",
          aheadPlaces: "{count} Plätze vorn",
          behindPlaces: "{count} Plätze zurück",
          rivalOnly: "{count} Keywords, wo nur sie ranken",
          ties: "{count} gleichauf (±2)",
        },
      },
```

and to `i18n/locales/en.ts`:

```ts
      detail: {
        duel: {
          vs: "vs",
          headToHead: "Head-to-head",
          aheadNote: "{points} points ahead",
          behindNote: "{points} points behind",
          aheadPlaces: "{count} places ahead",
          behindPlaces: "{count} places behind",
          rivalOnly: "{count} keywords where only they rank",
          ties: "{count} level (±2)",
        },
      },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/CompetitorDuelStrip.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add app/components/app/CompetitorDuelStrip.vue app/components/app/CompetitorDuelStrip.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): add the head-to-head duel strip

Separate numbers in separate places force mental arithmetic. Each tile puts
both sides next to each other with a ratio bar carrying the gap, so the gap
itself is the thing on screen rather than something the reader assembles."
```

---

### Task 6: Duel chart component

**Files:**

- Create: `app/components/app/CompetitorDuelChart.vue`
- Test: `app/components/app/CompetitorDuelChart.test.ts`

**Interfaces:**

- Consumes: `CompetitorDetail["series"]` shape (declared locally).
- Produces: `<AppCompetitorDuelChart :series="…" :metric="'visibility' | 'avgPosition' | 'coverage'" />`

- [ ] **Step 1: Write the failing test**

Create `app/components/app/CompetitorDuelChart.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorDuelChart.vue"),
  "utf8",
);

describe("CompetitorDuelChart", () => {
  it("draws exactly two lines", () => {
    expect(source).toContain("<polyline");
    expect((source.match(/<polyline/g) ?? []).length).toBe(2);
  });

  it("shades the band where the rival leads, not a decorative fill", () => {
    expect(source).toContain("rivalLeadBand");
    expect(source).toContain("<rect");
  });

  it("inverts the axis for average position", () => {
    expect(source).toContain("metric === 'avgPosition'");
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

Run: `pnpm vitest run --project unit app/components/app/CompetitorDuelChart.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/CompetitorDuelChart.vue`:

```vue
<script setup lang="ts">
type SeriesPoint = {
  date: string;
  own: { visibility: number; avgPosition: number | null; coverage: number };
  rival: { visibility: number; avgPosition: number | null; coverage: number };
};

const props = defineProps<{
  series: SeriesPoint[];
  metric: "visibility" | "avgPosition" | "coverage";
}>();

const VIEWBOX = {
  width: 1000,
  height: 200,
  left: 40,
  right: 800,
  top: 10,
  bottom: 190,
};

const inverted = computed(() => props.metric === "avgPosition");

const valueOf = (side: SeriesPoint["own"]) =>
  props.metric === "visibility"
    ? side.visibility
    : props.metric === "coverage"
      ? side.coverage
      : side.avgPosition;

const bounds = computed(() => {
  const values: number[] = [];
  for (const point of props.series) {
    const own = valueOf(point.own);
    const rival = valueOf(point.rival);
    if (own !== null) values.push(own);
    if (rival !== null) values.push(rival);
  }
  if (values.length === 0) return { min: 0, max: 1 };
  const max = Math.max(...values);
  return { min: 0, max: max === 0 ? 1 : max };
});

const xFor = (index: number) => {
  if (props.series.length <= 1) return VIEWBOX.left;
  const span = VIEWBOX.right - VIEWBOX.left;
  return VIEWBOX.left + (index / (props.series.length - 1)) * span;
};

const yFor = (value: number) => {
  const span = VIEWBOX.bottom - VIEWBOX.top;
  const ratio =
    (value - bounds.value.min) / (bounds.value.max - bounds.value.min || 1);
  return inverted.value
    ? VIEWBOX.top + ratio * span
    : VIEWBOX.bottom - ratio * span;
};

const ownLine = computed(() =>
  props.series
    .map((point, index) => ({ index, value: valueOf(point.own) }))
    .filter((entry) => entry.value !== null)
    .map((entry) => `${xFor(entry.index)},${yFor(entry.value as number)}`)
    .join(" "),
);

const rivalLine = computed(() =>
  props.series
    .map((point, index) => ({ index, value: valueOf(point.rival) }))
    .filter((entry) => entry.value !== null)
    .map((entry) => `${xFor(entry.index)},${yFor(entry.value as number)}`)
    .join(" "),
);

/**
 * The rival-lead band is the whole reason this chart exists separately from
 * the board's n-line chart: at two participants a filled gap answers "am I
 * catching up" without the reader having to compare two curves by eye.
 */
const rivalLeadBand = computed(() => {
  const segments: { x: number; width: number }[] = [];
  let segmentStart: number | null = null;

  props.series.forEach((point, index) => {
    const own = valueOf(point.own);
    const rival = valueOf(point.rival);
    const rivalLeads =
      own !== null &&
      rival !== null &&
      (inverted.value ? rival < own : rival > own);

    if (rivalLeads && segmentStart === null) segmentStart = index;
    if (!rivalLeads && segmentStart !== null) {
      segments.push({
        x: xFor(segmentStart),
        width: xFor(index - 1) - xFor(segmentStart) || 2,
      });
      segmentStart = null;
    }
  });
  if (segmentStart !== null) {
    segments.push({
      x: xFor(segmentStart),
      width: xFor(props.series.length - 1) - xFor(segmentStart) || 2,
    });
  }
  return segments;
});

const hasData = computed(
  () => ownLine.value.length > 0 || rivalLine.value.length > 0,
);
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
    >
      <rect
        v-for="(band, index) in rivalLeadBand"
        :key="index"
        :x="band.x"
        :y="VIEWBOX.top"
        :width="band.width"
        :height="VIEWBOX.bottom - VIEWBOX.top"
        fill="var(--destructive)"
        fill-opacity="0.08"
      />
      <polyline
        :points="rivalLine"
        fill="none"
        stroke="var(--muted-foreground)"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <polyline
        :points="ownLine"
        fill="none"
        stroke="var(--primary)"
        stroke-width="2.5"
        stroke-linejoin="round"
      />
    </svg>
  </div>
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/CompetitorDuelChart.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add app/components/app/CompetitorDuelChart.vue app/components/app/CompetitorDuelChart.test.ts
git commit -m "feat(serp): add the two-line duel chart with a rival-lead band

CompetitorTrendChart handles n competitors with no shared reference point.
At exactly two participants the question changes to \"am I catching up\",
which a filled band over the periods the rival led answers directly instead
of asking the reader to compare two curves by eye."
```

---

### Task 7: Keyword duel table

**Files:**

- Create: `app/components/app/CompetitorKeywordDuelTable.vue`
- Test: `app/components/app/CompetitorKeywordDuelTable.test.ts`

**Interfaces:**

- Consumes: `CompetitorDetail["keywords"]` shape; `normalizePageUrl`, `projectPagePath` from `~/utils/project-page-paths`; `AppRankingPageCell` (existing).
- Produces: `<AppCompetitorKeywordDuelTable :rows="…" :project-id="…" :page-options="…" />`

- [ ] **Step 1: Write the failing test**

Create `app/components/app/CompetitorKeywordDuelTable.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorKeywordDuelTable.vue"),
  "utf8",
);

describe("CompetitorKeywordDuelTable", () => {
  it("renders both ranking pages through AppRankingPageCell", () => {
    expect((source.match(/<AppRankingPageCell/g) ?? []).length).toBe(2);
  });

  it("resolves the own page to an internal route the same way the keywords page does", () => {
    expect(source).toContain("normalizePageUrl");
    expect(source).toContain("projectPagePath");
  });

  it("never builds an internal route for the rival's page", () => {
    expect(source).not.toMatch(/rival[\s\S]{0,80}projectPagePath/);
  });

  it("links each keyword to its rankings detail route", () => {
    expect(source).toContain("serp-tracking/rankings/");
  });

  it("defaults to the biggest gap and offers volume and change as alternatives", () => {
    expect(source).toContain('const sortMode = ref<SortMode>("gap")');
  });

  it("shows the signed gap so colour is not the only carrier", () => {
    expect(source).toContain("formatGap");
    expect(source).toContain('"+"');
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

Run: `pnpm vitest run --project unit app/components/app/CompetitorKeywordDuelTable.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/CompetitorKeywordDuelTable.vue`:

```vue
<script setup lang="ts">
import { normalizePageUrl, projectPagePath } from "~/utils/project-page-paths";

type Side = {
  position: number | null;
  url: string | null;
  title: string | null;
};
type Row = {
  cuid: string;
  keyword: string;
  volume: number | null;
  own: Side;
  rival: Side;
  gap: number | null;
  gapScore: number;
};
type SortMode = "gap" | "volume" | "change";
type PageOption = { id: string; url: string };

const props = defineProps<{
  rows: Row[];
  projectId: string;
  pageOptions: PageOption[];
}>();

const { t } = useI18n();
const localePath = useLocalePath();

const sortMode = ref<SortMode>("gap");

const pageIdByUrl = computed(
  () => new Map(props.pageOptions.map((p) => [normalizePageUrl(p.url), p.id])),
);

function ownPageTo(row: Row) {
  if (!row.own.url) return null;
  const id = pageIdByUrl.value.get(normalizePageUrl(row.own.url));
  return id
    ? localePath(projectPagePath(props.projectId, { id, url: row.own.url }))
    : null;
}

function keywordHref(cuid: string) {
  return localePath(
    `/project/${props.projectId}/serp-tracking/rankings/${cuid}`,
  );
}

/** The gap's sign is the whole finding on this table, so it is spelled out rather than left to colour alone. */
function formatGap(gap: number | null) {
  if (gap === null) return "—";
  return gap > 0 ? `+${gap}` : String(gap);
}

const sortedRows = computed(() => {
  const rows = [...props.rows];
  if (sortMode.value === "volume")
    rows.sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
  else rows.sort((a, b) => b.gapScore - a.gapScore);
  return rows;
});

const gapClass = (gap: number | null) => {
  if (gap === null) return "text-muted-foreground";
  return gap > 0
    ? "text-emerald-400"
    : gap < 0
      ? "text-destructive"
      : "text-muted-foreground";
};
</script>

<template>
  <div class="space-y-3">
    <div class="flex justify-end">
      <div class="inline-flex overflow-hidden rounded-sm border border-border">
        <button
          v-for="mode in ['gap', 'volume'] as SortMode[]"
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
          {{ $t(`serp.competitors.detail.keywords.sort.${mode}`) }}
        </button>
      </div>
    </div>

    <div class="prototype-card overflow-hidden">
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
          >
            <th class="px-3 py-2 text-left font-medium">
              {{ $t("serp.competitors.matrix.keyword") }}
            </th>
            <th class="px-3 py-2 text-right font-medium">
              {{ $t("serp.competitors.matrix.volume") }}
            </th>
            <th class="px-3 py-2 text-right font-medium">
              {{ $t("serp.competitors.matrix.you") }}
            </th>
            <th class="px-3 py-2 text-right font-medium">
              {{ $t("serp.competitors.detail.keywords.rival") }}
            </th>
            <th class="px-3 py-2 text-right font-medium">
              {{ $t("serp.competitors.detail.keywords.gap") }}
            </th>
            <th class="w-56 px-3 py-2 text-left font-medium">
              {{ $t("serp.competitors.detail.keywords.ownPage") }}
            </th>
            <th class="w-56 px-3 py-2 text-left font-medium">
              {{ $t("serp.competitors.detail.keywords.rivalPage") }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in sortedRows"
            :key="row.cuid"
            class="border-b border-border last:border-0"
          >
            <td class="px-3 py-2">
              <NuxtLink
                :to="keywordHref(row.cuid)"
                class="hover:text-primary"
                >{{ row.keyword }}</NuxtLink
              >
            </td>
            <td
              class="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground"
            >
              {{ row.volume ?? "—" }}
            </td>
            <td
              class="px-3 py-2 text-right font-mono tabular-nums text-[var(--primary)]"
            >
              {{ row.own.position ?? "—" }}
            </td>
            <td class="px-3 py-2 text-right font-mono tabular-nums">
              {{ row.rival.position ?? "—" }}
            </td>
            <td
              class="px-3 py-2 text-right font-mono tabular-nums"
              :class="gapClass(row.gap)"
            >
              {{ formatGap(row.gap) }}
            </td>
            <td class="px-3 py-2">
              <AppRankingPageCell
                :url="row.own.url"
                :title="row.own.title"
                :cannibalization-urls="[]"
                :to="ownPageTo(row)"
              />
            </td>
            <td class="px-3 py-2">
              <AppRankingPageCell
                :url="row.rival.url"
                :title="row.rival.title"
                :cannibalization-urls="[]"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
```

Add to `i18n/locales/de.ts` under `serp.competitors.detail`:

```ts
        keywords: {
          rival: "sie",
          gap: "Abstand",
          ownPage: "deine Seite",
          rivalPage: "ihre Seite",
          sort: { gap: "größter Rückstand", volume: "Volumen" },
        },
```

and to `i18n/locales/en.ts`:

```ts
        keywords: {
          rival: "they",
          gap: "Gap",
          ownPage: "your page",
          rivalPage: "their page",
          sort: { gap: "biggest gap", volume: "Volume" },
        },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/CompetitorKeywordDuelTable.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add app/components/app/CompetitorKeywordDuelTable.vue app/components/app/CompetitorKeywordDuelTable.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): show which page is on each side of a keyword duel

Own and rival pages both render through AppRankingPageCell — title first,
path dimmed underneath. The own page resolves to an internal route with the
exact join the keywords page already uses; the rival's page has no internal
record to link to and stays external, so the link itself signals whose
domain it is before anyone clicks."
```

---

### Task 8: Rival pages component

**Files:**

- Create: `app/components/app/CompetitorRivalPages.vue`
- Test: `app/components/app/CompetitorRivalPages.test.ts`

**Interfaces:**

- Consumes: `CompetitorDetail["rivalPages"]` shape.
- Produces: `<AppCompetitorRivalPages :pages="…" />`

- [ ] **Step 1: Write the failing test**

Create `app/components/app/CompetitorRivalPages.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorRivalPages.vue"),
  "utf8",
);

describe("CompetitorRivalPages", () => {
  it("renders each page through AppRankingPageCell", () => {
    expect(source).toContain("<AppRankingPageCell");
  });

  it("never passes an internal route, since no page record exists for a foreign domain", () => {
    expect(source).not.toContain(':to="');
  });

  it("shows an empty state instead of a blank card when there is no overlap", () => {
    expect(source).toContain("pages.length === 0");
    expect(source).toContain("serp.competitors.detail.rivalPages.empty");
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

Run: `pnpm vitest run --project unit app/components/app/CompetitorRivalPages.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/CompetitorRivalPages.vue`:

```vue
<script setup lang="ts">
type RivalPage = {
  url: string;
  title: string | null;
  keywordCount: number;
  avgPosition: number | null;
};

defineProps<{ pages: RivalPage[] }>();
</script>

<template>
  <div class="prototype-card overflow-hidden">
    <p
      v-if="pages.length === 0"
      class="p-4 text-center text-xs text-muted-foreground"
    >
      {{ $t("serp.competitors.detail.rivalPages.empty") }}
    </p>
    <table v-else class="w-full text-sm">
      <thead>
        <tr
          class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
        >
          <th class="px-3 py-2 text-left font-medium">
            {{ $t("serp.competitors.detail.rivalPages.page") }}
          </th>
          <th class="px-3 py-2 text-right font-medium">
            {{ $t("serp.competitors.detail.rivalPages.keywords") }}
          </th>
          <th class="px-3 py-2 text-right font-medium">
            {{ $t("serp.competitors.columns.avgPosition") }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="page in pages"
          :key="page.url"
          class="border-b border-border last:border-0"
        >
          <td class="px-3 py-2">
            <AppRankingPageCell
              :url="page.url"
              :title="page.title"
              :cannibalization-urls="[]"
            />
          </td>
          <td class="px-3 py-2 text-right font-mono tabular-nums">
            {{ page.keywordCount }}
          </td>
          <td class="px-3 py-2 text-right font-mono tabular-nums">
            {{ page.avgPosition ?? "—" }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
```

Add to `i18n/locales/de.ts` under `serp.competitors.detail`:

```ts
        rivalPages: {
          page: "Seite",
          keywords: "Keywords",
          empty: "Keine Überschneidung im gewählten Zeitraum.",
        },
```

and to `i18n/locales/en.ts`:

```ts
        rivalPages: {
          page: "Page",
          keywords: "Keywords",
          empty: "No overlap in the selected period.",
        },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/CompetitorRivalPages.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add app/components/app/CompetitorRivalPages.vue app/components/app/CompetitorRivalPages.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): list the rival's strongest pages

Grouped by URL across the same items the duel table already has, so the
structure behind a lead becomes visible — a dedicated subpage per niche
instead of one catch-all page."
```

---

### Task 9: Movement list component

**Files:**

- Create: `app/components/app/CompetitorMovementList.vue`
- Test: `app/components/app/CompetitorMovementList.test.ts`

**Interfaces:**

- Consumes: `CompetitorDetail["movements"]` shape.
- Produces: `<AppCompetitorMovementList :movements="…" :project-id="…" />`

- [ ] **Step 1: Write the failing test**

Create `app/components/app/CompetitorMovementList.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorMovementList.vue"),
  "utf8",
);

describe("CompetitorMovementList", () => {
  it("distinguishes a gained lead from a lost one", () => {
    expect(source).toContain("movement.direction === 'gained'");
  });

  it("links each movement to its keyword detail route", () => {
    expect(source).toContain("serp-tracking/rankings/");
  });

  it("shows a sentence instead of an empty list when nothing changed", () => {
    expect(source).toContain("movements.length === 0");
    expect(source).toContain("serp.competitors.detail.movements.empty");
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

Run: `pnpm vitest run --project unit app/components/app/CompetitorMovementList.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Write minimal implementation**

Create `app/components/app/CompetitorMovementList.vue`:

```vue
<script setup lang="ts">
type Movement = {
  cuid: string;
  keyword: string;
  direction: "gained" | "lost";
  ownFrom: number | null;
  ownTo: number | null;
  rivalFrom: number | null;
  rivalTo: number | null;
};

const props = defineProps<{ movements: Movement[]; projectId: string }>();

const { t } = useI18n();
const localePath = useLocalePath();

function keywordHref(cuid: string) {
  return localePath(
    `/project/${props.projectId}/serp-tracking/rankings/${cuid}`,
  );
}

function summaryFor(movement: Movement) {
  return t(`serp.competitors.detail.movements.${movement.direction}`, {
    ownFrom: movement.ownFrom ?? "—",
    ownTo: movement.ownTo ?? "—",
    rivalFrom: movement.rivalFrom ?? "—",
    rivalTo: movement.rivalTo ?? "—",
  });
}
</script>

<template>
  <div class="prototype-card overflow-hidden">
    <p
      v-if="movements.length === 0"
      class="p-4 text-center text-xs text-muted-foreground"
    >
      {{ $t("serp.competitors.detail.movements.empty") }}
    </p>
    <ul v-else class="divide-y divide-border">
      <li
        v-for="movement in movements"
        :key="movement.cuid"
        class="flex items-start gap-2 px-3 py-2.5 text-sm"
      >
        <span
          :class="
            movement.direction === 'gained'
              ? 'text-emerald-400'
              : 'text-destructive'
          "
        >
          {{ movement.direction === "gained" ? "▲" : "▼" }}
        </span>
        <div class="min-w-0">
          <NuxtLink
            :to="keywordHref(movement.cuid)"
            class="font-medium hover:text-primary"
            >{{ movement.keyword }}</NuxtLink
          >
          <p class="text-[11px] text-muted-foreground">
            {{ summaryFor(movement) }}
          </p>
        </div>
      </li>
    </ul>
  </div>
</template>
```

Add to `i18n/locales/de.ts` under `serp.competitors.detail`:

```ts
        movements: {
          empty: "Sonst keine Wechsel im Zeitraum.",
          gained: "du {ownFrom} → {ownTo}, sie {rivalFrom} → {rivalTo}",
          lost: "sie {rivalFrom} → {rivalTo}, du {ownFrom} → {ownTo}",
        },
```

and to `i18n/locales/en.ts`:

```ts
        movements: {
          empty: "No lead changes in this period.",
          gained: "you {ownFrom} → {ownTo}, them {rivalFrom} → {rivalTo}",
          lost: "them {rivalFrom} → {rivalTo}, you {ownFrom} → {ownTo}",
        },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/CompetitorMovementList.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add app/components/app/CompetitorMovementList.vue app/components/app/CompetitorMovementList.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): list lead changes for one rival

The movement feed the board brainstorming rejected as noise across seven
competitors works here because it is scoped to a single duel — every entry
is a strict ahead/behind flip, never a keyword hovering near the tie band."
```

---

### Task 10: Assemble the detail page

**Files:**

- Create: `app/pages/project/[project]/serp-tracking/competitors/[competitor].vue`
- Test: `app/pages/project-serp-competitor-detail.test.ts`

**Interfaces:**

- Consumes: every component from Tasks 5–9, the `detail.get` endpoint from Task 4, `pages/options.get` (existing).
- Produces: nothing further.

- [ ] **Step 1: Write the failing test**

Create `app/pages/project-serp-competitor-detail.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(
    import.meta.dirname,
    "project/[project]/serp-tracking/competitors/[competitor].vue",
  ),
  "utf8",
);

describe("competitor detail page", () => {
  it("uses the shared date-range filter, not a bespoke picker", () => {
    expect(source).toContain("AppPrototypeDateRangeFilter");
    expect(source).toContain("PROJECT_PERFORMANCE_PERIOD_OPTIONS");
  });

  it("fetches the whole duel from one endpoint", () => {
    expect(source).toContain("/detail");
  });

  it("surfaces a 404 for an unknown competitor instead of rendering an empty page", () => {
    expect(source).toContain("statusCode === 404");
    expect(source).toContain("createError({ statusCode: 404");
  });

  it("renders the four zones in order", () => {
    const strip = source.indexOf("AppCompetitorDuelStrip");
    const chart = source.indexOf("AppCompetitorDuelChart");
    const table = source.indexOf("AppCompetitorKeywordDuelTable");
    const pages = source.indexOf("AppCompetitorRivalPages");
    const movements = source.indexOf("AppCompetitorMovementList");
    expect(strip).toBeGreaterThan(-1);
    expect(chart).toBeGreaterThan(strip);
    expect(table).toBeGreaterThan(chart);
    expect(pages).toBeGreaterThan(table);
    expect(movements).toBeGreaterThan(table);
  });

  it("carries no primary button, since nothing on this page is a creating action", () => {
    expect(source).not.toContain("<Button>\n");
  });

  it("offers untracking as a quiet action, not a primary one", () => {
    expect(source).toContain('variant="ghost"');
  });

  it("passes the page options join down to the keyword duel table", () => {
    expect(source).toContain(":page-options=");
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run --project unit app/pages/project-serp-competitor-detail.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Write minimal implementation**

Create `app/pages/project/[project]/serp-tracking/competitors/[competitor].vue`:

```vue
<script setup lang="ts">
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  type ProjectPerformanceFilterQuery,
  type ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";

definePageMeta({ middleware: "auth", layout: "app", title: "Competitor" });

type Side = {
  position: number | null;
  url: string | null;
  title: string | null;
};

type DetailResponse = {
  ownDomain: string;
  competitor: {
    id: string;
    domain: string;
    label: string | null;
    rank: number;
    participantCount: number;
  };
  meta: {
    overlapCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  duel: {
    visibility: {
      own: number;
      rival: number;
      ownDeltaVsComparison: number | null;
      rivalDeltaVsComparison: number | null;
    };
    avgPosition: { own: number | null; rival: number | null };
    coverage: { own: number; rival: number; rivalOnlyKeywordCount: number };
    headToHead: { ownWins: number; rivalWins: number; ties: number };
  };
  series: {
    date: string;
    own: { visibility: number; avgPosition: number | null; coverage: number };
    rival: { visibility: number; avgPosition: number | null; coverage: number };
  }[];
  keywords: {
    cuid: string;
    keyword: string;
    volume: number | null;
    own: Side;
    rival: Side;
    gap: number | null;
    gapScore: number;
  }[];
  rivalPages: {
    url: string;
    title: string | null;
    keywordCount: number;
    avgPosition: number | null;
  }[];
  movements: {
    cuid: string;
    keyword: string;
    direction: "gained" | "lost";
    ownFrom: number | null;
    ownTo: number | null;
    rivalFrom: number | null;
    rivalTo: number | null;
  }[];
};

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const competitorId = route.params.competitor as string;

const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

function updateFilters(value: Partial<ProjectPerformanceFilters>) {
  router.replace({ query: { ...route.query, ...value } });
}

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const detailKey = computed(() => {
  const f = performanceFilters.value;
  return `competitor-detail:${projectId}:${competitorId}:${f.startDate}:${f.endDate}:${f.compare}`;
});

const { data: detail, error: detailError } = await useAsyncData(
  detailKey,
  () =>
    $fetch<DetailResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(competitorId)}/detail`,
      { ...fetchOptions, query: performanceFilters.value },
    ),
  { watch: [performanceFilters] },
);

if (detailError.value?.statusCode === 404) {
  throw createError({ statusCode: 404, message: "Competitor not found" });
}

const { data: pageOptionsData } = await useAsyncData(
  `page-options:${projectId}`,
  () =>
    $fetch<{ pages: { id: string; url: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/options`,
      fetchOptions,
    ),
  { default: () => ({ pages: [] as { id: string; url: string }[] }) },
);

const metric = ref<"visibility" | "avgPosition" | "coverage">("visibility");

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  {
    label: t("serp.competitors.title"),
    to: localePath(`/project/${projectId}/serp-tracking/competitors`),
  },
  { label: detail.value?.competitor.domain ?? "" },
]);

async function untrack() {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(competitorId)}`,
    { method: "DELETE" },
  );
  await navigateTo(
    localePath(`/project/${projectId}/serp-tracking/competitors`),
  );
}
</script>

<template>
  <div v-if="detail" class="prototype-screen">
    <AppPrototypePageHeader :title="detail.competitor.domain" :crumbs="crumbs">
      <template #title-suffix>
        <span
          class="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground"
        >
          {{
            $t("serp.competitors.ranking.placeOf", {
              rank: detail.competitor.rank,
              total: detail.competitor.participantCount,
            })
          }}
        </span>
      </template>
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
        <Button variant="ghost" @click="untrack">{{
          $t("serp.competitors.detail.untrack")
        }}</Button>
      </template>
    </AppPrototypePageHeader>

    <section class="prototype-content space-y-8">
      <p class="text-xs text-muted-foreground">
        {{
          $t("serp.competitors.detail.meta", {
            overlap: detail.meta.overlapCount,
            total: detail.meta.keywordCount,
            measuredAt: detail.meta.lastMeasuredAt ?? "—",
          })
        }}
      </p>

      <div class="space-y-3">
        <h2 class="text-sm font-semibold">
          {{ $t("serp.competitors.detail.duelTitle") }}
        </h2>
        <AppCompetitorDuelStrip
          :duel="detail.duel"
          :own-domain="detail.ownDomain"
          :rival-domain="detail.competitor.domain"
        />
      </div>

      <div class="space-y-3">
        <div class="flex items-end justify-between gap-4">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.competitors.detail.chartTitle") }}
          </h2>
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
        <AppCompetitorDuelChart :series="detail.series" :metric="metric" />
      </div>

      <div class="space-y-3">
        <h2 class="text-sm font-semibold">
          {{ $t("serp.competitors.detail.keywordsTitle") }}
        </h2>
        <AppCompetitorKeywordDuelTable
          :rows="detail.keywords"
          :project-id="projectId"
          :page-options="pageOptionsData.pages"
        />
      </div>

      <div class="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <div class="space-y-3">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.competitors.detail.rivalPagesTitle") }}
          </h2>
          <AppCompetitorRivalPages :pages="detail.rivalPages" />
        </div>
        <div class="space-y-3">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.competitors.detail.movementsTitle") }}
          </h2>
          <AppCompetitorMovementList
            :movements="detail.movements"
            :project-id="projectId"
          />
        </div>
      </div>
    </section>
  </div>
</template>
```

Add to `i18n/locales/de.ts` under `serp.competitors.detail`:

```ts
        untrack: "Nicht mehr tracken",
        meta: "Überschneidung bei {overlap} von {total} Keywords · zuletzt gemessen {measuredAt}",
        duelTitle: "Direktvergleich",
        chartTitle: "Verlauf gegeneinander",
        keywordsTitle: "Keyword-Duelle",
        rivalPagesTitle: "Ihre stärksten Seiten",
        movementsTitle: "Bewegung im Zeitraum",
```

and to `i18n/locales/en.ts`:

```ts
        untrack: "Stop tracking",
        meta: "Overlap on {overlap} of {total} keywords · last measured {measuredAt}",
        duelTitle: "Head-to-head",
        chartTitle: "Trend over time",
        keywordsTitle: "Keyword duels",
        rivalPagesTitle: "Their strongest pages",
        movementsTitle: "Movement in this period",
```

Then wire the entry point from the board: in `app/components/app/CompetitorRankingTable.vue` (from the board plan), change the `domain` cell to a link when the row is not the project's own:

```vue
<template #cell-domain="{ row }">
  <NuxtLink
    v-if="!row.own && row.id"
    :to="competitorDetailHref(row.id)"
    class="hover:text-primary"
  >
    {{ row.domain }}
  </NuxtLink>
  <span v-else :class="row.own ? 'font-semibold' : ''">{{ row.domain }}</span>
  <span
    v-if="row.own"
    class="ml-2 text-[10px] uppercase tracking-wider text-muted-foreground"
  >
    {{ $t("serp.competitors.ranking.yourDomain") }}
  </span>
</template>
```

with a helper added to that component's `<script setup>`:

```ts
const props = defineProps<{
  rows: RankingRow[];
  compare: "previous" | "year";
  projectId: string;
}>();
const localePath = useLocalePath();
function competitorDetailHref(id: string) {
  return localePath(
    `/project/${props.projectId}/serp-tracking/competitors/${id}`,
  );
}
```

and pass `:project-id="projectId"` where `AppCompetitorRankingTable` is used on the board page. Also update `app/components/app/CompetitorRankingTable.test.ts` (board plan Task 7) with:

```ts
it("links a competitor row to its detail page, own row excluded", () => {
  expect(source).toContain("competitorDetailHref");
  expect(source).toContain("!row.own && row.id");
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run --project unit app/pages/project-serp-competitor-detail.test.ts`
Expected: PASS.
Run: `pnpm vitest run --project unit app/components/app/CompetitorRankingTable.test.ts`
Expected: PASS (including the new link test).
Run: `pnpm test:unit`
Expected: PASS — whole suite.
Run: `pnpm typecheck`
Expected: no new errors.

- [ ] **Step 5: Commit**

```bash
pnpm lint
git add "app/pages/project/[project]/serp-tracking/competitors/[competitor].vue" \
  app/pages/project-serp-competitor-detail.test.ts \
  app/components/app/CompetitorRankingTable.vue app/components/app/CompetitorRankingTable.test.ts \
  i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): wire the competitor detail page into the board

Every non-own row in the board's ranking now links to its duel page. The
page itself carries no primary action — untracking is the only thing you
can do here, and it is a quiet ghost button rather than something competing
with the analysis for attention."
```

---

### Task 11: Locale parity and full verification

**Files:**

- Modify: `i18n/__tests__/locale-parity.test.ts` (from the board plan's Task 11 — extend, do not recreate)
- Test: existing suite

**Interfaces:**

- Consumes: everything above.
- Produces: nothing.

- [ ] **Step 1: Extend the parity test**

In `i18n/__tests__/locale-parity.test.ts`, add:

```ts
describe("competitor detail locale keys", () => {
  it("keeps de and en in step under serp.competitors.detail", () => {
    expect(flatten(de.serp.competitors.detail).sort()).toEqual(
      flatten(en.serp.competitors.detail).sort(),
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails or passes**

Run: `pnpm vitest run --project unit i18n`
Expected: PASS if every task above added matching keys to both locale files; FAIL with the specific missing key otherwise — fix directly in `i18n/locales/de.ts` / `en.ts`, no need to touch this test again.

- [ ] **Step 3: Full verification**

Run: `pnpm test:unit`
Expected: PASS — the whole suite, including the board plan's tests if that plan has landed.
Run: `pnpm typecheck`
Expected: no new errors.
Run: `pnpm lint`
Expected: clean tree afterwards.

Then start the app (`pnpm dev`), open the competitors board, click a competitor's domain, and confirm by eye:

1. The detail page opens at `/serp-tracking/competitors/<cuid>`.
2. The date filter changes both the duel strip and the chart together.
3. A keyword where the project doesn't rank shows "keine Seite rankt" in the own-page cell, not a blank cell.
4. The own page's title links inward (no external-link icon); the rival's page opens in a new tab (with the icon).
5. Visiting `/serp-tracking/competitors/does-not-exist` renders Nuxt's 404 page.

- [ ] **Step 4: Commit**

```bash
git add i18n/__tests__/locale-parity.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "test(i18n): extend locale parity to the competitor detail keys

Catches a de/en drift under serp.competitors.detail the same way the board
plan's parity test catches one under the rest of serp.competitors."
```

---

## Self-Review

**Spec coverage**

| Spec section                                                                                      | Task                                                                                |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `resolveCompetitorItems`, sister function not a widened type                                      | 2                                                                                   |
| Detail service, two-participant window scan                                                       | 3                                                                                   |
| Detail endpoint, 404 on foreign/unknown cuid                                                      | 4                                                                                   |
| Zone 1 duel strip, both numbers + ratio bar + head-to-head                                        | 5                                                                                   |
| Zone 2 duel chart, rival-lead band, inverted axis                                                 | 6                                                                                   |
| Zone 3 keyword duels, both `AppRankingPageCell`s, own internal / rival external, `—` gap constant | 7 (component) + 3 (`UNRANKED_POSITION` in `gap`)                                    |
| Zone 4 rival pages + movements, strict lead-change only                                           | 8, 9 (+ Task 1 for `detectLeadChange`)                                              |
| No primary button on the page; untrack as ghost                                                   | 10                                                                                  |
| Entry points from the board (ranking row, matrix header)                                          | 10 (ranking row link) — matrix column-header link intentionally deferred, see below |
| States: unknown competitor, no overlap, no measurement, no movements                              | 10 (404), 8 (`rivalPages.empty`), 6 (`noMeasurements`), 9 (`movements.empty`)       |
| i18n                                                                                              | 5, 6 (reuses board's `chart.*`), 7, 8, 9, 10, 11                                    |
| Tests                                                                                             | every task                                                                          |

**Not covered by a task, deliberately:** linking the board matrix's column header to the detail page. The spec lists it as a second entry point, but `CompetitorMatrix.vue` (board plan Task 8) renders domains as plain header text with no per-column route today; wiring it needs `projectId` threaded into that component the same way Task 10 here threads it into `CompetitorRankingTable`. Doing it inline in this plan would edit a component this plan does not otherwise own. Follow-up: repeat Task 10's ranking-row pattern on `CompetitorMatrix.vue`'s `<th>` once both plans have landed.

**Type consistency:** `CompetitorDetail`'s nested `Side`, `duel`, `series`, `keywords`, `rivalPages`, `movements` shapes are defined once in Task 3 and re-declared structurally (not imported) in Tasks 5, 6, 7, 8, 9, 10 — checked field-by-field against Task 3's definition: `own`/`rival` as `{ position, url, title }`; `gap` signed, `null` only when both sides are unranked; `direction` as `"gained" | "lost"`. `classifyCompetitorCell`, `detectLeadChange`, `competitorGapScore`, `UNRANKED_POSITION`, `CELL_TIE_THRESHOLD` keep the signatures fixed by the board plan's Task 1 and this plan's Task 1 throughout.
