# SERP Postback Reconcile Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a fallback import mechanism that finds SERP/volume tasks DataForSEO completed but never successfully postbacked, and imports them directly — recovering from any future postback failure without human intervention.

**Architecture:** One reconcile processor runs two sweeps every 30 minutes: (1) DataForSEO's own `tasks_ready` registry (covers SERP + volume, no new DB state needed) and (2) a stale-task check against a new `serp_task_log` table (SERP only, catches tasks that expire off `tasks_ready` before sweep 1 polls them). Both sweeps import through the exact same code path the postback handler uses today, extracted into shared helpers.

**Tech Stack:** Nuxt 4 / Nitro server routes + BullMQ workers, Drizzle ORM (Postgres), Vitest, Vue 3 SFCs, croner (cron scheduling).

## Global Constraints

- No Postgres enum types — nothing in this feature needs one, but if any status/kind field is added, it must be a TypeScript union with a plain TEXT column, per repo convention.
- `db:generate` is broken (migration snapshots frozen) — hand-write the migration `.sql` file and its `_journal.json` entry directly, following the exact idx/version/tag/`when`-spacing pattern of the existing entries.
- Spec: `docs/superpowers/specs/2026-07-24-serp-postback-reconcile-design.md`
- `serp_task_log` is a dedicated log table (one row per dispatched task), NOT a column on `serp_keywords` — this was an explicit correction during design review; do not reintroduce a `provider_task_id` column on `serp_keywords`.
- Both sweeps must write through the postback handler's existing `onConflictDoUpdate` keys (`serp_rankings` on `(serp_keyword_id, date)`, `keyword_search_volume` on `(normalized_keyword, location_code, language_code)`) so double-delivery is a harmless overwrite, never a duplicate row.
- Per-task failures inside a sweep loop must not abort the rest of the sweep (try/catch per task, logged via `recordWorkerTaskEvent`).

---

## Task 1: DataForSEO client — tasks_ready, task_get, aligned enqueue

**Files:**

- Modify: `server/workers/lib/serp/dataforseo.ts`
- Modify: `server/workers/lib/serp/provider.ts`
- Test: `server/workers/lib/serp/__tests__/dataforseo-provider.test.ts` (new)

**Interfaces:**

