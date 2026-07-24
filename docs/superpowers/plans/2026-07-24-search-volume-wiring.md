# Search Volume Wiring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire the never-invoked DataForSEO search-volume path — daily cron + on-add first fetch (guarded to once per calendar month), volume postback persistence, and Worker-Logs visibility.

**Architecture:** A single BullMQ processor on the existing `serp-volume` queue fetches search volume for active keyword triples `(normalizedKeyword, locationCode, languageCode)` that lack a `keyword_search_volume` row for the current calendar month. It is fed by a daily cron and by a best-effort on-keyword-add hook. The shared DataForSEO postback endpoint gains a volume branch that upserts results. The schedule is surfaced in the admin Worker-Logs registry.

**Tech Stack:** Nuxt/Nitro (h3), BullMQ + ioredis, Drizzle ORM (Postgres), croner, Vitest.

## Global Constraints

- Fetch unit is device-independent: the triple `(normalizedKeyword, locationCode, languageCode)`. Never key volume on `serpKeywordId` or `device`.
- Month-guard applies on **every** enqueue path: a triple with a `keyword_search_volume` row whose `fetched_at >= date_trunc('month', now())` is skipped.
- Follow existing SERP patterns exactly: mirror `server/workers/processors/serp-enqueue.ts`, `server/utils/serp-enqueue.ts`, and `scheduleDailySerpTracking` in `server/workers/lib/cron-scheduler.ts`.
- No DB-level enums; existing TEXT columns only. Do not add columns to `serp_keywords` or `keyword_search_volume`.
- Cron time: `daily-search-volume` = `0 6 * * *` (UTC), after SERP `0 4 * * *` and locations sync `0 5 1 * *`.
- Tests are source-based with injected fakes (no live DB in unit tests). New DB-touching functions take a dependency-injection seam like `triggerWorkerTaskSchedule` does.
- Run a single test file with: `npx vitest run <path>`.

---

### Task 1: Extend volume parsing with location/language + a postback discriminator

`parseVolumePayload` currently returns per-row `keyword` but drops the task-level `location_code`/`language_code`, which the `keyword_search_volume` upsert needs. Add them, extend the `VolumeResult` type, and add an exported `isVolumePostback` discriminator so the shared postback route can branch.

**Files:**
- Modify: `server/workers/lib/serp/provider.ts` (VolumeResult type, ~line 44)
- Modify: `server/workers/lib/serp/dataforseo.ts` (`parseVolumePayload` ~line 146; add `isVolumePostback`)
- Test: `server/workers/lib/serp/__tests__/dataforseo.test.ts`

**Interfaces:**
- Produces:
  - `type VolumeResult = { keyword: string; locationCode: number | null; languageCode: string | null; searchVolume: number | null; cpc: number | null; competitionIndex: number | null; monthlySearches: { year: number; month: number; searchVolume: number }[] }`
  - `parseVolumePayload(payload: unknown): VolumeResult[]` (now attaches loc/lang from `task.data`)
  - `isVolumePostback(payload: unknown): boolean`

- [ ] **Step 1: Write the failing tests**

Add to `server/workers/lib/serp/__tests__/dataforseo.test.ts`:

```ts
import {
  parseVolumePayload,
  isVolumePostback,
  parseSerpPayload,
} from "../dataforseo";

describe("parseVolumePayload location/language", () => {
  it("attaches task-level location and language to each row", () => {
    const rows = parseVolumePayload({
      tasks: [
        {
          id: "v1",
          data: { location_code: 2276, language_code: "de" },
          result: [
            {
              keyword: "seo tool",
              search_volume: 12100,
              cpc: 3.5,
              competition_index: 42,
              monthly_searches: [{ year: 2026, month: 6, search_volume: 12000 }],
            },
          ],
        },
      ],
    });
    expect(rows[0]).toMatchObject({
      keyword: "seo tool",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 12100,
    });
  });
});

describe("isVolumePostback", () => {
  it("returns true for a keywords-data volume payload", () => {
    expect(
      isVolumePostback({
        tasks: [
          {
            id: "v1",
            result: [{ keyword: "x", search_volume: 10, monthly_searches: [] }],
          },
        ],
      }),
    ).toBe(true);
  });

  it("returns false for a SERP payload", () => {
    expect(
      isVolumePostback({
        tasks: [{ id: "s1", tag: "run:1", result: [{ items: [] }] }],
      }),
    ).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run server/workers/lib/serp/__tests__/dataforseo.test.ts`
Expected: FAIL — `isVolumePostback` is not exported; `locationCode`/`languageCode` undefined on rows.

- [ ] **Step 3: Extend the VolumeResult type**

