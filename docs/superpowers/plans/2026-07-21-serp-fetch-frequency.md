# SERP Keyword Fetch Frequency Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each project pick a fetch tier (low=monthly, medium=weekly, high=daily) per tracked keyword; the shared `serp_keywords` technical unit fetches at the fastest tier requested by any project tracking it, cutting DataForSEO cost on low-priority terms.

**Architecture:** `fetch_frequency` lives on `tracked_keywords` (project's choice) and is mirrored as a derived MAX onto `serp_keywords` (what the cron actually reads). A pure helper module computes ordering/max/staleness so the core logic is unit-testable without a database. The daily cron's "all active units" branch gains a staleness filter; nothing else about the cron changes.

**Tech Stack:** Nuxt 4 / Nitro server routes, Drizzle ORM (Postgres), Vitest, Vue 3 SFCs.

## Global Constraints

- No Postgres enum types — the `low | medium | high` values are a TypeScript union, DB column is `TEXT`. (See [[feedback-no-db-enums]].)
- `db:generate` is broken (snapshot drift) — hand-write the migration `.sql` file and its `_journal.json` entry directly. (See [[project-drizzle-migration-workflow]].)
- Frequency is never user-editable on `serp_keywords` directly — always derived. Any code path that writes `tracked_keywords.fetch_frequency` (or deactivates/creates a row) must call `recomputeSerpKeywordFrequency` afterward.
- Spec: `docs/superpowers/specs/2026-07-21-serp-fetch-frequency-design.md`

---

## Task 1: Shared fetch-frequency helpers

**Files:**
- Create: `shared/utils/serp-fetch-frequency.ts`
- Test: `shared/utils/__tests__/serp-fetch-frequency.test.ts`

**Interfaces:**
- Produces: `SerpFetchFrequency` type (`"low" | "medium" | "high"`), `SERP_FETCH_FREQUENCIES` (readonly array, used for iteration/validation and UI select options), `isSerpFetchFrequency(value: unknown): value is SerpFetchFrequency`, `maxSerpFetchFrequency(frequencies: readonly SerpFetchFrequency[]): SerpFetchFrequency` (defaults to `"medium"` on empty input), `isSerpKeywordDue(params: { fetchFrequency: SerpFetchFrequency; lastEnqueuedAt: Date | null; now: Date }): boolean`.

- [ ] **Step 1: Write the failing test**

```typescript
// shared/utils/__tests__/serp-fetch-frequency.test.ts
import { describe, expect, it } from "vitest";
import {
  isSerpFetchFrequency,
  isSerpKeywordDue,
  maxSerpFetchFrequency,
  SERP_FETCH_FREQUENCIES,
} from "../serp-fetch-frequency";

describe("SERP_FETCH_FREQUENCIES", () => {
  it("lists the three tiers in low-to-high order", () => {
    expect(SERP_FETCH_FREQUENCIES).toEqual(["low", "medium", "high"]);
  });
});

describe("isSerpFetchFrequency", () => {
  it("accepts the three valid tiers", () => {
    expect(isSerpFetchFrequency("low")).toBe(true);
    expect(isSerpFetchFrequency("medium")).toBe(true);
    expect(isSerpFetchFrequency("high")).toBe(true);
  });

  it("rejects anything else", () => {
    expect(isSerpFetchFrequency("weekly")).toBe(false);
    expect(isSerpFetchFrequency(undefined)).toBe(false);
    expect(isSerpFetchFrequency(null)).toBe(false);
    expect(isSerpFetchFrequency(3)).toBe(false);
  });
});

describe("maxSerpFetchFrequency", () => {
  it("returns the fastest tier among multiple projects", () => {
    expect(maxSerpFetchFrequency(["medium", "high"])).toBe("high");
    expect(maxSerpFetchFrequency(["low", "medium"])).toBe("medium");
    expect(maxSerpFetchFrequency(["low"])).toBe("low");
  });

  it("falls back to medium when nothing is active (defensive default)", () => {
    expect(maxSerpFetchFrequency([])).toBe("medium");
  });

  it("re-derives correctly after a project downgrades (inherits the remaining max)", () => {
    // project 1 = medium, project 2 was high then drops to low -> resolved = medium
    expect(maxSerpFetchFrequency(["medium", "low"])).toBe("medium");
  });
});

describe("isSerpKeywordDue", () => {
  const now = new Date("2026-07-21T04:00:00Z");

  it("high is always due", () => {
    expect(
      isSerpKeywordDue({ fetchFrequency: "high", lastEnqueuedAt: now, now }),
    ).toBe(true);
  });

  it("medium/low are due when never enqueued", () => {
    expect(
      isSerpKeywordDue({ fetchFrequency: "medium", lastEnqueuedAt: null, now }),
    ).toBe(true);
    expect(
      isSerpKeywordDue({ fetchFrequency: "low", lastEnqueuedAt: null, now }),
    ).toBe(true);
  });

  it("medium is due at exactly 7 days, not before", () => {
    const sixDaysAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    expect(
      isSerpKeywordDue({ fetchFrequency: "medium", lastEnqueuedAt: sixDaysAgo, now }),
    ).toBe(false);
    expect(
      isSerpKeywordDue({ fetchFrequency: "medium", lastEnqueuedAt: sevenDaysAgo, now }),
    ).toBe(true);
  });

  it("low is due at exactly 30 days, not before", () => {
    const twentyNineDaysAgo = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    expect(
      isSerpKeywordDue({ fetchFrequency: "low", lastEnqueuedAt: twentyNineDaysAgo, now }),
    ).toBe(false);
    expect(
      isSerpKeywordDue({ fetchFrequency: "low", lastEnqueuedAt: thirtyDaysAgo, now }),
    ).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run shared/utils/__tests__/serp-fetch-frequency.test.ts`
Expected: FAIL with "Cannot find module '../serp-fetch-frequency'"

- [ ] **Step 3: Write minimal implementation**

```typescript
// shared/utils/serp-fetch-frequency.ts

/**
 * Fetch cadence for a SERP technical unit. Set per-project on tracked_keywords;
 * the technical unit (serp_keywords) resolves to the fastest tier requested by
 * any project tracking it (see maxSerpFetchFrequency).
 */
export type SerpFetchFrequency = "low" | "medium" | "high";

export const SERP_FETCH_FREQUENCIES: readonly SerpFetchFrequency[] = [
  "low",
  "medium",
  "high",
];

const FREQUENCY_RANK: Record<SerpFetchFrequency, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

// Staleness window in days for a technical unit to be due again. `high` is not
// listed — it's always due, checked separately in isSerpKeywordDue.
const STALENESS_DAYS: Record<Exclude<SerpFetchFrequency, "high">, number> = {
  medium: 7,
  low: 30,
};

export function isSerpFetchFrequency(
  value: unknown,
): value is SerpFetchFrequency {
  return value === "low" || value === "medium" || value === "high";
}

/** Resolve the technical unit's cadence: the fastest tier any project wants. */
export function maxSerpFetchFrequency(
  frequencies: readonly SerpFetchFrequency[],
): SerpFetchFrequency {
  if (frequencies.length === 0) return "medium";
  return frequencies.reduce((max, current) =>
    FREQUENCY_RANK[current] > FREQUENCY_RANK[max] ? current : max,
  );
}

/**
 * Rolling-window staleness check used by the daily cron: is this unit due for
 * a fetch today? high = always; medium/low = due once lastEnqueuedAt crosses
 * the tier's window (or was never enqueued). Self-healing across missed cron
 * runs since it's computed off elapsed time, not a fixed calendar day.
 */
export function isSerpKeywordDue(params: {
  fetchFrequency: SerpFetchFrequency;
  lastEnqueuedAt: Date | null;
  now: Date;
}): boolean {
  const { fetchFrequency, lastEnqueuedAt, now } = params;
  if (fetchFrequency === "high") return true;
  if (!lastEnqueuedAt) return true;

  const elapsedDays =
    (now.getTime() - lastEnqueuedAt.getTime()) / (24 * 60 * 60 * 1000);
  return elapsedDays >= STALENESS_DAYS[fetchFrequency];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run shared/utils/__tests__/serp-fetch-frequency.test.ts`
Expected: PASS (10 tests)

- [ ] **Step 5: Commit**

```bash
git add shared/utils/serp-fetch-frequency.ts shared/utils/__tests__/serp-fetch-frequency.test.ts
git commit -m "feat(serp): add fetch-frequency ordering, max-resolve and staleness helpers"
```

---

## Task 2: Schema columns + migration

**Files:**
- Modify: `server/db/schema.postgres.ts:1181-1245` (the `serpKeywords` and `trackedKeywords` table defs)
- Create: `server/db/migrations/postgres/0029_serp_fetch_frequency.sql`
- Modify: `server/db/migrations/postgres/meta/_journal.json`

**Interfaces:**
- Produces: `serpKeywords.fetchFrequency` and `trackedKeywords.fetchFrequency` Drizzle columns (`text`, not null, default `'medium'`).

- [ ] **Step 1: Add the columns to the schema**

In `server/db/schema.postgres.ts`, inside the `serpKeywords` table definition (around line 1189, right after the `device` column):

```typescript
    device: text("device").notNull().default("desktop"),
    // Resolved cadence: MAX(fetch_frequency) across active tracked_keywords
    // referencing this unit. Not directly user-editable — recomputed by
    // recomputeSerpKeywordFrequency() whenever a tracked_keywords row changes.
    fetchFrequency: text("fetch_frequency").notNull().default("medium"),
```

Inside the `trackedKeywords` table definition (around line 1232, right after the `active` column):

```typescript
    active: boolean("active").notNull().default(true),
    // Project's own cadence choice for this keyword: low|medium|high. See
    // shared/utils/serp-fetch-frequency.ts for the type and ordering.
    fetchFrequency: text("fetch_frequency").notNull().default("medium"),
```

- [ ] **Step 2: Hand-write the migration SQL**

Create `server/db/migrations/postgres/0029_serp_fetch_frequency.sql`:

```sql
ALTER TABLE "tracked_keywords" ADD COLUMN IF NOT EXISTS "fetch_frequency" text NOT NULL DEFAULT 'medium';
ALTER TABLE "serp_keywords" ADD COLUMN IF NOT EXISTS "fetch_frequency" text NOT NULL DEFAULT 'medium';
```

- [ ] **Step 3: Add the journal entry**

Read `server/db/migrations/postgres/meta/_journal.json` and add a new entry after the `0028_serp_rankings_raw_storage_key` entry (idx 28), following the existing pattern (each `when` timestamp is the previous entry's `when` + 600000):

```json
    {
      "idx": 29,
      "version": "7",
      "when": 1786200000000,
      "tag": "0029_serp_fetch_frequency",
      "breakpoints": true
    }
```

- [ ] **Step 4: Verify the migration applies**

Run: `npm run db:migrate` (or the project's documented migration command — check `package.json` `scripts` for the exact name before running)
Expected: migration `0029_serp_fetch_frequency` applies with no errors; `\d tracked_keywords` and `\d serp_keywords` in psql show the new `fetch_frequency` column.

- [ ] **Step 5: Commit**

```bash
git add server/db/schema.postgres.ts server/db/migrations/postgres/0029_serp_fetch_frequency.sql server/db/migrations/postgres/meta/_journal.json
git commit -m "feat(serp): add fetch_frequency column to tracked_keywords and serp_keywords"
```

---

## Task 3: Recompute logic + wiring into create/update

**Files:**
- Modify: `server/utils/serp-keywords.ts` (add `recomputeSerpKeywordFrequency`, wire into `createTrackedKeywords` and `updateTrackedKeyword`, extend `listTrackedKeywordDtos`/`getTrackedKeywordDetail`)
- Modify: `shared/types/serp-rankings.ts` (extend `TrackedKeywordDto`, `KeywordRankingDetail`, `CreateTrackedKeywordsRequest`)
- Test: `server/utils/__tests__/serp-keywords-frequency.test.ts`

**Interfaces:**
- Consumes: `SerpFetchFrequency`, `isSerpFetchFrequency`, `maxSerpFetchFrequency` from `~~/shared/utils/serp-fetch-frequency` (Task 1).
- Produces: `recomputeSerpKeywordFrequency(serpKeywordId: number): Promise<void>` (exported from `server/utils/serp-keywords.ts`); `createTrackedKeywords(projectId, keywords, opts)` gains `opts.fetchFrequency?: string`; `updateTrackedKeyword(projectId, cuid, patch)` gains `patch.fetchFrequency?: string`; `TrackedKeywordDto.fetchFrequency: SerpFetchFrequency`; `KeywordRankingDetail.fetchFrequency: SerpFetchFrequency`.

This task follows the existing test file's mocked-db pattern (see `server/utils/__tests__/serp-keywords-groups.test.ts` for the `queryBuilderFor`/`setSelectResults` helpers) rather than hitting a live database.

- [ ] **Step 1: Extend the shared types**

In `shared/types/serp-rankings.ts`, add the import and extend the three types:

```typescript
import type { SerpFetchFrequency } from "../utils/serp-fetch-frequency";
```

Add `fetchFrequency: SerpFetchFrequency;` to `TrackedKeywordDto` (after `active: boolean;`, line 38) and to `KeywordRankingDetail` (after `active: boolean;`, line 105).

Add to `CreateTrackedKeywordsRequest` (line 62-67): `fetchFrequency?: SerpFetchFrequency;` after `device?: SerpKeywordDevice;`.

- [ ] **Step 2: Write the failing test for recomputeSerpKeywordFrequency**

```typescript
// server/utils/__tests__/serp-keywords-frequency.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { select: vi.fn(), update: vi.fn() },
}));

vi.mock("#server/db", () => ({
  db: mocks.db,
}));

function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(result));
  return chain;
}

function updateChain() {
  const chain: Record<string, unknown> = {};
  chain.set = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(undefined));
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("recomputeSerpKeywordFrequency", () => {
  it("writes the MAX fetch_frequency across active tracked_keywords for the unit", async () => {
    const { recomputeSerpKeywordFrequency } = await import("../serp-keywords");
    mocks.db.select.mockReturnValueOnce(
      selectChain([{ fetchFrequency: "medium" }, { fetchFrequency: "high" }]),
    );
    const update = updateChain();
    mocks.db.update.mockReturnValueOnce(update);

    await recomputeSerpKeywordFrequency(42);

    expect(update.set).toHaveBeenCalledWith({ fetchFrequency: "high" });
  });

  it("falls back to medium when no active tracked_keywords remain", async () => {
    const { recomputeSerpKeywordFrequency } = await import("../serp-keywords");
    mocks.db.select.mockReturnValueOnce(selectChain([]));
    const update = updateChain();
    mocks.db.update.mockReturnValueOnce(update);

    await recomputeSerpKeywordFrequency(42);

    expect(update.set).toHaveBeenCalledWith({ fetchFrequency: "medium" });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run server/utils/__tests__/serp-keywords-frequency.test.ts`
Expected: FAIL — `recomputeSerpKeywordFrequency` is not exported from `../serp-keywords`.

- [ ] **Step 4: Implement recomputeSerpKeywordFrequency and wire it in**

In `server/utils/serp-keywords.ts`, add the import (extend the existing shared/utils import block):

```typescript
import {
  isSerpFetchFrequency,
  maxSerpFetchFrequency,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
```

Add the function (place it after `findOrCreateSerpKeyword`, before `CreateTrackedKeywordsResult`, around line 122):

```typescript
/**
 * Re-derive a technical unit's resolved cadence: MAX(fetch_frequency) across
 * every active tracked_keywords row referencing it. Call after any write that
 * can change the max — a tracked_keywords insert, its fetchFrequency changing,
 * or it being (de)activated.
 */
export async function recomputeSerpKeywordFrequency(
  serpKeywordId: number,
): Promise<void> {
  const rows = await db
    .select({ fetchFrequency: trackedKeywords.fetchFrequency })
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.serpKeywordId, serpKeywordId),
        eq(trackedKeywords.active, true),
      ),
    );

  const frequencies = rows
    .map((r) => r.fetchFrequency)
    .filter(isSerpFetchFrequency);
  const resolved = maxSerpFetchFrequency(frequencies);

  await db
    .update(serpKeywords)
    .set({ fetchFrequency: resolved })
    .where(eq(serpKeywords.id, serpKeywordId));
}
```

Update `createTrackedKeywords` (around line 135-183): accept `fetchFrequency` in `opts`, write it on insert, and recompute after each newly created row:

```typescript
export async function createTrackedKeywords(
  projectId: number,
  keywords: readonly string[],
  opts?: {
    locationCode?: number;
    languageCode?: string;
    device?: string;
    fetchFrequency?: string;
  },
): Promise<CreateTrackedKeywordsResult> {
  const unit = resolveUnitInput(opts);
  const fetchFrequency: SerpFetchFrequency = isSerpFetchFrequency(
    opts?.fetchFrequency,
  )
    ? opts.fetchFrequency
    : "medium";
  let created = 0;
  let skipped = 0;
  const serpKeywordIds: number[] = [];
  const seen = new Set<string>();

  for (const raw of keywords) {
    const normalizedKeyword = normalizeSerpKeyword(raw);
    if (!normalizedKeyword || seen.has(normalizedKeyword)) {
      skipped++;
      continue;
    }
    seen.add(normalizedKeyword);

    const serpKeyword = await findOrCreateSerpKeyword(raw, unit);
    if (!serpKeyword) {
      skipped++;
      continue;
    }

    const [insertedTracked] = await db
      .insert(trackedKeywords)
      .values({
        projectId,
        serpKeywordId: serpKeyword.id,
        keyword: raw.trim(),
        normalizedKeyword,
        source: "manual",
        fetchFrequency,
      })
      .onConflictDoNothing({
        target: [trackedKeywords.projectId, trackedKeywords.serpKeywordId],
      })
      .returning({ id: trackedKeywords.id });

    if (insertedTracked) {
      created++;
      serpKeywordIds.push(serpKeyword.id);
      await recomputeSerpKeywordFrequency(serpKeyword.id);
    } else {
      skipped++;
    }
  }

  return { created, skipped, serpKeywordIds };
}
```

Update `updateTrackedKeyword` (around line 456-527): accept `fetchFrequency`, write it, and recompute at the end whenever `active` or `fetchFrequency` changed. Replace the function signature and body:

```typescript
export async function updateTrackedKeyword(
  projectId: number,
  trackedKeywordCuid: string,
  patch: {
    active?: boolean;
    targetPageId?: string | null;
    groupId?: string | null;
    fetchFrequency?: string;
  },
): Promise<
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not_found"
        | "target_page_not_found"
        | "group_not_found"
        | "invalid_fetch_frequency";
    }
> {
  const [tracked] = await db
    .select({ id: trackedKeywords.id, serpKeywordId: trackedKeywords.serpKeywordId })
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.cuid, trackedKeywordCuid),
      ),
    )
    .limit(1);
  if (!tracked) return { ok: false, reason: "not_found" };

  const update: Partial<{
    active: boolean;
    targetPageId: number | null;
    targetPageUrl: string | null;
    groupId: number | null;
    fetchFrequency: SerpFetchFrequency;
  }> = {};

  if (patch.active !== undefined) {
    update.active = patch.active;
  }

  if (patch.fetchFrequency !== undefined) {
    if (!isSerpFetchFrequency(patch.fetchFrequency)) {
      return { ok: false, reason: "invalid_fetch_frequency" };
    }
    update.fetchFrequency = patch.fetchFrequency;
  }

  if (patch.targetPageId !== undefined) {
    if (patch.targetPageId === null) {
      update.targetPageId = null;
      update.targetPageUrl = null;
    } else {
      const [page] = await db
        .select({ id: pages.id, url: pages.url })
        .from(pages)
        .where(and(eq(pages.cuid, patch.targetPageId), eq(pages.projectId, projectId)))
        .limit(1);
      if (!page) return { ok: false, reason: "target_page_not_found" };
      update.targetPageId = page.id;
      update.targetPageUrl = page.url;
    }
  }

  if (patch.groupId !== undefined) {
    if (patch.groupId === null) {
      update.groupId = null;
    } else {
      const [group] = await db
        .select({ id: trackedKeywordGroups.id })
        .from(trackedKeywordGroups)
        .where(
          and(
            eq(trackedKeywordGroups.cuid, patch.groupId),
            eq(trackedKeywordGroups.projectId, projectId),
          ),
        )
        .limit(1);
      if (!group) return { ok: false, reason: "group_not_found" };
      update.groupId = group.id;
    }
  }

  if (Object.keys(update).length > 0) {
    await db
      .update(trackedKeywords)
      .set(update)
      .where(eq(trackedKeywords.id, tracked.id));
  }

  if (update.active !== undefined || update.fetchFrequency !== undefined) {
    await recomputeSerpKeywordFrequency(tracked.serpKeywordId);
  }

  return { ok: true };
}
```

Extend `listTrackedKeywordDtos`'s return object (in the `tracked.map` block, around line 626-653) — add after `active: row.active,`:

```typescript
      fetchFrequency: isSerpFetchFrequency(row.fetchFrequency)
        ? row.fetchFrequency
        : "medium",
```

Extend `getTrackedKeywordDetail`'s return object (around line 433-453) — add after `active: tracked.active,`:

```typescript
    fetchFrequency: isSerpFetchFrequency(tracked.fetchFrequency)
      ? tracked.fetchFrequency
      : "medium",
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run server/utils/__tests__/serp-keywords-frequency.test.ts`
Expected: PASS (2 tests)

- [ ] **Step 6: Run the existing serp-keywords test suite to check nothing broke**

Run: `npx vitest run server/utils/__tests__/serp-keywords-detail.test.ts server/utils/__tests__/serp-keywords-groups.test.ts server/utils/__tests__/serp-keywords-history.test.ts server/utils/__tests__/serp-keywords-snapshot.test.ts`
Expected: PASS — if any fail because they assert exact DTO shape (missing `fetchFrequency`), update those fixtures to include `fetchFrequency: "medium"`.

- [ ] **Step 7: Type-check**

Run: `npx nuxi typecheck` (or the project's existing typecheck script — check `package.json`)
Expected: no new type errors.

- [ ] **Step 8: Commit**

```bash
git add server/utils/serp-keywords.ts shared/types/serp-rankings.ts server/utils/__tests__/serp-keywords-frequency.test.ts
git commit -m "feat(serp): resolve serp_keywords.fetch_frequency as MAX of active tracked_keywords"
```

---

## Task 4: Cadence filter in the daily-cron enqueue path

**Files:**
- Modify: `server/workers/processors/serp-enqueue.ts`
- Test: `server/workers/processors/__tests__/serp-enqueue-cadence.test.ts`

**Interfaces:**
- Consumes: `isSerpKeywordDue` from `~~/shared/utils/serp-fetch-frequency` (Task 1); `serpKeywords.fetchFrequency`, `serpKeywords.lastEnqueuedAt` columns (Task 2).
- Produces: `processSerpEnqueue` filters the "all active units" (cron) branch to only units where `isSerpKeywordDue` returns true; the explicit-`serpKeywordIds` branch is unchanged.

The existing regression test (`serp-enqueue.test.ts`) just string-greps the source for `eq(serpKeywords.active, true)` — keep that string present (it will be, since staleness filtering is an *additional* JS-side filter after the DB query, not a replacement of the `active` where-clause).

- [ ] **Step 1: Write the failing test**

```typescript
// server/workers/processors/__tests__/serp-enqueue-cadence.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { select: vi.fn(), update: vi.fn() },
  enqueue: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: mocks.db }));
vi.mock("../lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn().mockImplementation(() => ({
    enqueue: mocks.enqueue,
  })),
}));

function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(result));
  return chain;
}

function updateChain() {
  const chain: Record<string, unknown> = {};
  chain.set = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(undefined));
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enqueue.mockResolvedValue(undefined);
});

describe("processSerpEnqueue cadence filter (daily-cron branch)", () => {
  it("skips a medium-frequency unit enqueued 2 days ago, includes a high one", async () => {
    const { processSerpEnqueue } = await import("../serp-enqueue");
    const now = Date.now();
    const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000);

    mocks.db.select.mockReturnValueOnce(
      selectChain([
        {
          id: 1,
          normalizedKeyword: "due today",
          locationCode: 2276,
          languageCode: "de",
          device: "desktop",
          fetchFrequency: "high",
          lastEnqueuedAt: twoDaysAgo,
        },
        {
          id: 2,
          normalizedKeyword: "not due yet",
          locationCode: 2276,
          languageCode: "de",
          device: "desktop",
          fetchFrequency: "medium",
          lastEnqueuedAt: twoDaysAgo,
        },
      ]),
    );
    mocks.db.update.mockReturnValueOnce(updateChain());

    const result = await processSerpEnqueue({ data: {} });

    expect(result.enqueued).toBe(1);
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    const [batch] = mocks.enqueue.mock.calls[0]!;
    expect(batch).toHaveLength(1);
    expect(batch[0].keyword).toBe("due today");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/workers/processors/__tests__/serp-enqueue-cadence.test.ts`
Expected: FAIL — `result.enqueued` is 2 (both rows currently enqueue unconditionally).

- [ ] **Step 3: Implement the cadence filter**

Modify `server/workers/processors/serp-enqueue.ts`:

```typescript
import { createId } from "@paralleldrive/cuid2";
import { eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { serpKeywords } from "#server/db/schema.postgres";
import { isSerpKeywordDue } from "~~/shared/utils/serp-fetch-frequency";
import { DataForSeoSerpProvider } from "../lib/serp/dataforseo";
import type { SerpFetchInput } from "../lib/serp/provider";

type SerpEnqueueJob = {
  data?: {
    serpKeywordIds?: number[];
    triggeredBy?: string;
  };
};

const DEFAULT_DEPTH = Number(process.env.DATAFORSEO_SERP_DEPTH) || 20;
const BATCH_SIZE = 100;

/**
 * Dispatch DataForSEO standard tasks for the technical keyword units. Works on a
 * specific set (first measurement on add — always enqueued regardless of
 * frequency) or all active units due today per their fetch_frequency (daily
 * cron). The fetch unit is serp_keywords — one task per unit, fanned to every
 * project.
 */
export async function processSerpEnqueue(job: SerpEnqueueJob) {
  const ids = job.data?.serpKeywordIds;
  const explicitIds = Array.isArray(ids) && ids.length > 0;

  const allRows = explicitIds
    ? await db
        .select()
        .from(serpKeywords)
        .where(inArray(serpKeywords.id, ids))
    : await db
        .select()
        .from(serpKeywords)
        .where(eq(serpKeywords.active, true));

  const now = new Date();
  const rows = explicitIds
    ? allRows
    : allRows.filter((row) =>
        isSerpKeywordDue({
          fetchFrequency: row.fetchFrequency === "low" || row.fetchFrequency === "high"
            ? row.fetchFrequency
            : "medium",
          lastEnqueuedAt: row.lastEnqueuedAt,
          now,
        }),
      );

  if (rows.length === 0) return { enqueued: 0 };

  const runCuid = createId();
  const provider = new DataForSeoSerpProvider();

  const inputs: SerpFetchInput[] = rows.map((row) => ({
    keyword: row.normalizedKeyword,
    locationCode: row.locationCode,
    languageCode: row.languageCode,
    device: row.device === "mobile" ? "mobile" : "desktop",
    depth: DEFAULT_DEPTH,
    tag: `${runCuid}:${row.id}`,
  }));

  let enqueued = 0;
  for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
    const batch = inputs.slice(i, i + BATCH_SIZE);
    await provider.enqueue(batch);
    enqueued += batch.length;
  }

  await db
    .update(serpKeywords)
    .set({ lastEnqueuedAt: new Date() })
    .where(
      inArray(
        serpKeywords.id,
        rows.map((r) => r.id),
      ),
    );

  return { enqueued };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/workers/processors/__tests__/serp-enqueue-cadence.test.ts`
Expected: PASS

- [ ] **Step 5: Run the existing regression test to confirm the active-filter string is untouched**

Run: `npx vitest run server/workers/processors/__tests__/serp-enqueue.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add server/workers/processors/serp-enqueue.ts server/workers/processors/__tests__/serp-enqueue-cadence.test.ts
git commit -m "feat(serp): filter daily-cron enqueue to units due per fetch_frequency"
```

---

## Task 5: Wire fetchFrequency through the create/update API routes

**Files:**
- Modify: `server/api/projects/[cuid]/tracked-keywords/index.post.ts`
- Modify: `server/api/projects/[cuid]/tracked-keywords/[id].patch.ts`
- Modify: `server/api/projects/__tests__/tracked-keyword-patch.test.ts` (existing — this whole directory tests routes by reading the handler source as text and asserting it contains expected strings, e.g. `expect(source).toContain("updateTrackedKeyword(")`. There is no h3/mocked-db handler invocation in this test suite — follow that same source-string-assertion style, do not introduce a new mocking approach.)

**Interfaces:**
- Consumes: `updateTrackedKeyword` with `fetchFrequency` patch field, `createTrackedKeywords` with `opts.fetchFrequency` (Task 3).
- Produces: `PATCH /api/projects/[cuid]/tracked-keywords/[id]` accepts `fetchFrequency` in the body; `POST /api/projects/[cuid]/tracked-keywords` accepts `fetchFrequency` in `CreateTrackedKeywordsRequest`.

- [ ] **Step 1: Write the failing test**

Add a test case to `server/api/projects/__tests__/tracked-keyword-patch.test.ts` (append inside the existing `describe` block):

```typescript
  it("forwards fetchFrequency from the request body to updateTrackedKeyword", () => {
    expect(source).toContain("fetchFrequency");
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/api/projects/__tests__/tracked-keyword-patch.test.ts`
Expected: FAIL — `source` (the PATCH handler file) doesn't mention `fetchFrequency` yet.

- [ ] **Step 3: Update the PATCH handler**

Modify `server/api/projects/[cuid]/tracked-keywords/[id].patch.ts`:

```typescript
  const body = await readBody<{
    active?: boolean;
    targetPageId?: string | null;
    groupId?: string | null;
    fetchFrequency?: string;
  }>(event);

  const result = await updateTrackedKeyword(project.id, id as string, {
    active: body?.active,
    targetPageId: body?.targetPageId,
    groupId: body?.groupId,
    fetchFrequency: body?.fetchFrequency,
  });

  if (!result.ok) {
    throw createError({ statusCode: 404, statusMessage: result.reason });
  }
```

(`result.reason` can now also be `"invalid_fetch_frequency"` — the existing 404 throw already forwards whatever reason string comes back, so no branching change is needed. If preferred, add a `400` branch for that specific reason, but a 404 with the reason message is consistent with how `target_page_not_found`/`group_not_found` are already handled here.)

- [ ] **Step 4: Update the POST handler**

Modify `server/api/projects/[cuid]/tracked-keywords/index.post.ts`, in the `createTrackedKeywords` call:

```typescript
    const result = await createTrackedKeywords(project.id, keywords, {
      locationCode: body?.locationCode ?? project.defaultSerpLocationCode ?? undefined,
      languageCode: body?.languageCode ?? project.defaultSerpLanguageCode ?? undefined,
      device: body?.device,
      fetchFrequency: body?.fetchFrequency,
    });
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run server/api/projects/__tests__/tracked-keyword-patch.test.ts`
Expected: PASS

- [ ] **Step 6: Run the full existing API test directory to check nothing broke**

Run: `npx vitest run server/api/projects/__tests__`
Expected: PASS (no regressions)

- [ ] **Step 7: Commit**

```bash
git add server/api/projects/[cuid]/tracked-keywords/index.post.ts "server/api/projects/[cuid]/tracked-keywords/[id].patch.ts" server/api/projects/__tests__/tracked-keyword-patch.test.ts
git commit -m "feat(serp): accept fetchFrequency on tracked-keyword create/patch endpoints"
```

---

## Task 6: Bulk-frequency endpoint (group-driven "cluster" action)

**Files:**
- Create: `server/api/projects/[cuid]/tracked-keywords/bulk-frequency.post.ts`
- Modify: `server/api/projects/__tests__/tracked-keyword-groups-crud.test.ts` (existing — same source-string-assertion style as Task 5; this file already groups assertions about the tracked-keywords/groups endpoint family, so add the new endpoint's cases as additional `it()` blocks there rather than starting a new test file)

**Interfaces:**
- Consumes: `resolveOwnedProject` from `#server/utils/keyword-groups`; `recomputeSerpKeywordFrequency`, `isSerpFetchFrequency` (Task 1/3); `trackedKeywords` table.
- Produces: `POST /api/projects/[cuid]/tracked-keywords/bulk-frequency` — body `{ ids: string[], fetchFrequency: SerpFetchFrequency }`, response `{ ok: true, updated: number }`.

- [ ] **Step 1: Write the failing test**

Add a case to `server/api/projects/__tests__/tracked-keyword-groups-crud.test.ts` (inside the existing `describe` block, following the file's `read(...)` + `expect(src).toContain(...)` pattern):

```typescript
  it("POST bulk-frequency scopes to the owned project and recomputes affected units", () => {
    const src = read("../[cuid]/tracked-keywords/bulk-frequency.post.ts");
    expect(src).toContain("resolveOwnedProject");
    expect(src).toContain("isSerpFetchFrequency");
    expect(src).toContain("recomputeSerpKeywordFrequency");
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/api/projects/__tests__/tracked-keyword-groups-crud.test.ts`
Expected: FAIL — `bulk-frequency.post.ts` doesn't exist yet (file read throws).

- [ ] **Step 3: Implement the endpoint**

Create `server/api/projects/[cuid]/tracked-keywords/bulk-frequency.post.ts`:

```typescript
import { and, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { trackedKeywords } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { recomputeSerpKeywordFrequency } from "#server/utils/serp-keywords";
import { isSerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);

  const body = await readBody<{ ids?: string[]; fetchFrequency?: string }>(event);
  const ids = Array.isArray(body?.ids)
    ? body.ids.filter((id): id is string => typeof id === "string")
    : [];
  if (ids.length === 0) {
    throw createError({ statusCode: 400, statusMessage: "No ids provided" });
  }
  if (!isSerpFetchFrequency(body?.fetchFrequency)) {
    throw createError({ statusCode: 400, statusMessage: "Invalid fetchFrequency" });
  }

  const updated = await db
    .update(trackedKeywords)
    .set({ fetchFrequency: body.fetchFrequency })
    .where(
      and(
        eq(trackedKeywords.projectId, project.id),
        inArray(trackedKeywords.cuid, ids),
      ),
    )
    .returning({ serpKeywordId: trackedKeywords.serpKeywordId });

  const distinctUnits = [...new Set(updated.map((r) => r.serpKeywordId))];
  for (const serpKeywordId of distinctUnits) {
    await recomputeSerpKeywordFrequency(serpKeywordId);
  }

  return { ok: true, updated: updated.length };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/api/projects/__tests__/tracked-keyword-groups-crud.test.ts`
Expected: PASS

- [ ] **Step 5: Run the full existing API test directory to check nothing broke**

Run: `npx vitest run server/api/projects/__tests__`
Expected: PASS (no regressions)

- [ ] **Step 6: Commit**

```bash
git add server/api/projects/[cuid]/tracked-keywords/bulk-frequency.post.ts server/api/projects/__tests__/tracked-keyword-groups-crud.test.ts
git commit -m "feat(serp): add bulk fetch-frequency endpoint for keyword groups"
```

---

## Task 7: i18n labels

**Files:**
- Modify: `i18n/locales/en.ts:435-491` (`serp.keywordsPage`, `serp.trackDialog`)
- Modify: `i18n/locales/de.ts:446-498` (same sections)

**Interfaces:**
- Produces: `serp.keywordsPage.columns.frequency`, `serp.keywordsPage.frequencyLabels.{low,medium,high}`, `serp.trackDialog.frequencyLabel`, `serp.groupDetail.setFrequencyLabel` — used by Tasks 8/9.

- [ ] **Step 1: Add EN keys**

In `i18n/locales/en.ts`, inside `serp.keywordsPage.columns` (line 437-448), add:

```typescript
        frequency: "Frequency",
```

Inside `serp.keywordsPage` (as a sibling of `columns`, after `groupRuleMatched: "Rule",` around line 455), add:

```typescript
      frequencyLabels: {
        low: "Monthly",
        medium: "Weekly",
        high: "Daily",
      },
```

Inside `serp.trackDialog` (after `deviceLabel: "Device",` around line 481), add:

```typescript
      frequencyLabel: "Fetch frequency",
```

Add a new top-level `serp.groupDetail` block (as a sibling of `keywordsPage`/`trackDialog`/`device`, e.g. right before `device: {` at line 488):

```typescript
    groupDetail: {
      setFrequencyLabel: "Set fetch frequency for group",
      setFrequencySuccess: "Updated {count} keywords",
    },
```

- [ ] **Step 2: Add the parallel DE keys**

In `i18n/locales/de.ts`, mirror each addition:

Inside `serp.keywordsPage.columns` (line 448-459):

```typescript
        frequency: "Häufigkeit",
```

Inside `serp.keywordsPage` (after `groupRuleMatched: "Regel",` around line 466):

```typescript
      frequencyLabels: {
        low: "Monatlich",
        medium: "Wöchentlich",
        high: "Täglich",
      },
```

Inside `serp.trackDialog` (after `deviceLabel: "Gerät",` around line 492):

```typescript
      frequencyLabel: "Abruf-Häufigkeit",
```

New `serp.groupDetail` block (before `device: {` at line 499):

```typescript
    groupDetail: {
      setFrequencyLabel: "Abruf-Häufigkeit für Gruppe setzen",
      setFrequencySuccess: "{count} Keywords aktualisiert",
    },
```

- [ ] **Step 3: Run the i18n parity test**

Run: `npx vitest run i18n/__tests__/serp-namespace.test.ts`
Expected: PASS (the existing test only checks `trackDialog`/`device`/`rankings` parity, which remain untouched in structure — `groupDetail` and `keywordsPage.frequencyLabels` aren't asserted there, so no test changes needed, but manually double-check key sets match between the two files.)

- [ ] **Step 4: Commit**

```bash
git add i18n/locales/en.ts i18n/locales/de.ts
git commit -m "feat(serp): add i18n labels for fetch-frequency UI"
```

---

## Task 8: Per-keyword frequency select (create dialog + list page)

**Files:**
- Modify: `app/components/app/TrackKeywordDialog.vue`
- Modify: `app/pages/project/[project]/serp-tracking/keywords/index.vue`
- Test: `app/pages/project-serp-keywords-management.test.ts` (existing — extend with a case for the new column; read it first to match its testing style)

**Interfaces:**
- Consumes: `SERP_FETCH_FREQUENCIES`, `SerpFetchFrequency` from `~~/shared/utils/serp-fetch-frequency`; `TrackedKeywordDto.fetchFrequency` (Task 3); `PATCH .../tracked-keywords/[id]` accepting `fetchFrequency` (Task 5); `POST .../tracked-keywords` accepting `fetchFrequency` (Task 5).

- [ ] **Step 1: Read the existing management-page test for its assertions style**

Run: `cat app/pages/project-serp-keywords-management.test.ts`

- [ ] **Step 2: Add a frequency field to TrackKeywordDialog.vue**

Modify `app/components/app/TrackKeywordDialog.vue`:

```typescript
import type {
  CreateTrackedKeywordsResponse,
} from "~~/shared/types/serp-rankings";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import { SERP_FETCH_FREQUENCIES, type SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ tracked: [] }>();

const { t } = useI18n();

const open = ref(false);
const keywordsInput = ref("");
const device = ref<SerpKeywordDevice>("desktop");
const fetchFrequency = ref<SerpFetchFrequency>("medium");
const submitting = ref(false);
const errorMessage = ref<string | null>(null);
const locationCode = ref<number | null>(null);
const languageCode = ref<string | null>(null);
```

In `submit()`, add `fetchFrequency: fetchFrequency.value` to the POST body:

```typescript
      {
        method: "POST",
        body: {
          keywords: parsedKeywords.value,
          device: device.value,
          fetchFrequency: fetchFrequency.value,
          locationCode: locationCode.value ?? undefined,
          languageCode: languageCode.value ?? undefined,
        },
      },
```

In the template, add a frequency `Select` after the device `Select` (after the `</Select>` closing the device select, before `<AppSerpLocationPicker`):

```html
      <Select :model-value="fetchFrequency" @update:model-value="(v) => (fetchFrequency = v as SerpFetchFrequency)">
        <SelectTrigger class="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="tier in SERP_FETCH_FREQUENCIES" :key="tier" :value="tier">
            {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
          </SelectItem>
        </SelectContent>
      </Select>
```

- [ ] **Step 3: Add the frequency column to the keyword list page**

Modify `app/pages/project/[project]/serp-tracking/keywords/index.vue`:

Add the import at the top of `<script setup>`:

```typescript
import { SERP_FETCH_FREQUENCIES, type SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
```

Add a `frequency` entry to `keywordColumns` (after the `device` column, around line 103):

```typescript
  { key: "frequency", label: t("serp.keywordsPage.columns.frequency") },
```

Add `frequency` to `rowFor` (after `device:`, around line 118):

```typescript
    frequency: k.fetchFrequency,
```

Add a `setFrequency` function (alongside `setTargetPage`/`setGroup`, around line 146):

```typescript
async function setFrequency(keywordId: string, fetchFrequency: SerpFetchFrequency) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keywordId)}`,
    { method: "PATCH", body: { fetchFrequency } },
  );
  await refresh();
}
```

Add a `cell-frequency` template slot (alongside `cell-targetPage`/`cell-group`, before `cell-actions`):

```html
          <template #cell-frequency="{ row }">
            <select
              class="h-7 rounded-sm border border-border bg-secondary px-2 text-xs"
              :value="row.frequency"
              @click.stop
              @change="setFrequency(row.id as string, ($event.target as HTMLSelectElement).value as SerpFetchFrequency)"
            >
              <option v-for="tier in SERP_FETCH_FREQUENCIES" :key="tier" :value="tier">
                {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
              </option>
            </select>
          </template>
```

- [ ] **Step 4: Extend the existing management-page test**

This test file reads the page's `.vue` source as text and asserts string presence (no component mounting) — add cases in that same style, appended inside the existing `describe` block:

```typescript
  it("offers a fetch-frequency selector per keyword", () => {
    expect(source).toContain("setFrequency");
    expect(source).toContain("SERP_FETCH_FREQUENCIES");
    expect(source).toContain("fetchFrequency");
  });
```

- [ ] **Step 5: Run the test**

Run: `npx vitest run app/pages/project-serp-keywords-management.test.ts`
Expected: PASS

- [ ] **Step 6: Manual UI check**

Run: `/run` skill (or the project's documented dev-server launch) — open the tracked-keywords page for a project with at least one keyword, confirm the frequency dropdown renders with Monthly/Weekly/Daily options and persists a change after selecting a different tier (page refetches and shows the new value). Also open the "Track keyword" dialog and confirm the same dropdown appears there, defaulted to Weekly.

- [ ] **Step 7: Commit**

```bash
git add app/components/app/TrackKeywordDialog.vue "app/pages/project/[project]/serp-tracking/keywords/index.vue" app/pages/project-serp-keywords-management.test.ts
git commit -m "feat(serp): add fetch-frequency selector to track dialog and keyword list"
```

---

## Task 9: Bulk "set frequency for group" action

**Files:**
- Modify: `app/pages/project/[project]/serp-tracking/keywords/groups/[groupId].vue`
- Test: `app/pages/project-serp-keyword-group-detail.test.ts` (existing — extend)

**Interfaces:**
- Consumes: `POST .../tracked-keywords/bulk-frequency` (Task 6); `SERP_FETCH_FREQUENCIES` from `~~/shared/utils/serp-fetch-frequency`.

This is the "cluster keywords" entry point: a keyword group already clusters keywords (manual pin or rule-matched); this adds one control on the group's detail page to set every member's fetch frequency in one call.

- [ ] **Step 1: Read the existing group-detail test**

Run: `cat app/pages/project-serp-keyword-group-detail.test.ts`

- [ ] **Step 2: Add the bulk control to the group detail page**

Modify `app/pages/project/[project]/serp-tracking/keywords/groups/[groupId].vue`:

```typescript
<script setup lang="ts">
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import { SERP_FETCH_FREQUENCIES, type SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Gruppe" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const groupId = route.params.groupId as string;

const { data, refresh } = await useAsyncData(
  `tracked-keyword-group:${projectId}:${groupId}`,
  () =>
    $fetch<{ id: string; name: string; keywords: TrackedKeywordDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups/${encodeURIComponent(groupId)}`,
    ),
);

const bulkFrequency = ref<SerpFetchFrequency>("medium");
const applyingBulkFrequency = ref(false);

async function applyBulkFrequency() {
  const ids = (data.value?.keywords ?? []).map((k) => k.id);
  if (ids.length === 0) return;
  applyingBulkFrequency.value = true;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/bulk-frequency`,
      { method: "POST", body: { ids, fetchFrequency: bulkFrequency.value } },
    );
    await refresh();
  } finally {
    applyingBulkFrequency.value = false;
  }
}

async function removeFromGroup(keyword: TrackedKeywordDto) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keyword.id)}`,
    { method: "PATCH", body: { groupId: null } },
  );
  await refresh();
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Keyword-Gruppen", to: localePath(`/project/${projectId}/serp-tracking/keywords/groups`) },
  { label: data.value?.name ?? "" },
]);
</script>
```

Add the control to the template, right after the `<AppPrototypePageHeader ... />` line:

```html
      <div class="prototype-card flex items-center gap-3 p-4">
        <select
          v-model="bulkFrequency"
          class="h-8 rounded-sm border border-border bg-secondary px-2 text-sm"
        >
          <option v-for="tier in SERP_FETCH_FREQUENCIES" :key="tier" :value="tier">
            {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
          </option>
        </select>
        <Button :disabled="applyingBulkFrequency" @click="applyBulkFrequency">
          {{ $t("serp.groupDetail.setFrequencyLabel") }}
        </Button>
      </div>
```

- [ ] **Step 3: Extend the existing test**

This test file reads the page's `.vue` source as text and asserts string presence (no component mounting) — add a case in that same style, appended inside the existing `describe` block:

```typescript
  it("offers a bulk fetch-frequency action for the group's keywords", () => {
    expect(source).toContain("/tracked-keywords/bulk-frequency");
    expect(source).toContain("SERP_FETCH_FREQUENCIES");
  });
```

- [ ] **Step 4: Run the test**

Run: `npx vitest run app/pages/project-serp-keyword-group-detail.test.ts`
Expected: PASS

- [ ] **Step 5: Manual UI check**

Open a project's keyword group detail page with at least 2 keywords, pick a tier, click the button, confirm the request succeeds and (via the API, e.g. checking the keyword list page's frequency column) both keywords now show that tier.

- [ ] **Step 6: Commit**

```bash
git add "app/pages/project/[project]/serp-tracking/keywords/groups/[groupId].vue" app/pages/project-serp-keyword-group-detail.test.ts
git commit -m "feat(serp): add bulk fetch-frequency action to keyword group detail page"
```

---

## Task 10: Full verification pass

**Files:** none (verification only)

- [ ] **Step 1: Run the full test suite**

Run: `npx vitest run`
Expected: all tests pass, including every file touched in Tasks 1-9.

- [ ] **Step 2: Type-check the whole project**

Run: `npx nuxi typecheck`
Expected: no errors.

- [ ] **Step 3: Confirm the migration story is consistent**

Run: `cat server/db/migrations/postgres/meta/_journal.json | tail -20` and confirm the `0029_serp_fetch_frequency` entry is present and well-formed (matches the Task 2 Step 3 content exactly).

- [ ] **Step 4: Manual end-to-end smoke test**

Using the dev server: create a new tracked keyword with frequency "low" in project A; track the same keyword text/location/language/device in project B with frequency "high". Confirm (via a DB inspection or an admin/debug view of `serp_keywords`, if one exists — otherwise via `psql`) that the shared `serp_keywords` row's `fetch_frequency` is `"high"`. Then change project B's keyword to "low" and confirm it drops to `"low"` (both projects are now low, matching the MAX of `{low, low}`).

No commit for this task — it's a verification checkpoint only.