- Consumes: nothing new (pure additions to the existing `DataForSeoSerpProvider` class and its module-level helpers).
- Produces: `parseReadyTasks(payload: unknown): { id: string; tag: string }[]` (exported from `dataforseo.ts`); `DataForSeoSerpProvider.fetchReadySerpTasks(): Promise<{ id: string; tag: string }[]>`; `DataForSeoSerpProvider.fetchSerpTaskResult(providerTaskId: string): Promise<unknown>`; `DataForSeoSerpProvider.fetchReadyVolumeTasks(): Promise<{ id: string; tag: string }[]>`; `DataForSeoSerpProvider.fetchVolumeTaskResult(providerTaskId: string): Promise<unknown>`; `DataForSeoSerpProvider.enqueue(inputs): Promise<{ providerTaskId: string | null }[]>` (return type changed from `{ providerTaskId: string }[]` — now one entry per input, `null` where DataForSEO didn't return an id for that slot, so callers can correlate by array index).

- [ ] **Step 1: Write the failing tests**

Create `server/workers/lib/serp/__tests__/dataforseo-provider.test.ts`:

```typescript
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataForSeoSerpProvider } from "../dataforseo";

const readyTasksPayload = {
  tasks: [
    {
      id: "outer-task-id",
      result: [
        {
          id: "ready-1",
          tag: "run-abc:42",
          endpoint: "/v3/serp/google/organic/task_get/advanced/ready-1",
        },
        {
          id: "ready-2",
          tag: "run-abc:43",
          endpoint: "/v3/serp/google/organic/task_get/advanced/ready-2",
        },
        { id: "", tag: "run-abc:44" },
      ],
    },
  ],
};

function jsonResponse(body: unknown, ok = true) {
  return {
    ok,
    status: ok ? 200 : 500,
    statusText: ok ? "OK" : "Error",
    json: async () => body,
  } as Response;
}

describe("DataForSeoSerpProvider — tasks_ready / task_get", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.DATAFORSEO_LOGIN = "user";
    process.env.DATAFORSEO_PASSWORD = "pass";
    process.env.DATAFORSEO_BASE_URL = "https://api.dataforseo.com";
    fetchMock = vi.fn(async () => jsonResponse(readyTasksPayload));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetchReadySerpTasks GETs the SERP tasks_ready endpoint and skips entries with no id", async () => {
    const provider = new DataForSeoSerpProvider();
    const ready = await provider.fetchReadySerpTasks();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.dataforseo.com/v3/serp/google/organic/tasks_ready",
      expect.objectContaining({ method: "GET" }),
    );
    expect(ready).toEqual([
      { id: "ready-1", tag: "run-abc:42" },
      { id: "ready-2", tag: "run-abc:43" },
    ]);
  });

  it("fetchReadyVolumeTasks GETs the volume tasks_ready endpoint", async () => {
    const provider = new DataForSeoSerpProvider();
    await provider.fetchReadyVolumeTasks();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.dataforseo.com/v3/keywords_data/google_ads/search_volume/tasks_ready",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("fetchSerpTaskResult GETs task_get/advanced/{id}", async () => {
    const provider = new DataForSeoSerpProvider();
    await provider.fetchSerpTaskResult("abc-123");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.dataforseo.com/v3/serp/google/organic/task_get/advanced/abc-123",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("fetchVolumeTaskResult GETs task_get/{id} (no /advanced/ segment)", async () => {
    const provider = new DataForSeoSerpProvider();
    await provider.fetchVolumeTaskResult("vol-456");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.dataforseo.com/v3/keywords_data/google_ads/search_volume/task_get/vol-456",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("throws when a GET call is not ok", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false));
    const provider = new DataForSeoSerpProvider();
    await expect(provider.fetchReadySerpTasks()).rejects.toThrow(/DataForSEO/);
  });
});

describe("DataForSeoSerpProvider.enqueue — aligned return", () => {
  it("returns one entry per input, null where DataForSEO omitted an id", async () => {
    const payload = {
      tasks: [{ id: "id-1" }, { id: "" }, { id: "id-3" }],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(payload)),
    );
    process.env.DATAFORSEO_LOGIN = "user";
    process.env.DATAFORSEO_PASSWORD = "pass";
    process.env.DATAFORSEO_BASE_URL = "https://api.dataforseo.com";

    const provider = new DataForSeoSerpProvider();
    const result = await provider.enqueue([
      {
        keyword: "a",
        locationCode: 1,
        languageCode: "de",
        device: "desktop",
        depth: 20,
        tag: "t:1",
      },
      {
        keyword: "b",
        locationCode: 1,
        languageCode: "de",
        device: "desktop",
        depth: 20,
        tag: "t:2",
      },
      {
        keyword: "c",
        locationCode: 1,
        languageCode: "de",
        device: "desktop",
        depth: 20,
        tag: "t:3",
      },
    ]);

    expect(result).toEqual([
      { providerTaskId: "id-1" },
      { providerTaskId: null },
      { providerTaskId: "id-3" },
    ]);
    vi.unstubAllGlobals();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run server/workers/lib/serp/__tests__/dataforseo-provider.test.ts`
Expected: FAIL — `fetchReadySerpTasks` etc. are not defined on `DataForSeoSerpProvider`; `enqueue`'s current return shape doesn't include `null` placeholders.

- [ ] **Step 3: Implement**

In `server/workers/lib/serp/dataforseo.ts`, add path constants near the existing `SERP_TASK_POST_PATH`/`VOLUME_TASK_POST_PATH` (around line 21):

```typescript
const SERP_TASKS_READY_PATH = "/v3/serp/google/organic/tasks_ready";
const SERP_TASK_GET_PATH = "/v3/serp/google/organic/task_get/advanced";
const VOLUME_TASKS_READY_PATH =
  "/v3/keywords_data/google_ads/search_volume/tasks_ready";
const VOLUME_TASK_GET_PATH =
  "/v3/keywords_data/google_ads/search_volume/task_get";
```

Add `parseReadyTasks`, reusing the existing `firstTask`/`resultRows`/`isRecord`/`asString` helpers already in this file (place it after `isVolumePostback`, around line 202):

```typescript
/**
 * Parse a tasks_ready response (SERP or volume — same shape) into the ready
 * task ids + tags. Entries with an empty/missing id are dropped; a task
 * genuinely has no id to retrieve by, so there's nothing to do with it.
 */
export function parseReadyTasks(
  payload: unknown,
): { id: string; tag: string }[] {
  const task = firstTask(payload);
  const out: { id: string; tag: string }[] = [];
  for (const row of resultRows(task)) {
    if (!isRecord(row)) continue;
    const id = asString(row.id);
    if (!id) continue;
    out.push({ id, tag: asString(row.tag) });
  }
  return out;
}
```

Replace `extractTaskIds` (currently used only by `enqueueVolume`) — keep it as-is for volume, and add a new aligned variant for SERP `enqueue`, right after the existing `extractTaskIds` function (around line 291):

```typescript
/**
 * Same shape as extractTaskIds but keeps one entry PER SUBMITTED TASK (never
 * filters), so callers can correlate DataForSEO's response back to the input
 * they submitted by array index — needed so serp-enqueue can log a
 * provider_task_id per dispatched unit even when some tasks in the batch
 * come back without an id.
 */
function extractSerpTaskIdsAligned(
  payload: unknown,
): { providerTaskId: string | null }[] {
  const task =
    isRecord(payload) && Array.isArray(payload.tasks) ? payload : null;
  if (!task) return [];
  return (task.tasks as unknown[]).map((t) => {
    const id = isRecord(t) ? asString(t.id) : "";
    return { providerTaskId: id.length > 0 ? id : null };
  });
}
```

Add a private `get` method to `DataForSeoSerpProvider`, right after the existing private `post` method (around line 317):

```typescript
  private async get(path: string): Promise<unknown> {
    const response = await fetch(`${this.config.baseUrl}${path}`, {
      method: "GET",
      headers: { Authorization: authHeader(this.config) },
    });
    if (!response.ok) {
      throw new Error(
        `DataForSEO ${path} failed: ${response.status} ${response.statusText}`,
      );
    }
    return response.json();
  }
```

Change `enqueue` to use the aligned extractor (around line 319-326):

```typescript
  async enqueue(
    inputs: SerpFetchInput[],
  ): Promise<{ providerTaskId: string | null }[]> {
    if (inputs.length === 0) return [];
    const body = buildSerpTaskPostBody(inputs, this.config.postbackUrl);
    const payload = await this.post(SERP_TASK_POST_PATH, body);
    return extractSerpTaskIdsAligned(payload);
  }
```

Add the four new fetch methods to the class, after `parseVolume` (around line 343, before the closing `}` of the class):

```typescript
  async fetchReadySerpTasks(): Promise<{ id: string; tag: string }[]> {
    const payload = await this.get(SERP_TASKS_READY_PATH);
    return parseReadyTasks(payload);
  }

  async fetchSerpTaskResult(providerTaskId: string): Promise<unknown> {
    return this.get(`${SERP_TASK_GET_PATH}/${providerTaskId}`);
  }

  async fetchReadyVolumeTasks(): Promise<{ id: string; tag: string }[]> {
    const payload = await this.get(VOLUME_TASKS_READY_PATH);
    return parseReadyTasks(payload);
  }

  async fetchVolumeTaskResult(providerTaskId: string): Promise<unknown> {
    return this.get(`${VOLUME_TASK_GET_PATH}/${providerTaskId}`);
  }
```

In `server/workers/lib/serp/provider.ts`, update the `SerpProvider` interface's `enqueue` signature (around line 55):

```typescript
export interface SerpProvider {
  /** Standard task_post; returns one entry per input in request order, null where DataForSEO omitted an id for that slot. */
  enqueue(
    inputs: SerpFetchInput[],
  ): Promise<{ providerTaskId: string | null }[]>;
  /** Normalize a single postback task result into a SerpResult. */
  parse(payload: unknown): SerpResult;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run server/workers/lib/serp/__tests__/dataforseo-provider.test.ts`
Expected: PASS (7 tests)

- [ ] **Step 5: Run the existing dataforseo test suite to check nothing broke**

Run: `npx vitest run server/workers/lib/serp/__tests__/dataforseo.test.ts`
Expected: PASS (unchanged — this task added functions, didn't remove any)

- [ ] **Step 6: Commit**

```bash
git add server/workers/lib/serp/dataforseo.ts server/workers/lib/serp/provider.ts server/workers/lib/serp/__tests__/dataforseo-provider.test.ts
git commit -m "feat(serp): add tasks_ready/task_get client methods and aligned enqueue return"
```

---

## Task 2: serp_task_log table + migration

**Files:**

- Modify: `server/db/schema.postgres.ts`
- Create: `server/db/migrations/postgres/0030_serp_task_log.sql`
- Modify: `server/db/migrations/postgres/meta/_journal.json`

**Interfaces:**

- Produces: `serpTaskLog` Drizzle table export from `server/db/schema.postgres.ts` with columns `id` (bigserial PK), `serpKeywordId` (integer, FK to `serpKeywords.id`, cascade delete), `providerTaskId` (text, not null), `enqueuedAt` (timestamptz, not null, default now), `retrievedAt` (timestamptz, nullable), `createdAt` (timestamptz, not null, default now).

- [ ] **Step 1: Add the table to the schema**

In `server/db/schema.postgres.ts`, add this table definition right after the `serpKeywords` table definition (after its closing `);` around line 1208 — before the `trackedKeywords` table):

```typescript
// One row per DataForSEO task dispatched for a serp_keywords unit. Not a
// column on serp_keywords (that table is pure current-state) — this is
// operational dispatch/retrieval bookkeeping, consumed by the reconcile
// sweep to find tasks that never got a working postback. retrieved_at is
// set whether the import happened via postback or reconcile, so a task
// never shows up as "still open" after either path succeeds.
export const serpTaskLog = pgTable(
  "serp_task_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    providerTaskId: text("provider_task_id").notNull(),
    enqueuedAt: timestamp("enqueued_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    providerTaskIdUnique: uniqueIndex(
      "serp_task_log_provider_task_id_unique",
    ).on(table.providerTaskId),
    openIdx: index("serp_task_log_open_idx")
      .on(table.enqueuedAt)
      .where(sql`${table.retrievedAt} IS NULL`),
  }),
);
```

Check the top of `server/db/schema.postgres.ts` for an existing `sql` import from `drizzle-orm` (used elsewhere in the file, e.g. by other partial indexes) — if it's not already imported, add `sql` to the existing `drizzle-orm` import line.

- [ ] **Step 2: Hand-write the migration SQL**

Create `server/db/migrations/postgres/0030_serp_task_log.sql`:

```sql
CREATE TABLE IF NOT EXISTS "serp_task_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"serp_keyword_id" integer NOT NULL,
	"provider_task_id" text NOT NULL,
	"enqueued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retrieved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "serp_task_log" ADD CONSTRAINT "serp_task_log_serp_keyword_id_serp_keywords_id_fk" FOREIGN KEY ("serp_keyword_id") REFERENCES "public"."serp_keywords"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "serp_task_log_provider_task_id_unique" ON "serp_task_log" ("provider_task_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serp_task_log_open_idx" ON "serp_task_log" ("enqueued_at") WHERE "retrieved_at" IS NULL;
```

- [ ] **Step 3: Add the journal entry**

In `server/db/migrations/postgres/meta/_journal.json`, add after the `0029_serp_fetch_frequency` entry (idx 29), following the established `when`-spacing pattern (previous entry's `when` + 600000):

```json
{
  "idx": 30,
  "version": "7",
  "when": 1786800000000,
  "tag": "0030_serp_task_log",
  "breakpoints": true
}
```

- [ ] **Step 4: Apply and verify the migration against the live dev DB**

Run the project's migration-apply command (check `package.json` `scripts` for the exact name — do not assume `db:migrate` is correct without checking first). Then verify:

```bash
psql "$DATABASE_URL" -c '\d serp_task_log'
```

Expected: table exists with all 6 columns, the FK to `serp_keywords(id)` with `ON DELETE CASCADE`, the unique index on `provider_task_id`, and the partial index on `enqueued_at`.

- [ ] **Step 5: Type-check**

Run: `npx nuxi typecheck`
Expected: no new errors from the schema change.

- [ ] **Step 6: Commit**

```bash
git add server/db/schema.postgres.ts server/db/migrations/postgres/0030_serp_task_log.sql server/db/migrations/postgres/meta/_journal.json
git commit -m "feat(serp): add serp_task_log table for postback reconcile tracking"
```

---

## Task 3: Shared import helpers + postback handler refactor

**Files:**

- Create: `server/utils/serp-import.ts`
- Modify: `server/api/serp/postback/[secret].post.ts`
- Test: `server/utils/__tests__/serp-import.test.ts` (new)
- Modify: `server/api/serp/postback/__tests__/cost-audit.test.ts` (verify unchanged behavior)

**Interfaces:**

- Consumes: `parseSerpPayload`, `parseVolumePayload`, `isVolumePostback` from `#server/workers/lib/serp/dataforseo` (unchanged); `serpTaskLog` from `#server/db/schema.postgres` (Task 2).
- Produces: `importSerpResult(payload: unknown, rawText: string): Promise<{ ok: true } | { ok: false; reason: "unresolved-tag" }>`; `importVolumeResult(payload: unknown): Promise<{ rows: number; upserted: number }>`. Both exported from `server/utils/serp-import.ts`. `importSerpResult` additionally marks the matching `serp_task_log` row's `retrieved_at`.

This is a pure extraction — the postback handler's current SERP/volume branches move into these two functions unchanged in behavior, plus one addition (`retrieved_at` update). `rawText` is passed in separately (not re-derived) because the postback handler already has the decoded text for the raw-storage write, and the reconcile processor (Task 5) will have its own `task_get` response body to pass as text — each caller decides what "raw" means for its own delivery path.

- [ ] **Step 1: Write the failing tests**

Create `server/utils/__tests__/serp-import.test.ts`:

```typescript
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: {
    insert: vi.fn(),
    update: vi.fn(),
    select: vi.fn(),
  },
  recordWorkerTaskEvent: vi.fn(async () => true),
  publishProjectEvent: vi.fn(async () => undefined),
  createSerpMeasurementCompleteEvent: vi.fn((serpKeywordId, date) => ({
    type: "serp-measurement-complete",
    serpKeywordId,
    date,
  })),
  storageSetItem: vi.fn(async () => undefined),
}));

vi.mock("#server/db", () => ({ db: mocks.db }));
vi.mock("#server/utils/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("#server/utils/events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
  createSerpMeasurementCompleteEvent: mocks.createSerpMeasurementCompleteEvent,
}));
vi.stubGlobal("useStorage", () => ({ setItem: mocks.storageSetItem }));

function insertChain() {
  const chain: Record<string, unknown> = {};
  chain.values = vi.fn(() => chain);
  chain.onConflictDoUpdate = vi.fn(async () => undefined);
  return chain;
}

function updateChain() {
  const chain: Record<string, unknown> = {};
  chain.set = vi.fn(() => chain);
  chain.where = vi.fn(async () => undefined);
  return chain;
}

function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(result));
  return chain;
}

function buildSerpPayload(overrides: { tag?: string } = {}) {
  return {
    tasks: [
      {
        id: "task-123",
        tag: overrides.tag ?? "run-abc:42",
        cost: 0.006,
        result: [
          {
            keyword: "seo tool",
            items: [
              {
                type: "organic",
                rank_group: 1,
                url: "https://example.com/seo",
                domain: "example.com",
                title: "Example SEO",
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("importSerpResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.insert.mockReturnValue(insertChain());
    mocks.db.update.mockReturnValue(updateChain());
    mocks.db.select.mockReturnValue(selectChain([]));
  });

  it("upserts serp_rankings, updates last_measured_at, and marks the serp_task_log row retrieved", async () => {
    const { importSerpResult } = await import("../serp-import");

    const result = await importSerpResult(buildSerpPayload(), "{}");

    expect(result).toEqual({ ok: true });
    // insert called for serp_rankings, update called for serp_keywords AND serp_task_log
    expect(mocks.db.insert).toHaveBeenCalledTimes(1);
    expect(mocks.db.update).toHaveBeenCalledTimes(2);
  });

  it("returns unresolved-tag and does not write anything for an unparseable tag", async () => {
    const { importSerpResult } = await import("../serp-import");

    const result = await importSerpResult(
      buildSerpPayload({ tag: "run-abc:not-a-number" }),
      "{}",
    );

    expect(result).toEqual({ ok: false, reason: "unresolved-tag" });
    expect(mocks.db.insert).not.toHaveBeenCalled();
    expect(mocks.db.update).not.toHaveBeenCalled();
  });
});

describe("importVolumeResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.insert.mockReturnValue(insertChain());
  });

  it("upserts keyword_search_volume rows and reports counts", async () => {
    const { importVolumeResult } = await import("../serp-import");

    const payload = {
      tasks: [
        {
          id: "vol-task",
          result: [
            {
              keyword: "seo tool",
              location_code: 2276,
              language_code: "de",
              search_volume: 100,
            },
          ],
        },
      ],
    };

    const result = await importVolumeResult(payload);

    expect(result).toEqual({ rows: 1, upserted: 1 });
    expect(mocks.db.insert).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run server/utils/__tests__/serp-import.test.ts`
Expected: FAIL — module `../serp-import` doesn't exist yet.

- [ ] **Step 3: Implement the shared helpers**

Create `server/utils/serp-import.ts`:

```typescript
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  keywordSearchVolume,
  serpKeywords,
  serpRankings,
  serpTaskLog,
  trackedKeywords,
} from "#server/db/schema.postgres";
import {
  parseSerpPayload,
  parseVolumePayload,
} from "#server/workers/lib/serp/dataforseo";
import {
  createSerpMeasurementCompleteEvent,
  publishProjectEvent,
} from "#server/utils/events";
import { recordWorkerTaskEvent } from "#server/utils/worker-task-audit";

/**
 * Import one SERP task result — shared by the postback handler and the
 * reconcile sweep, so both paths write through the exact same logic (raw
 * storage, serp_rankings upsert, last_measured_at, audit event, project fan-
 * out) and mark the same serp_task_log row retrieved regardless of which
 * path delivered it.
 */
export async function importSerpResult(
  payload: unknown,
  rawText: string,
): Promise<{ ok: true } | { ok: false; reason: "unresolved-tag" }> {
  const parsed = parseSerpPayload(payload);
  const serpKeywordId = Number(parsed.tag.split(":")[1]);
  if (!Number.isFinite(serpKeywordId)) {
    // Unknown tag — acknowledge so DataForSEO does not retry (postback path)
    // and so the reconcile sweep doesn't loop on it forever.
    return { ok: false, reason: "unresolved-tag" };
  }

  const date = new Date().toISOString().slice(0, 10);

  // Keep the untouched payload for reprocessing if parsing logic changes
  // later — the DB row only ever holds today's derived subset. providerTaskId
  // comes from the postback body, so it's untrusted input; strip anything
  // that isn't safe in a storage key before it's used as a path segment.
  const safeTaskId =
    parsed.providerTaskId?.replace(/[^A-Za-z0-9_-]/g, "") || "unknown";
  const rawStorageKey = `${serpKeywordId}/${date}/${safeTaskId}.json`;
  await useStorage("serpRaw").setItem(rawStorageKey, rawText);

  await db
    .insert(serpRankings)
    .values({
      serpKeywordId,
      date,
      items: parsed.items,
      features: parsed.features,
      resultCount: parsed.resultCount,
      providerTaskId: parsed.providerTaskId,
      rawStorageKey,
    })
    .onConflictDoUpdate({
      target: [serpRankings.serpKeywordId, serpRankings.date],
      set: {
        items: parsed.items,
        features: parsed.features,
        resultCount: parsed.resultCount,
        providerTaskId: parsed.providerTaskId,
        rawStorageKey,
        fetchedAt: new Date(),
      },
    });

  await db
    .update(serpKeywords)
    .set({ lastMeasuredAt: new Date() })
    .where(eq(serpKeywords.id, serpKeywordId));

  if (parsed.providerTaskId) {
    await db
      .update(serpTaskLog)
      .set({ retrievedAt: new Date() })
      .where(eq(serpTaskLog.providerTaskId, parsed.providerTaskId));
  }

  await recordWorkerTaskEvent({
    source: "api",
    eventType: "completed",
    taskName: "serp-fetch",
    status: "success",
    summary: {
      serpKeywordId,
      cost: parsed.cost,
      resultCount: parsed.resultCount,
      providerTaskId: parsed.providerTaskId,
    },
  });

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

  return { ok: true };
}

/** Import a search-volume task result — shared by postback and reconcile. */
export async function importVolumeResult(
  payload: unknown,
): Promise<{ rows: number; upserted: number }> {
  const rows = parseVolumePayload(payload);
  let upserted = 0;
  for (const row of rows) {
    if (row.locationCode === null || row.languageCode === null) {
      console.warn(
        `[serp] Volume row skipped — missing location/language for keyword "${row.keyword}"`,
      );
      continue;
    }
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
    upserted += 1;
  }

  await recordWorkerTaskEvent({
    source: "api",
    eventType: "completed",
    taskName: "search-volume-fetch",
    status: "success",
    summary: { rows: rows.length, upserted },
  });

  return { rows: rows.length, upserted };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run server/utils/__tests__/serp-import.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: Refactor the postback handler to delegate**

Replace the full body of `server/api/serp/postback/[secret].post.ts` with:

```typescript
import { defineEventHandler, getRouterParam, readRawBody } from "h3";
import { gunzipSync } from "node:zlib";

import { isVolumePostback } from "#server/workers/lib/serp/dataforseo";
import {
  importSerpResult,
  importVolumeResult,
} from "#server/utils/serp-import";

/**
 * DataForSEO postback receiver (public route — secured by a secret path
 * segment). Standard queue delivers each finished task here as gzip JSON.
 * Parsing/upsert logic lives in server/utils/serp-import.ts, shared with the
 * reconcile sweep (server/workers/processors/serp-reconcile.ts) so both
 * delivery paths write through one code path.
 */
export default defineEventHandler(async (event) => {
  const secret = getRouterParam(event, "secret");
  const expected = process.env.DATAFORSEO_POSTBACK_SECRET;
  if (!expected || secret !== expected) {
    throw createError({ statusCode: 403 });
  }

  // h3 v2's readRawBody(event, false) resolves via event.req.arrayBuffer(),
  // giving a plain Uint8Array — never a Node Buffer, so Buffer.isBuffer()
  // must not gate this branch (it did, and silently produced an empty
  // string here on every real postback).
  const raw = await readRawBody(event, false);
  const bytes =
    raw instanceof Uint8Array
      ? Buffer.from(raw)
      : Buffer.isBuffer(raw)
        ? raw
        : null;
  let text: string;
  if (bytes) {
    try {
      text = gunzipSync(bytes).toString("utf8");
    } catch {
      text = bytes.toString("utf8");
    }
  } else {
    text = typeof raw === "string" ? raw : "";
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw createError({ statusCode: 400, message: "Invalid JSON" });
  }

  if (isVolumePostback(payload)) {
    const result = await importVolumeResult(payload);
    return { ok: true, kind: "volume", ...result };
  }

  const result = await importSerpResult(payload, text);
  if (!result.ok) return result;
  return { ok: true };
});
```

- [ ] **Step 6: Run the existing postback test suite to confirm no behavior change**

Run: `npx vitest run server/api/serp/postback`
Expected: PASS (all existing cost-audit and volume-postback tests still pass — they mock `#server/db` and `#server/utils/events`/`#server/utils/worker-task-audit` at the same module paths, which `serp-import.ts` also imports from, so the mocks still apply transitively). If any test imports `#server/db/schema.postgres` and asserts exact table references, it may need to additionally mock `serpTaskLog` — check the failure output and add `serpTaskLog: { providerTaskId: "serp_task_log.provider_task_id" }` (or similar) to that test's schema mock if needed.

- [ ] **Step 7: Commit**

```bash
git add server/utils/serp-import.ts server/utils/__tests__/serp-import.test.ts "server/api/serp/postback/[secret].post.ts"
git commit -m "refactor(serp): extract shared SERP/volume import helpers from postback handler"
```

---

## Task 4: Log dispatched tasks from serp-enqueue

**Files:**

- Modify: `server/workers/processors/serp-enqueue.ts`
- Modify: `server/workers/processors/__tests__/serp-enqueue.test.ts`
- Modify: `server/workers/processors/__tests__/serp-enqueue-cadence.test.ts`

**Interfaces:**

- Consumes: `DataForSeoSerpProvider.enqueue` now returning `{ providerTaskId: string | null }[]` (Task 1); `serpTaskLog` from `#server/db/schema.postgres` (Task 2).
- Produces: `processSerpEnqueue` inserts one `serp_task_log` row per successfully dispatched task (skipping `null` provider ids).

- [ ] **Step 1: Update the existing cadence test's mock to the new aligned shape**

In `server/workers/processors/__tests__/serp-enqueue-cadence.test.ts`, find this line (currently around line 31):

```typescript
mocks.enqueue.mockResolvedValue(undefined);
```

Replace it with:

```typescript
mocks.enqueue.mockResolvedValue([]);
```

(The processor is about to start consuming `enqueue`'s return value — `undefined` would now throw on `.map`; an empty array is a safe default for this test, which only asserts on the _input_ batch passed to `enqueue`, not on log rows.)

- [ ] **Step 2: Write the failing test**

Add to `server/workers/processors/__tests__/serp-enqueue.test.ts` (check this file's existing db-mock scaffolding first and match its style — it likely already mocks `db.select`/`db.update`; add an `insert` mock alongside):

```typescript
it("inserts a serp_task_log row per dispatched task, skipping null provider ids", async () => {
  const insertValuesMock = vi.fn(async () => undefined);
  const insertMock = vi.fn(() => ({ values: insertValuesMock }));
  mocks.db.insert = insertMock;
  mocks.enqueue.mockResolvedValueOnce([
    { providerTaskId: "task-1" },
    { providerTaskId: null },
  ]);
  mocks.db.select.mockReturnValueOnce(
    selectChain([
      {
        id: 10,
        normalizedKeyword: "a",
        locationCode: 1,
        languageCode: "de",
        device: "desktop",
        fetchFrequency: "high",
        lastEnqueuedAt: null,
      },
      {
        id: 11,
        normalizedKeyword: "b",
        locationCode: 1,
        languageCode: "de",
        device: "desktop",
        fetchFrequency: "high",
        lastEnqueuedAt: null,
      },
    ]),
  );
  mocks.db.update.mockReturnValueOnce(updateChain());

  await processSerpEnqueue({ data: {} });

  expect(insertMock).toHaveBeenCalledTimes(1);
  expect(insertValuesMock).toHaveBeenCalledWith([
    { serpKeywordId: 10, providerTaskId: "task-1" },
  ]);
});
```

(Match this test's actual existing `selectChain`/`updateChain` helper names and `mocks` object shape exactly as already defined earlier in this file — the snippet above assumes the same helpers used by the pre-existing tests in this file; adapt variable names only if they differ, the assertions and call shapes must stay as written.)

- [ ] **Step 3: Run tests to verify they fail**

Run: `npx vitest run server/workers/processors/__tests__/serp-enqueue.test.ts server/workers/processors/__tests__/serp-enqueue-cadence.test.ts`
Expected: the new test FAILs (`insertMock` never called) — cadence test should already pass after Step 1's mock fix.

- [ ] **Step 4: Implement**

Modify `server/workers/processors/serp-enqueue.ts`. Add the import:

```typescript
import { serpKeywords, serpTaskLog } from "#server/db/schema.postgres";
```

(replacing the current `import { serpKeywords } from "#server/db/schema.postgres";` line)

Replace the enqueue-and-batch loop (currently):

```typescript
let enqueued = 0;
for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
  const batch = inputs.slice(i, i + BATCH_SIZE);
  await provider.enqueue(batch);
  enqueued += batch.length;
}
```

with:

```typescript
let enqueued = 0;
for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
  const batch = inputs.slice(i, i + BATCH_SIZE);
  const results = await provider.enqueue(batch);

  const logRows = batch
    .map((input, index) => ({
      serpKeywordId: Number(input.tag.split(":")[1]),
      providerTaskId: results[index]?.providerTaskId ?? null,
    }))
    .filter(
      (row): row is { serpKeywordId: number; providerTaskId: string } =>
        row.providerTaskId !== null && Number.isFinite(row.serpKeywordId),
    );
  if (logRows.length > 0) {
    await db.insert(serpTaskLog).values(logRows);
  }

  enqueued += batch.length;
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run server/workers/processors/__tests__/serp-enqueue.test.ts server/workers/processors/__tests__/serp-enqueue-cadence.test.ts`
Expected: PASS

- [ ] **Step 6: Type-check**

Run: `npx nuxi typecheck`
Expected: no new errors.

- [ ] **Step 7: Commit**

```bash
git add server/workers/processors/serp-enqueue.ts server/workers/processors/__tests__/serp-enqueue.test.ts server/workers/processors/__tests__/serp-enqueue-cadence.test.ts
git commit -m "feat(serp): log dispatched tasks to serp_task_log from serp-enqueue"
```

---

## Task 5: Reconcile processor (both sweeps)

**Files:**

- Create: `server/workers/processors/serp-reconcile.ts`
- Test: `server/workers/processors/__tests__/serp-reconcile.test.ts` (new)

**Interfaces:**

- Consumes: `DataForSeoSerpProvider.fetchReadySerpTasks`, `fetchSerpTaskResult`, `fetchReadyVolumeTasks`, `fetchVolumeTaskResult` (Task 1); `importSerpResult`, `importVolumeResult` (Task 3); `serpTaskLog` (Task 2).
- Produces: `processSerpReconcile(job: { data?: { triggeredBy?: string } }): Promise<{ tasksReadySerp: number; tasksReadyVolume: number; staleDirect: number; failures: number }>`.

- [ ] **Step 1: Write the failing test**

Create `server/workers/processors/__tests__/serp-reconcile.test.ts`:

```typescript
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { select: vi.fn() },
  fetchReadySerpTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  fetchSerpTaskResult: vi.fn(async (_id: string) => ({})),
  fetchReadyVolumeTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  fetchVolumeTaskResult: vi.fn(async (_id: string) => ({})),
  importSerpResult: vi.fn(async () => ({ ok: true }) as const),
  importVolumeResult: vi.fn(async () => ({ rows: 0, upserted: 0 })),
  recordWorkerTaskEvent: vi.fn(async () => true),
}));

vi.mock("#server/db", () => ({ db: mocks.db }));
vi.mock("#server/utils/serp-import", () => ({
  importSerpResult: mocks.importSerpResult,
  importVolumeResult: mocks.importVolumeResult,
}));
vi.mock("#server/utils/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("../lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn().mockImplementation(() => ({
    fetchReadySerpTasks: mocks.fetchReadySerpTasks,
    fetchSerpTaskResult: mocks.fetchSerpTaskResult,
    fetchReadyVolumeTasks: mocks.fetchReadyVolumeTasks,
    fetchVolumeTaskResult: mocks.fetchVolumeTaskResult,
  })),
}));

function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(result));
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.select.mockReturnValue(selectChain([]));
});

describe("processSerpReconcile", () => {
  it("imports every ready SERP task and every ready volume task (sweep 1)", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "s-1", tag: "run:1" },
      { id: "s-2", tag: "run:2" },
    ]);
    mocks.fetchReadyVolumeTasks.mockResolvedValueOnce([{ id: "v-1", tag: "" }]);

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("s-1");
    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("s-2");
    expect(mocks.fetchVolumeTaskResult).toHaveBeenCalledWith("v-1");
    expect(mocks.importSerpResult).toHaveBeenCalledTimes(2);
    expect(mocks.importVolumeResult).toHaveBeenCalledTimes(1);
    expect(result.tasksReadySerp).toBe(2);
    expect(result.tasksReadyVolume).toBe(1);
  });

  it("continues the sweep when one task_get fails (per-task try/catch)", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "bad", tag: "run:1" },
      { id: "good", tag: "run:2" },
    ]);
    mocks.fetchSerpTaskResult.mockImplementationOnce(async () => {
      throw new Error("boom");
    });

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.importSerpResult).toHaveBeenCalledTimes(1);
    expect(result.failures).toBe(1);
  });

  it("directly task_gets stale serp_task_log rows (sweep 2)", async () => {
    mocks.db.select.mockReturnValueOnce(
      selectChain([{ providerTaskId: "stale-task" }]),
    );

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("stale-task");
    expect(result.staleDirect).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/workers/processors/__tests__/serp-reconcile.test.ts`
Expected: FAIL — module `../serp-reconcile` doesn't exist yet.

- [ ] **Step 3: Implement**

Create `server/workers/processors/serp-reconcile.ts`:

```typescript
import { and, isNull, lt } from "drizzle-orm";

import { db } from "#server/db";
import { serpTaskLog } from "#server/db/schema.postgres";
import {
  importSerpResult,
  importVolumeResult,
} from "#server/utils/serp-import";
import { recordWorkerTaskEvent } from "#server/utils/worker-task-audit";
import { DataForSeoSerpProvider } from "../lib/serp/dataforseo";

const STALE_THRESHOLD_MS = 30 * 60 * 1000;

type SerpReconcileJob = {
  data?: { triggeredBy?: string };
};

async function logFailure(
  taskName: string,
  providerTaskId: string,
  error: unknown,
): Promise<void> {
  console.error(
    `[serp-reconcile] ${taskName} failed for ${providerTaskId}:`,
    error,
  );
  await recordWorkerTaskEvent({
    source: "queue",
    eventType: "failed",
    taskName,
    status: "failure",
    errorMessage: error instanceof Error ? error.message : String(error),
  });
}

/**
 * Fallback import for tasks DataForSEO completed but never successfully
 * postbacked. Sweep 1 (tasks_ready) covers SERP + volume via DataForSEO's own
 * completed-but-unretrieved registry. Sweep 2 (stale serp_task_log rows)
 * catches a SERP task that expired off tasks_ready before sweep 1 polled it.
 * Both sweeps import through the same helpers the postback handler uses, so
 * a task reconciled here is indistinguishable from one delivered by postback.
 */
export async function processSerpReconcile(job: SerpReconcileJob) {
  const provider = new DataForSeoSerpProvider();
  let tasksReadySerp = 0;
  let tasksReadyVolume = 0;
  let staleDirect = 0;
  let failures = 0;

  // Sweep 1a — SERP tasks_ready
  const readySerp = await provider.fetchReadySerpTasks();
  for (const task of readySerp) {
    try {
      const payload = await provider.fetchSerpTaskResult(task.id);
      const result = await importSerpResult(payload, JSON.stringify(payload));
      if (result.ok) tasksReadySerp += 1;
    } catch (error) {
      failures += 1;
      await logFailure("serp-reconcile-tasks-ready", task.id, error);
    }
  }

  // Sweep 1b — volume tasks_ready
  const readyVolume = await provider.fetchReadyVolumeTasks();
  for (const task of readyVolume) {
    try {
      const payload = await provider.fetchVolumeTaskResult(task.id);
      await importVolumeResult(payload);
      tasksReadyVolume += 1;
    } catch (error) {
      failures += 1;
      await logFailure("serp-reconcile-tasks-ready-volume", task.id, error);
    }
  }

  // Sweep 2 — stale serp_task_log rows (SERP only; see spec for why volume
  // doesn't get this secondary sweep)
  const staleCutoff = new Date(Date.now() - STALE_THRESHOLD_MS);
  const staleRows = await db
    .select({ providerTaskId: serpTaskLog.providerTaskId })
    .from(serpTaskLog)
    .where(
      and(
        isNull(serpTaskLog.retrievedAt),
        lt(serpTaskLog.enqueuedAt, staleCutoff),
      ),
    );

  for (const row of staleRows) {
    try {
      const payload = await provider.fetchSerpTaskResult(row.providerTaskId);
      const result = await importSerpResult(payload, JSON.stringify(payload));
      if (result.ok) staleDirect += 1;
    } catch (error) {
      failures += 1;
      await logFailure("serp-reconcile-stale", row.providerTaskId, error);
    }
  }

  return { tasksReadySerp, tasksReadyVolume, staleDirect, failures };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/workers/processors/__tests__/serp-reconcile.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: Type-check**

Run: `npx nuxi typecheck`
Expected: no new errors (in particular, remove the unused `or` import if TypeScript flags it).

- [ ] **Step 6: Commit**

```bash
git add server/workers/processors/serp-reconcile.ts server/workers/processors/__tests__/serp-reconcile.test.ts
git commit -m "feat(serp): add reconcile processor (tasks_ready sweep + stale direct-ID sweep)"
```

---

## Task 6: Wire up the queue, worker, and cron schedule

**Files:**

- Modify: `server/workers/index.ts`
- Modify: `server/workers/lib/cron-scheduler.ts`

**Interfaces:**

- Consumes: `processSerpReconcile` (Task 5); `queues.serpReconcile` (already exists in `server/workers/queues.ts`, unmodified).
- Produces: `scheduleSerpReconcile(): Promise<CronSchedule>` exported from `cron-scheduler.ts`; a registered `serp-reconcile` BullMQ worker in `startWorkers()`.

- [ ] **Step 1: Add the cron schedule function**

In `server/workers/lib/cron-scheduler.ts`, add the cron expression constant near the top (after `DAILY_SEARCH_VOLUME_CRON`, around line 13):

```typescript
const SERP_RECONCILE_CRON = "*/30 * * * *";
```

Add the schedule function, following the exact structure of `scheduleDailySerpTracking` (single global job, no per-project fan-out) — place it right after `scheduleDailySerpTracking` (after its closing `}` around line 71):

```typescript
/**
 * Fallback import sweep for tasks DataForSEO completed but never
 * successfully postbacked. Every 30 minutes.
 */
export async function scheduleSerpReconcile() {
  console.log("[Cron] Setting up SERP reconcile schedule (every 30 minutes)");

  const cron = new Cron(SERP_RECONCILE_CRON, async () => {
    console.log("[Cron] SERP reconcile trigger fired");
    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName: "serp-reconcile",
      cronExpression: SERP_RECONCILE_CRON,
      triggeredBy: "thirty-minute-cron",
      status: "running",
    });

    try {
      const jobId = `serp-reconcile-cron-${Date.now()}`;
      await queues.serpReconcile.add(
        jobId,
        { triggeredBy: "thirty-minute-cron" },
        {
          attempts: 2,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: true,
        },
      );
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "serp-reconcile",
        cronExpression: SERP_RECONCILE_CRON,
        triggeredBy: "thirty-minute-cron",
        status: "success",
        summary: { queued: 1 },
      });
    } catch (error) {
      console.error("[Cron] Error in SERP reconcile trigger:", error);
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "failed",
        taskName: "serp-reconcile",
        cronExpression: SERP_RECONCILE_CRON,
        triggeredBy: "thirty-minute-cron",
        status: "failure",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  });

  console.log("[Cron] SERP reconcile schedule activated");
  return cron;
}
```

- [ ] **Step 2: Register the worker and cron in server/workers/index.ts**

Add the import (alongside the existing processor imports, after `processDataForSeoLocationsSync`):

```typescript
import { processSerpReconcile } from "./processors/serp-reconcile";
```

Add `scheduleSerpReconcile` to the existing `cron-scheduler` import list:

```typescript
import {
  scheduleDailyPageDiscovery,
  scheduleGscFreshnessProbe,
  scheduleWeeklyRenderingDetection,
  scheduleMonthlyCloudCwv,
  scheduleMonthlyT2Derivation,
  scheduleDailySerpTracking,
  scheduleDailySearchVolume,
  scheduleMonthlyDataForSeoLocationsSync,
  scheduleSerpReconcile,
} from "./lib/cron-scheduler";
```

Register the worker (after the existing `dataforseo-locations-sync` worker registration, around line 88):

```typescript
queueWorkers.push(createWorker("serp-reconcile", processSerpReconcile, 1));
```

Register the cron (after `dataforseoLocationsSyncCron`, around line 110):

```typescript
const serpReconcileCron = await scheduleSerpReconcile();
cronJobs.push(serpReconcileCron);
```

- [ ] **Step 3: Type-check**

Run: `npx nuxi typecheck`
Expected: no new errors.

- [ ] **Step 4: Verify no existing tests reference the old worker/cron registration list in a way that breaks**

Run: `npx vitest run server/workers`
Expected: PASS (no test currently asserts the exact worker list, but run the whole directory as a sanity check).

- [ ] **Step 5: Commit**

```bash
git add server/workers/index.ts server/workers/lib/cron-scheduler.ts
git commit -m "feat(serp): schedule reconcile sweep every 30 minutes and register its worker"
```

---

## Task 7: Admin manual trigger

**Files:**

- Create: `server/api/admin/dataforseo/reconcile.post.ts`
- Modify: `app/pages/admin/dataforseo.vue`
- Modify: `i18n/locales/en.ts`
- Modify: `i18n/locales/de.ts`
- Test: `server/api/admin/__tests__/dataforseo-reconcile.test.ts` (new)

**Interfaces:**

- Consumes: `requireAdmin` from `~~/server/utils/require-admin`; `queues.serpReconcile` from `~~/server/workers/queues`.
- Produces: `POST /api/admin/dataforseo/reconcile` — no body, returns `{ queued: true, jobId: string }`.

- [ ] **Step 1: Write the failing test**

Create `server/api/admin/__tests__/dataforseo-reconcile.test.ts`, following the exact mocking style of `server/api/admin/__tests__/dataforseo-tracked-keywords.test.ts` (mock `requireAdmin`, mock the queue):

```typescript
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdminMock = vi.fn(async () => undefined);
const addMock = vi.fn(async () => undefined);

vi.mock("~~/server/utils/require-admin", () => ({
  requireAdmin: requireAdminMock,
}));

vi.mock("~~/server/workers/queues", () => ({
  queues: { serpReconcile: { add: addMock } },
}));

describe("POST /api/admin/dataforseo/reconcile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  });

  it("requires admin and queues a manual reconcile job", async () => {
    const handler = (await import("../../dataforseo/reconcile.post")).default;

    const result = await handler({} as never);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(addMock).toHaveBeenCalledTimes(1);
    const [, jobData, jobOptions] = addMock.mock.calls[0]!;
    expect(jobData).toEqual({ triggeredBy: "admin-manual" });
    expect(jobOptions).toMatchObject({ attempts: 2, removeOnComplete: true });
    expect(result).toEqual(
      expect.objectContaining({ queued: true, jobId: expect.any(String) }),
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/api/admin/__tests__/dataforseo-reconcile.test.ts`
Expected: FAIL — module `../../dataforseo/reconcile.post` doesn't exist.

- [ ] **Step 3: Implement the endpoint**

Create `server/api/admin/dataforseo/reconcile.post.ts`, mirroring `locations-sync.post.ts` exactly:

```typescript
import { requireAdmin } from "~~/server/utils/require-admin";
import { queues } from "~~/server/workers/queues";

// Single global job (no per-project fan-out), same precedent as
// locations-sync.post.ts and the underlying 30-minute cron.
export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const jobId = `serp-reconcile-manual-${Date.now()}`;
  await queues.serpReconcile.add(
    jobId,
    { triggeredBy: "admin-manual" },
    {
      attempts: 2,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: true,
    },
  );

  return { queued: true, jobId };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/api/admin/__tests__/dataforseo-reconcile.test.ts`
Expected: PASS

- [ ] **Step 5: Add i18n labels**

In `i18n/locales/en.ts`, inside the `admin.dataforseo` block (after `spendMonth: "Spend this month",`, around line 313):

```typescript
      reconcileNow: "Reconcile now",
      reconcileSuccess: "Reconcile sweep started",
      reconcileFailed: "Could not start reconcile sweep",
```

In `i18n/locales/de.ts`, inside the matching `admin.dataforseo` block (after `spendMonth: "Ausgaben diesen Monat",`, around line 321):

```typescript
      reconcileNow: "Jetzt abgleichen",
      reconcileSuccess: "Abgleich gestartet",
      reconcileFailed: "Abgleich konnte nicht gestartet werden",
```

- [ ] **Step 6: Add the button to the admin page**

In `app/pages/admin/dataforseo.vue`, add a ref and handler alongside the existing `locationsSyncPending`/`syncLocationsAndLanguages` (around line 45-56):

```typescript
const reconcilePending = ref(false);
async function reconcileNow() {
  reconcilePending.value = true;
  try {
    await $fetch("/api/admin/dataforseo/reconcile", { method: "POST" });
    $toast.success(t("admin.dataforseo.reconcileSuccess"));
  } catch {
    $toast.error(t("admin.dataforseo.reconcileFailed"));
  } finally {
    reconcilePending.value = false;
  }
}
```

Find the template button for `syncLocationsAndLanguages` (search for `syncLocationsAndLanguages` in the `<template>` section) and add a sibling button right after it:

```html
<button :disabled="reconcilePending" @click="reconcileNow">
  {{ $t("admin.dataforseo.reconcileNow") }}
</button>
```

- [ ] **Step 7: Run the i18n parity check and full admin test directory**

Run: `npx vitest run server/api/admin/__tests__ i18n/__tests__`
Expected: PASS

- [ ] **Step 8: Manual UI check**

Start the dev server, sign in as an admin, open `/admin/dataforseo`, click "Reconcile now" (or the German label), confirm a success toast appears and (via `worker_task_events` in the admin worker-logs page, or a DB check) a `serp-reconcile` job was queued and ran.

- [ ] **Step 9: Commit**

```bash
git add server/api/admin/dataforseo/reconcile.post.ts app/pages/admin/dataforseo.vue i18n/locales/en.ts i18n/locales/de.ts server/api/admin/__tests__/dataforseo-reconcile.test.ts
git commit -m "feat(serp): add manual reconcile trigger to admin DataForSEO page"
```

---

## Task 8: Full verification pass

**Files:** none (verification only)

- [ ] **Step 1: Run the full test suite**

Run: `npx vitest run`
Expected: all tests pass except the pre-existing, unrelated `overview.test.ts` DB-connectivity failures (confirmed pre-existing in earlier work on this branch via `git stash` reproduction — not introduced by this plan).

- [ ] **Step 2: Type-check the whole project**

Run: `npx nuxi typecheck`
Expected: no new errors beyond the two pre-existing, unrelated ones already known (`PrototypeTrendChart.vue`, `daily-performance/[date].vue`).

- [ ] **Step 3: Confirm the migration chain is consistent**

Run: `cat server/db/migrations/postgres/meta/_journal.json | tail -15` and confirm the `0030_serp_task_log` entry is present, well-formed, and follows idx 29.

- [ ] **Step 4: Manual end-to-end smoke test**

Using the dev server: manually insert a `serp_task_log` row with a real (or recently-completed) DataForSEO `provider_task_id` and `enqueued_at` more than 30 minutes in the past, `retrieved_at` null. Trigger reconcile via the admin button. Confirm the row's `retrieved_at` gets set and (if the underlying task actually has a result) a `serp_rankings` row appears for the corresponding `serp_keyword_id`.

No commit for this task — it's a verification checkpoint only.