In `server/workers/lib/serp/provider.ts`, change the `VolumeResult` type (~line 44) to:

```ts
export type VolumeResult = {
  keyword: string;
  locationCode: number | null;
  languageCode: string | null;
  searchVolume: number | null;
  cpc: number | null;
  competitionIndex: number | null;
  monthlySearches: { year: number; month: number; searchVolume: number }[];
};
```

- [ ] **Step 4: Attach loc/lang in parseVolumePayload and add the discriminator**

In `server/workers/lib/serp/dataforseo.ts`, inside `parseVolumePayload`, read the task-level data once and attach to each pushed row. Replace the `for (const row of resultRows(task))` body's `results.push({...})` to include loc/lang:

```ts
export function parseVolumePayload(payload: unknown): VolumeResult[] {
  const task = firstTask(payload);
  const data = isRecord(task?.data) ? (task!.data as Record<string, unknown>) : null;
  const locationCode = asNumberOrNull(data?.location_code);
  const languageCode = data?.language_code ? asString(data.language_code) : null;
  const results: VolumeResult[] = [];

  for (const row of resultRows(task)) {
    if (!isRecord(row)) continue;
    const keyword = asString(row.keyword);
    if (!keyword) continue;

    const monthly: VolumeResult["monthlySearches"] = [];
    if (Array.isArray(row.monthly_searches)) {
      for (const m of row.monthly_searches) {
        if (!isRecord(m)) continue;
        const year = asNumberOrNull(m.year);
        const month = asNumberOrNull(m.month);
        const searchVolume = asNumberOrNull(m.search_volume);
        if (year !== null && month !== null) {
          monthly.push({ year, month, searchVolume: searchVolume ?? 0 });
        }
      }
    }

    results.push({
      keyword,
      locationCode,
      languageCode,
      searchVolume: asNumberOrNull(row.search_volume),
      cpc: asNumberOrNull(row.cpc),
      competitionIndex: asNumberOrNull(row.competition_index),
      monthlySearches: monthly,
    });
  }

  return results;
}

/**
 * Distinguish a Keywords-Data (search volume) postback from a SERP postback.
 * Volume result rows carry `search_volume`/`monthly_searches` and no `items`
 * array; SERP rows carry `items`.
 */
export function isVolumePostback(payload: unknown): boolean {
  const task = firstTask(payload);
  for (const row of resultRows(task)) {
    if (!isRecord(row)) continue;
    if (Array.isArray(row.items)) return false;
    if ("search_volume" in row || Array.isArray(row.monthly_searches)) {
      return true;
    }
  }
  return false;
}
```

(The existing tail of `parseVolumePayload` returning `results` is replaced by the version above — do not leave the old push.)

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run server/workers/lib/serp/__tests__/dataforseo.test.ts`
Expected: PASS (existing volume test still passes; new tests pass).

- [ ] **Step 6: Commit**

```bash
git add server/workers/lib/serp/provider.ts server/workers/lib/serp/dataforseo.ts server/workers/lib/serp/__tests__/dataforseo.test.ts
git commit -m "feat(serp): volume parse carries location/language + postback discriminator"
```

---

### Task 2: Pending-volume-units query helper

A helper that returns the distinct active triples lacking current-month volume. This is the month-guard's single source of truth, used by the processor.

**Files:**
- Create: `server/utils/serp-volume-pending.ts`
- Test: none directly (pure Drizzle query; exercised via the processor in Task 3 with an injected fake). Verified manually in Task 6's smoke check.

**Interfaces:**
- Produces:
  - `type VolumeUnit = { normalizedKeyword: string; locationCode: number; languageCode: string }`
  - `selectPendingVolumeUnits(serpKeywordIds?: number[]): Promise<VolumeUnit[]>`

- [ ] **Step 1: Write the helper**

Create `server/utils/serp-volume-pending.ts`:

```ts
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { db } from "#server/db";
import { keywordSearchVolume, serpKeywords } from "#server/db/schema.postgres";

export type VolumeUnit = {
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
};

/**
 * Distinct active keyword triples that have no keyword_search_volume row for the
 * current calendar month. Optionally restricted to a set of serp_keyword ids
 * (the on-add first-fetch path). Device-independent: rows differing only by
 * device collapse via selectDistinct on the triple.
 */
export async function selectPendingVolumeUnits(
  serpKeywordIds?: number[],
): Promise<VolumeUnit[]> {
  const monthStart = sql`date_trunc('month', now())`;

  return db
    .selectDistinct({
      normalizedKeyword: serpKeywords.normalizedKeyword,
      locationCode: serpKeywords.locationCode,
      languageCode: serpKeywords.languageCode,
    })
    .from(serpKeywords)
    .leftJoin(
      keywordSearchVolume,
      and(
        eq(
          keywordSearchVolume.normalizedKeyword,
          serpKeywords.normalizedKeyword,
        ),
        eq(keywordSearchVolume.locationCode, serpKeywords.locationCode),
        eq(keywordSearchVolume.languageCode, serpKeywords.languageCode),
        sql`${keywordSearchVolume.fetchedAt} >= ${monthStart}`,
      ),
    )
    .where(
      and(
        eq(serpKeywords.active, true),
        isNull(keywordSearchVolume.normalizedKeyword),
        serpKeywordIds && serpKeywordIds.length > 0
          ? inArray(serpKeywords.id, serpKeywordIds)
          : undefined,
      ),
    );
}
```

- [ ] **Step 2: Typecheck the file compiles**

Run: `npx vue-tsc --noEmit -p tsconfig.json 2>&1 | grep serp-volume-pending || echo "no errors"`
Expected: `no errors`

- [ ] **Step 3: Commit**

```bash
git add server/utils/serp-volume-pending.ts
git commit -m "feat(serp): pending-volume-units query with month guard"
```

---

### Task 3: Volume enqueue processor

The single processor both the cron and the add-hook feed. Dependency-injected so unit tests need no DB or network.

**Files:**
- Create: `server/workers/processors/serp-volume-enqueue.ts`
- Test: `server/workers/processors/__tests__/serp-volume-enqueue.test.ts`

**Interfaces:**
- Consumes: `selectPendingVolumeUnits` (Task 2), `VolumeUnit` (Task 2), `VolumeFetchInput` (`server/workers/lib/serp/provider.ts`: `{ keyword: string; locationCode: number; languageCode: string }`), `DataForSeoSerpProvider.enqueueVolume` (`server/workers/lib/serp/dataforseo.ts`).
- Produces:
  - `processSerpVolumeEnqueue(job: SerpVolumeEnqueueJob, deps?: SerpVolumeEnqueueDeps): Promise<{ enqueued: number }>`
  - `type SerpVolumeEnqueueJob = { data?: { serpKeywordIds?: number[]; triggeredBy?: string } }`

- [ ] **Step 1: Write the failing tests**

Create `server/workers/processors/__tests__/serp-volume-enqueue.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

import { processSerpVolumeEnqueue } from "../serp-volume-enqueue";

const unit = (k: string, loc = 2276, lang = "de") => ({
  normalizedKeyword: k,
  locationCode: loc,
  languageCode: lang,
});

describe("processSerpVolumeEnqueue", () => {
  it("enqueues pending units as volume fetch inputs", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const selectPending = vi.fn(async () => [unit("seo tool"), unit("seo")]);

    const result = await processSerpVolumeEnqueue(
      { data: { triggeredBy: "daily-cron" } },
      { selectPendingVolumeUnits: selectPending, provider: { enqueueVolume } },
    );

    expect(selectPending).toHaveBeenCalledWith(undefined);
    expect(result).toEqual({ enqueued: 2 });
    expect(enqueueVolume).toHaveBeenCalledWith([
      { keyword: "seo tool", locationCode: 2276, languageCode: "de" },
      { keyword: "seo", locationCode: 2276, languageCode: "de" },
    ]);
  });

  it("passes explicit serpKeywordIds to the pending selector", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const selectPending = vi.fn(async () => [unit("seo tool")]);

    await processSerpVolumeEnqueue(
      { data: { serpKeywordIds: [7, 8] } },
      { selectPendingVolumeUnits: selectPending, provider: { enqueueVolume } },
    );

    expect(selectPending).toHaveBeenCalledWith([7, 8]);
  });

  it("does not call the provider when nothing is pending", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const selectPending = vi.fn(async () => []);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      { selectPendingVolumeUnits: selectPending, provider: { enqueueVolume } },
    );

    expect(result).toEqual({ enqueued: 0 });
    expect(enqueueVolume).not.toHaveBeenCalled();
  });

  it("batches inputs in chunks of at most 1000", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const many = Array.from({ length: 1500 }, (_, i) => unit(`kw-${i}`));
    const selectPending = vi.fn(async () => many);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      { selectPendingVolumeUnits: selectPending, provider: { enqueueVolume } },
    );

    expect(result).toEqual({ enqueued: 1500 });
    expect(enqueueVolume).toHaveBeenCalledTimes(2);
    expect(enqueueVolume.mock.calls[0][0]).toHaveLength(1000);
    expect(enqueueVolume.mock.calls[1][0]).toHaveLength(500);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run server/workers/processors/__tests__/serp-volume-enqueue.test.ts`
Expected: FAIL — module `../serp-volume-enqueue` not found.

- [ ] **Step 3: Write the processor**

Create `server/workers/processors/serp-volume-enqueue.ts`:

```ts
import { DataForSeoSerpProvider } from "../lib/serp/dataforseo";
import type { VolumeFetchInput } from "../lib/serp/provider";
import {
  selectPendingVolumeUnits as defaultSelectPending,
} from "#server/utils/serp-volume-pending";

// Keywords Data supports up to 1000 keywords per task. A flat 1000-input batch
// guarantees no single loc+lang task exceeds the cap, since buildVolumeTaskPostBody
// only ever splits a batch into smaller loc+lang groups.
const BATCH_SIZE = 1000;

export type SerpVolumeEnqueueJob = {
  data?: {
    serpKeywordIds?: number[];
    triggeredBy?: string;
  };
};

type VolumeProvider = {
  enqueueVolume: (
    inputs: VolumeFetchInput[],
  ) => Promise<{ providerTaskId: string }[]>;
};

export type SerpVolumeEnqueueDeps = {
  selectPendingVolumeUnits?: typeof defaultSelectPending;
  provider?: VolumeProvider;
};

/**
 * Dispatch DataForSEO Keywords-Data (search volume) tasks for active keyword
 * triples that lack current-month volume. Fed by the daily cron (all active) or
 * the on-add hook (explicit serpKeywordIds). The month-guard lives in
 * selectPendingVolumeUnits, so both paths are idempotent within a calendar month.
 */
export async function processSerpVolumeEnqueue(
  job: SerpVolumeEnqueueJob,
  deps: SerpVolumeEnqueueDeps = {},
): Promise<{ enqueued: number }> {
  const selectPending =
    deps.selectPendingVolumeUnits ?? defaultSelectPending;
  const provider = deps.provider ?? new DataForSeoSerpProvider();

  const ids = job.data?.serpKeywordIds;
  const explicitIds = Array.isArray(ids) && ids.length > 0;
  const units = await selectPending(explicitIds ? ids : undefined);

  if (units.length === 0) return { enqueued: 0 };

  const inputs: VolumeFetchInput[] = units.map((u) => ({
    keyword: u.normalizedKeyword,
    locationCode: u.locationCode,
    languageCode: u.languageCode,
  }));

  let enqueued = 0;
  for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
    const batch = inputs.slice(i, i + BATCH_SIZE);
    await provider.enqueueVolume(batch);
    enqueued += batch.length;
  }

  return { enqueued };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run server/workers/processors/__tests__/serp-volume-enqueue.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add server/workers/processors/serp-volume-enqueue.ts server/workers/processors/__tests__/serp-volume-enqueue.test.ts
git commit -m "feat(serp): volume enqueue processor with month-guard and 1000-batching"
```

---

### Task 4: On-add first-fetch util

Best-effort enqueue of a first volume measurement when keywords are added — mirrors `enqueueSerpFirstMeasurement`.

**Files:**
- Create: `server/utils/serp-volume-enqueue.ts`
- Test: `server/utils/__tests__/serp-volume-enqueue.test.ts`

**Interfaces:**
- Consumes: `queues.serpVolume` (`server/workers/queues.ts`, queue name `"serp-volume"`).
- Produces: `enqueueVolumeFirstMeasurement(serpKeywordIds: readonly number[], triggeredBy?: string): Promise<void>`

- [ ] **Step 1: Write the failing test**

Create `server/utils/__tests__/serp-volume-enqueue.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

const add = vi.fn(async () => undefined);
vi.mock("#server/workers/queues", () => ({
  queues: { serpVolume: { add } },
}));

describe("enqueueVolumeFirstMeasurement", () => {
  it("enqueues a serp-volume job carrying the ids", async () => {
    const { enqueueVolumeFirstMeasurement } = await import(
      "../serp-volume-enqueue"
    );
    await enqueueVolumeFirstMeasurement([3, 4]);
    expect(add).toHaveBeenCalledWith(
      expect.stringContaining("volume-first-"),
      { serpKeywordIds: [3, 4], triggeredBy: "keyword-added" },
      expect.objectContaining({ attempts: 3 }),
    );
  });

  it("no-ops on an empty id list", async () => {
    add.mockClear();
    const { enqueueVolumeFirstMeasurement } = await import(
      "../serp-volume-enqueue"
    );
    await enqueueVolumeFirstMeasurement([]);
    expect(add).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/__tests__/serp-volume-enqueue.test.ts`
Expected: FAIL — module `../serp-volume-enqueue` not found.

- [ ] **Step 3: Write the util**

Create `server/utils/serp-volume-enqueue.ts`:

```ts
import { queues } from "#server/workers/queues";

/**
 * Best-effort enqueue of a first search-volume fetch for freshly-created
 * technical units. The processor's month-guard skips any triple already fetched
 * this month, so re-adds cost nothing. Failures (e.g. Redis down in dev) are
 * swallowed so the create request still succeeds; the daily cron picks it up.
 */
export async function enqueueVolumeFirstMeasurement(
  serpKeywordIds: readonly number[],
  triggeredBy = "keyword-added",
): Promise<void> {
  if (serpKeywordIds.length === 0) return;
  try {
    await queues.serpVolume.add(
      `volume-first-${Date.now()}`,
      { serpKeywordIds: [...serpKeywordIds], triggeredBy },
      {
        attempts: 3,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: true,
      },
    );
  } catch (error) {
    console.error("[serp] Failed to enqueue first volume measurement:", error);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/utils/__tests__/serp-volume-enqueue.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/utils/serp-volume-enqueue.ts server/utils/__tests__/serp-volume-enqueue.test.ts
git commit -m "feat(serp): on-add first volume measurement util"
```

---

### Task 5: Trigger first-fetch from the keyword-add endpoint

Call the new util right after the existing SERP first-measurement in the tracked-keywords POST.

**Files:**
- Modify: `server/api/projects/[cuid]/tracked-keywords/index.post.ts:68`

**Interfaces:**
- Consumes: `enqueueVolumeFirstMeasurement` (Task 4), `enqueueSerpFirstMeasurement` (existing).

- [ ] **Step 1: Add the import and call**

In `server/api/projects/[cuid]/tracked-keywords/index.post.ts`, find the existing line (~68):

```ts
    await enqueueSerpFirstMeasurement(result.serpKeywordIds);
```

Add immediately after it:

```ts
    await enqueueVolumeFirstMeasurement(result.serpKeywordIds);
```

And add the import directly below the existing `enqueueSerpFirstMeasurement` import (line 12, `import { enqueueSerpFirstMeasurement } from "#server/utils/serp-enqueue";`):

```ts
import { enqueueVolumeFirstMeasurement } from "#server/utils/serp-volume-enqueue";
```

- [ ] **Step 2: Typecheck**

Run: `npx vue-tsc --noEmit -p tsconfig.json 2>&1 | grep "tracked-keywords/index.post" || echo "no errors"`
Expected: `no errors`

- [ ] **Step 3: Commit**

```bash
git add "server/api/projects/[cuid]/tracked-keywords/index.post.ts"
git commit -m "feat(serp): enqueue first volume measurement on keyword add"
```

---

### Task 6: Daily volume cron + worker registration

Add the cron that enqueues the daily volume job and register both the cron and the queue worker in the workers bootstrap.

**Files:**
- Modify: `server/workers/lib/cron-scheduler.ts` (add constant + `scheduleDailySearchVolume`)
- Modify: `server/workers/index.ts` (import processor + cron, register worker + cron)

**Interfaces:**
- Consumes: `queues.serpVolume`, `recordWorkerTaskEvent`, `processSerpVolumeEnqueue` (Task 3).
- Produces: `scheduleDailySearchVolume(): Promise<CronSchedule>`

- [ ] **Step 1: Add the cron function**

In `server/workers/lib/cron-scheduler.ts`, add near the other cron constants (after line 13):

```ts
const DAILY_SEARCH_VOLUME_CRON = "0 6 * * *";
```

Add this function (mirror `scheduleDailySerpTracking`):

```ts
/**
 * Schedule a daily search-volume pass (6 AM UTC). Enqueues one job that fans out
 * to all active keyword triples missing current-month volume (the processor's
 * month-guard bounds cost).
 */
export async function scheduleDailySearchVolume() {
  console.log("[Cron] Setting up daily search volume schedule (6 AM UTC daily)");

  const cron = new Cron(DAILY_SEARCH_VOLUME_CRON, async () => {
    console.log("[Cron] Daily search volume trigger fired");
    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName: "daily-search-volume",
      cronExpression: DAILY_SEARCH_VOLUME_CRON,
      triggeredBy: "daily-cron",
      status: "running",
    });

    try {
      const jobId = `serp-volume-enqueue-cron-${Date.now()}`;
      await queues.serpVolume.add(
        jobId,
        { triggeredBy: "daily-cron" },
        {
          attempts: 2,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: true,
        },
      );
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "daily-search-volume",
        cronExpression: DAILY_SEARCH_VOLUME_CRON,
        triggeredBy: "daily-cron",
        status: "success",
        summary: { queued: 1 },
      });
    } catch (error) {
      console.error("[Cron] Error in daily search volume trigger:", error);
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "failed",
        taskName: "daily-search-volume",
        cronExpression: DAILY_SEARCH_VOLUME_CRON,
        triggeredBy: "daily-cron",
        status: "failure",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  });

  console.log("[Cron] Daily search volume schedule activated");
  return cron;
}
```

- [ ] **Step 2: Register the worker and cron in the bootstrap**

In `server/workers/index.ts`:

Add the processor import next to `processSerpEnqueue`:

```ts
import { processSerpVolumeEnqueue } from "./processors/serp-volume-enqueue";
```

Add `scheduleDailySearchVolume` to the `from "./lib/cron-scheduler"` import block.

Register the worker after the `serp-enqueue` worker (after line 74):

```ts
  queueWorkers.push(
    createWorker("serp-volume", processSerpVolumeEnqueue, 2),
  );
```

Register the cron after the `serpTrackingCron` block (after line 99):

```ts
    const searchVolumeCron = await scheduleDailySearchVolume();
    cronJobs.push(searchVolumeCron);
```

- [ ] **Step 3: Typecheck**

Run: `npx vue-tsc --noEmit -p tsconfig.json 2>&1 | grep -E "cron-scheduler|workers/index" || echo "no errors"`
Expected: `no errors`

- [ ] **Step 4: Smoke-check the pending query against the dev DB (manual, optional)**

If a dev DB with active `serp_keywords` is reachable, confirm the month-guard SQL runs without error:

Run: `npx tsx -e "import('./server/utils/serp-volume-pending').then(m=>m.selectPendingVolumeUnits()).then(r=>console.log('pending', r.length)).then(()=>process.exit(0))"`
Expected: prints `pending <n>` with no SQL error. (Skip if no DB.)

- [ ] **Step 5: Commit**

```bash
git add server/workers/lib/cron-scheduler.ts server/workers/index.ts
git commit -m "feat(serp): daily search-volume cron + serp-volume worker registration"
```

---

### Task 7: Route volume postbacks to persistence

Branch the shared postback endpoint: volume payloads upsert `keyword_search_volume` and audit-log; SERP payloads are unchanged.

**Files:**
- Modify: `server/api/serp/postback/[secret].post.ts`
- Test: `server/api/serp/postback/__tests__/volume-postback.test.ts`

**Interfaces:**
- Consumes: `isVolumePostback`, `parseVolumePayload` (Task 1), `keywordSearchVolume` schema, `recordWorkerTaskEvent`.

- [ ] **Step 1: Write the failing test**

Create `server/api/serp/postback/__tests__/volume-postback.test.ts`. Follow the existing `cost-audit.test.ts` in the same folder for how the handler + db are mocked; mirror its setup. The test asserts a volume payload triggers an upsert into `keyword_search_volume` and a `search-volume-fetch` audit event:

```ts
import { describe, expect, it, vi } from "vitest";

// Mirror the mock setup in cost-audit.test.ts (db, useStorage, events,
// recordWorkerTaskEvent). Capture the values passed to db.insert(...).values(...).
// Then invoke the handler with a gzip/JSON volume postback body:
//   { tasks: [{ id: "v1", data: { location_code: 2276, language_code: "de" },
//               result: [{ keyword: "seo tool", search_volume: 12100,
//                          monthly_searches: [] }] }] }
// Assertions:
//   - db.insert was called for keyword_search_volume with
//     { normalizedKeyword: "seo tool", locationCode: 2276, languageCode: "de",
//       searchVolume: 12100, ... }
//   - recordWorkerTaskEvent called with taskName "search-volume-fetch",
//     eventType "completed", status "success"
//   - parseSerpPayload / serpRankings insert NOT called
```

> Implementer note: copy the exact mock scaffold (imports, `vi.mock` blocks, the `readRawBody`/event stub, secret env) verbatim from `cost-audit.test.ts`, then adapt the payload and assertions above. Do not invent a new harness.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/api/serp/postback/__tests__/volume-postback.test.ts`
Expected: FAIL — handler currently parses as SERP; no volume upsert/audit.

- [ ] **Step 3: Add the volume branch**

In `server/api/serp/postback/[secret].post.ts`, add imports:

```ts
import { keywordSearchVolume } from "#server/db/schema.postgres";
import {
  isVolumePostback,
  parseVolumePayload,
} from "#server/workers/lib/serp/dataforseo";
```

(Adjust `keywordSearchVolume` to join the existing `#server/db/schema.postgres` import if one already imports from there.)

After `payload` is parsed from JSON (after the `JSON.parse` block, ~line 48) and BEFORE `const parsed = parseSerpPayload(payload)`, insert:

```ts
  if (isVolumePostback(payload)) {
    const rows = parseVolumePayload(payload);
    for (const row of rows) {
      if (row.locationCode === null || row.languageCode === null) continue;
      await db
        .insert(keywordSearchVolume)
        .values({
          normalizedKeyword: row.keyword,
          locationCode: row.locationCode,
          languageCode: row.languageCode,
          searchVolume: row.searchVolume,
          cpc: row.cpc,
          competitionIndex: row.competitionIndex,
          monthlySearches: row.monthlySearches,
          fetchedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [
            keywordSearchVolume.normalizedKeyword,
            keywordSearchVolume.locationCode,
            keywordSearchVolume.languageCode,
          ],
          set: {
            searchVolume: row.searchVolume,
            cpc: row.cpc,
            competitionIndex: row.competitionIndex,
            monthlySearches: row.monthlySearches,
            fetchedAt: new Date(),
          },
        });
    }

    await recordWorkerTaskEvent({
      source: "api",
      eventType: "completed",
      taskName: "search-volume-fetch",
      status: "success",
      summary: { rows: rows.length },
    });

    return { ok: true, kind: "volume", rows: rows.length };
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/api/serp/postback/__tests__/volume-postback.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the sibling SERP postback test to confirm no regression**

Run: `npx vitest run server/api/serp/postback/__tests__/cost-audit.test.ts`
Expected: PASS (SERP path untouched).

- [ ] **Step 6: Commit**

```bash
git add "server/api/serp/postback/[secret].post.ts" server/api/serp/postback/__tests__/volume-postback.test.ts
git commit -m "feat(serp): persist search-volume postbacks + audit event"
```

---

### Task 8: Surface the schedule in Worker-Logs

Add `daily-search-volume` to the registry so it shows as a card with a working "Jetzt starten", plus i18n labels.

**Files:**
- Modify: `server/utils/worker-task-schedules.ts` (definitions, direct-queue map, manual-trigger branch)
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`
- Test: `server/utils/__tests__/worker-task-schedules.test.ts`

**Interfaces:**
- Consumes: existing `workerTaskScheduleDefinitions`, `scheduleDirectQueueNames`, `triggerWorkerTaskSchedule` fan-out branch, `WorkerQueues.serpEnqueue` pattern.

- [ ] **Step 1: Write/extend the failing tests**

In `server/utils/__tests__/worker-task-schedules.test.ts`, extend the id-list assertion in the first test to include the new id at the end:

```ts
    expect(schedules.map((schedule) => schedule.id)).toEqual([
      "daily-page-discovery",
      "gsc-freshness-probe",
      "weekly-rendering-detection",
      "monthly-cloud-cwv",
      "monthly-t2-derivation",
      "daily-serp-tracking",
      "monthly-dataforseo-locations-sync",
      "daily-search-volume",
    ]);
```

Add a manual-trigger test (place after the existing SERP-tracking fan-out test):

```ts
  it("queues a manual daily search volume run as a single fan-out job", async () => {
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule("daily-search-volume", {
      db: {
        query: {
          projectGscProperties: { findMany: vi.fn() },
          projects: { findMany: vi.fn() },
        },
      },
      queues: {
        gscFreshnessProbe: { add: vi.fn() },
        gscIncremental: { add: vi.fn() },
        pageDiscovery: { add: vi.fn() },
        renderingDetect: { add: vi.fn() },
        cwvScheduled: { add: vi.fn() },
        t2Derive: { add: vi.fn() },
        serpEnqueue: { add: vi.fn() },
        dataforseoLocationsSync: { add: vi.fn() },
        serpVolume: { add },
      },
      recordAuditEvent,
      now: () => 1780783200000,
    });

    expect(result).toEqual({
      scheduleId: "daily-search-volume",
      queued: 1,
      skipped: 0,
    });
    expect(add).toHaveBeenCalledWith(
      "serp-volume-manual-1780783200000",
      { triggeredBy: "admin-manual" },
      {
        attempts: 2,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: true,
      },
    );
  });
```

Also add `serpVolume: { add: vi.fn() },` to the `queues` mock object in every other test in this file that constructs one (they'll otherwise fail the widened `WorkerQueues` type at author time; runtime tolerates it, but keep them consistent).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run server/utils/__tests__/worker-task-schedules.test.ts`
Expected: FAIL — id-list missing `daily-search-volume`; trigger returns 404 for unknown schedule.

- [ ] **Step 3: Add the queue to the type and the registry entry**

In `server/utils/worker-task-schedules.ts`, add to the `WorkerQueues` type:

```ts
  serpVolume: QueueAddOnly;
```

Add to `workerTaskScheduleDefinitions` (after the `monthly-dataforseo-locations-sync` entry):

```ts
  {
    id: "daily-search-volume",
    label: "Daily search volume",
    taskName: "daily-search-volume",
    cronExpression: "0 6 * * *",
  },
```

Add to `scheduleDirectQueueNames`:

```ts
  "daily-search-volume": ["serp-volume"],
```

- [ ] **Step 4: Extend the manual-trigger fan-out branch**

In `triggerWorkerTaskSchedule`, extend the fan-out `else if` condition and config to include the new id:

```ts
    } else if (
      schedule.id === "daily-serp-tracking" ||
      schedule.id === "monthly-dataforseo-locations-sync" ||
      schedule.id === "daily-search-volume"
    ) {
      const fanOutConfig =
        schedule.id === "daily-serp-tracking"
          ? {
              queue: taskQueues.serpEnqueue,
              queueName: "serp-enqueue",
              jobPrefix: "serp-enqueue-manual",
            }
          : schedule.id === "monthly-dataforseo-locations-sync"
            ? {
                queue: taskQueues.dataforseoLocationsSync,
                queueName: "dataforseo-locations-sync",
                jobPrefix: "dataforseo-locations-sync-manual",
              }
            : {
                queue: taskQueues.serpVolume,
                queueName: "serp-volume",
                jobPrefix: "serp-volume-manual",
              };
```

(The rest of the branch — `jobId`, `queue.add`, audit event — is unchanged.)

- [ ] **Step 5: Add i18n labels**

In `i18n/locales/de.ts`, in `admin.workers.schedules.names`, after `monthly-dataforseo-locations-sync`:

```ts
          "daily-search-volume": "Tägliches Suchvolumen",
```

In `i18n/locales/en.ts`, same block:

```ts
          "daily-search-volume": "Daily search volume",
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `npx vitest run server/utils/__tests__/worker-task-schedules.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add server/utils/worker-task-schedules.ts server/utils/__tests__/worker-task-schedules.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): surface daily search volume schedule in worker-logs"
```

---

### Task 9: Full verification

- [ ] **Step 1: Run the whole affected test surface**

Run:
```bash
npx vitest run \
  server/workers/lib/serp/__tests__/dataforseo.test.ts \
  server/workers/processors/__tests__/serp-volume-enqueue.test.ts \
  server/utils/__tests__/serp-volume-enqueue.test.ts \
  server/api/serp/postback/__tests__ \
  server/utils/__tests__/worker-task-schedules.test.ts \
  server/api/admin/__tests__/worker-task-schedules.test.ts
```
Expected: all PASS.

- [ ] **Step 2: Typecheck the project**

Run: `npx vue-tsc --noEmit -p tsconfig.json 2>&1 | grep -E "serp-volume|search-volume|worker-task-schedules|postback|cron-scheduler|dataforseo" || echo "no errors"`
Expected: `no errors`

- [ ] **Step 3: Confirm the enqueueVolume caller now exists**

Run: `grep -rn "enqueueVolume\|processSerpVolumeEnqueue\|serpVolume.add\|serpVolume\b" server --include='*.ts' | grep -v "__tests__" | grep -v "provider.ts"`
Expected: shows the processor (`provider.enqueueVolume`), the cron `queues.serpVolume.add`, the util `queues.serpVolume.add`, the worker registration, and the manual-trigger branch — i.e. the previously-orphaned `enqueueVolume` is now reachable from cron + add + manual paths.

---

## Self-Review

**Spec coverage:**
- Fetch unit / device dedupe → Task 2 (`selectDistinct` on triple) + Task 3 test.
- Month-guard both paths → Task 2 query, exercised in Task 3.
- Daily cron → Task 6. On-add → Tasks 4–5. One processor → Task 3.
- Postback routing + parseVolume loc/lang → Tasks 1, 7.
- Visibility (registry + manual trigger + i18n) → Task 8; audit events → Tasks 6 (cron) + 7 (postback).
- Out-of-scope items (historical backfill, SERP logging retrofit) → not implemented, as specified.

**Placeholder scan:** Task 7 Step 1 references the sibling `cost-audit.test.ts` scaffold rather than reproducing the full mock harness — this is intentional (the harness is repo-specific and must be copied verbatim, not reinvented); the payload and assertions are fully specified. All other steps contain complete code.

**Type consistency:** `VolumeResult` gains `locationCode`/`languageCode` (Task 1) and is consumed with those names in Task 7. `VolumeUnit` (Task 2) fields match the processor mapping (Task 3). `serpVolume` queue name `"serp-volume"` consistent across Tasks 3, 4, 6, 8. `daily-search-volume` task id/name consistent across Tasks 6, 8.
