# DataForSEO Admin Console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give admins visibility into DataForSEO spend (real cost, parsed from the
postback) and a way to pause/resume both the shared technical tracking unit and
individual projects' tracked keywords — closing the "guardrails required before
rollout" gap the provider spec flagged but never built.

**Architecture:** Reuse the existing generic `worker_task_events` audit table
(no new tables/columns/migrations) for the per-task cost log; aggregate spend
on-read via SQL `SUM`. New admin-only Nitro routes under
`server/api/admin/dataforseo/` guarded by the existing `requireAdmin` helper.
One new admin page mirroring `app/pages/admin/workers.vue`'s conventions
exactly (layout, i18n, `$toast`, pagination).

**Tech Stack:** Nuxt 4, Vue 3 `<script setup>`, TypeScript, Drizzle ORM,
Postgres, Vitest, h3/Nitro.

## Global Constraints

- **No new SQL tables, columns, or migrations.** Cost is stored in the existing
  `worker_task_events.summary` jsonb column; enable/disable uses the existing
  `serp_keywords.active` and `tracked_keywords.active` columns.
- **Admin auth:** every new admin endpoint calls `await requireAdmin(event)`
  first (`server/utils/require-admin.ts` — throws 401 if no session, 403 if
  `session.user.role !== "admin"`).
- **Audit event shape:** `recordWorkerTaskEvent` (`server/utils/worker-task-audit.ts`)
  takes `WorkerTaskAuditEvent` with `source: "cron"|"queue"|"admin"|"api"|"worker"`,
  `eventType: "scheduled"|"queued"|"started"|"completed"|"failed"`, `status:
"pending"|"running"|"success"|"failure"` — these are FIXED unions, do not
  invent new literal values.
- **i18n:** new `admin.dataforseo.*` namespace in `i18n/locales/{de,en}.ts`, de
  default, parallel de/en keys, nested like the existing `admin.workers.*` block.
- **Component tests:** this repo's Vue component/page tests are `readFileSync`
  - string/regex assertions against source — no `@vue/test-utils` mounting.
- **No automated budget hard-stop in this plan** — monitoring + manual
  enable/disable only (explicitly out of scope per the design doc).

---

## File Structure

| File                                                         | Status | Responsibility                                                         |
| ------------------------------------------------------------ | ------ | ---------------------------------------------------------------------- |
| `server/workers/lib/serp/provider.ts`                        | modify | `SerpResult.cost: number` field                                        |
| `server/workers/lib/serp/dataforseo.ts`                      | modify | `parseSerpPayload` reads `task.cost`                                   |
| `server/api/serp/postback/[secret].post.ts`                  | modify | record a `worker_task_events` audit row with cost after the data write |
| `server/workers/processors/__tests__/serp-enqueue.test.ts`   | create | regression-lock: daily-cron path skips inactive `serp_keywords`        |
| `server/utils/dataforseo-admin.ts`                           | create | pure/DB helpers: spend aggregation, keyword list, task list            |
| `server/api/admin/dataforseo/spend.get.ts`                   | create | spend summary + trend                                                  |
| `server/api/admin/dataforseo/keywords.get.ts`                | create | technical-unit list + cost-to-date                                     |
| `server/api/admin/dataforseo/keywords/[id].patch.ts`         | create | toggle `serp_keywords.active`                                          |
| `server/api/admin/dataforseo/keywords/[id]/tasks.get.ts`     | create | per-unit task audit log                                                |
| `server/api/admin/dataforseo/tracked-keywords.get.ts`        | create | `tracked_keywords` referencing one unit                                |
| `server/api/admin/dataforseo/tracked-keywords/[id].patch.ts` | create | toggle `tracked_keywords.active`                                       |
| `i18n/locales/de.ts`, `i18n/locales/en.ts`                   | modify | `admin.dataforseo.*` namespace                                         |
| `app/components/admin/AdminSidebar.vue`                      | modify | add nav entry                                                          |
| `app/pages/admin/dataforseo.vue`                             | create | the admin page                                                         |

---

### Task 1: Parse real cost from the DataForSEO postback

**Files:**

- Modify: `server/workers/lib/serp/provider.ts:28-34` (`SerpResult` type)
- Modify: `server/workers/lib/serp/dataforseo.ts:76-105` (`parseSerpPayload`)
- Test: `server/workers/lib/serp/__tests__/dataforseo.test.ts`

**Interfaces:**

- Produces: `SerpResult.cost: number` (0 when the field is absent — never
  throws) — consumed by Task 2 (postback handler writes it into the audit event).

- [ ] **Step 1: Write the failing test**

Add to `server/workers/lib/serp/__tests__/dataforseo.test.ts` (mirror the
existing `parseSerpPayload` test's fixture shape — it already has a task with
`id: "task-123"`, `tag: "run-abc:42"` around line 20; add `cost` to that same
fixture object and a second fixture without `cost`):

```ts
it("parses the real cost from the task response", () => {
  const payload = {
    tasks: [
      {
        id: "task-123",
        tag: "run-abc:42",
        cost: 0.006,
        result: [{ items: [] }],
      },
    ],
  };
  const result = parseSerpPayload(payload);
  expect(result.cost).toBe(0.006);
});

it("defaults cost to 0 when the field is absent", () => {
  const payload = {
    tasks: [{ id: "task-123", tag: "run-abc:42", result: [{ items: [] }] }],
  };
  const result = parseSerpPayload(payload);
  expect(result.cost).toBe(0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/workers/lib/serp/__tests__/dataforseo.test.ts`
Expected: FAIL — `result.cost` is `undefined`, not `0.006`/`0`.

- [ ] **Step 3: Write minimal implementation**

In `server/workers/lib/serp/provider.ts`, add to `SerpResult`:

```ts
export type SerpResult = {
  tag: string;
  items: SerpResultItem[];
  features: SerpFeatureFlag[];
  resultCount: number;
  providerTaskId: string | null;
  /** actual DataForSEO charge for this task, in USD; 0 if the field is absent. */
  cost: number;
};
```

In `server/workers/lib/serp/dataforseo.ts`, inside `parseSerpPayload`, add the
`cost` field to the returned object (using the existing `asNumberOrNull`
helper, defaulting null to 0):

```ts
return {
  tag,
  items,
  features: [...features].sort(),
  resultCount: items.length,
  providerTaskId,
  cost: asNumberOrNull(task?.cost) ?? 0,
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/workers/lib/serp/__tests__/dataforseo.test.ts`
Expected: PASS, full file's existing tests still pass (confirms no breakage of
the `parseSerpPayload`/`parseVolumePayload` sibling logic).

- [ ] **Step 5: Commit**

```bash
git add server/workers/lib/serp/provider.ts server/workers/lib/serp/dataforseo.ts server/workers/lib/serp/__tests__/dataforseo.test.ts
git commit -m "feat(dataforseo): parse real per-task cost from postback"
```

---

### Task 2: Record a cost audit event on postback

**Files:**

- Modify: `server/api/serp/postback/[secret].post.ts`
- Test: `server/api/serp/postback/__tests__/cost-audit.test.ts` (create)

**Interfaces:**

- Consumes: `SerpResult.cost` (Task 1), `recordWorkerTaskEvent`
  (`server/utils/worker-task-audit.ts:87`, signature `(event:
WorkerTaskAuditEvent, dependencies?) => Promise<boolean>`).
- Produces: a `worker_task_events` row per postback with `summary: {
serpKeywordId, cost, resultCount, providerTaskId }` — this is the row Task 4
  (spend aggregation) and Task 6 (per-unit task log) read from.

- [ ] **Step 1: Write the failing test**

Create `server/api/serp/postback/__tests__/cost-audit.test.ts`. This repo's DB-
touching endpoint tests are integration-style (see the existing pattern in
`server/api/admin/__tests__/worker-task-events.test.ts` — read it first to
confirm the exact mocking/DB-access convention used for endpoint tests in this
repo, then follow it). Write a test asserting: after calling the postback
handler with a payload containing `cost: 0.006` and a resolvable tag, a
`worker_task_events` row exists with `source: "api"`, `eventType: "completed"`,
`taskName: "serp-fetch"`, `status: "success"`, and `summary.cost === 0.006`.

If the existing `worker-task-events.test.ts` pattern requires a live test DB
that isn't available in this sandbox, write the test anyway (following the
established convention) and note in your report whether it ran or was
DB-skipped — do NOT skip writing it.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/api/serp/postback/__tests__/cost-audit.test.ts`
Expected: FAIL — no audit row is written yet.

- [ ] **Step 3: Write minimal implementation**

In `server/api/serp/postback/[secret].post.ts`, add the import:

```ts
import { recordWorkerTaskEvent } from "#server/utils/worker-task-audit";
```

After the existing `serpKeywords` `lastMeasuredAt` update and BEFORE the
`trackingProjects`/SSE fan-out block, insert:

```ts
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
```

This lands after the data write (matching the existing ordering discipline for
this handler: write data, then side-effects) and before the SSE publish, so a
failed audit write (best-effort, `recordWorkerTaskEvent` swallows its own
errors and returns `false`) never blocks the postback response.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/api/serp/postback/__tests__/cost-audit.test.ts`
Expected: PASS (or documented DB-skip per Step 1's note).

- [ ] **Step 5: Commit**

```bash
git add "server/api/serp/postback/[secret].post.ts" server/api/serp/postback/__tests__/cost-audit.test.ts
git commit -m "feat(dataforseo): record a cost audit event on every postback"
```

---

### Task 3: Lock in the daily-cron active-flag skip (regression guard)

**Files:**

- Test: `server/workers/processors/__tests__/serp-enqueue.test.ts` (create)

**Interfaces:**

- Consumes: `processSerpEnqueue` (`server/workers/processors/serp-enqueue.ts`,
  already exports this — no production code change in this task).

**Context:** reading `server/workers/processors/serp-enqueue.ts` confirms the
daily-cron path (no explicit `serpKeywordIds` in the job data) already does
`.where(eq(serpKeywords.active, true))` — pausing a unit via the admin toggle
(Task 5) already stops it from being enqueued. This task only adds a test that
locks this in, since it's the entire point of the "enable/disable" feature and
must never silently regress.

- [ ] **Step 1: Write the failing test**

Create `server/workers/processors/__tests__/serp-enqueue.test.ts`. Follow this
repo's pure-logic/mocked-DB test convention (check
`server/workers/lib/serp/__tests__/dataforseo.test.ts` for the style — no live
DB). Since `processSerpEnqueue` queries the DB directly via the module-level
`db` import, write this as a source-based regression guard (matching this
plan's Task 4 precedent from the prior SERP plan — `readFileSync` + assert the
daily-cron branch's where-clause includes `eq(serpKeywords.active, true)`):

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("processSerpEnqueue daily-cron active guard (regression)", () => {
  it("filters the daily-cron branch to active serp_keywords only", () => {
    const source = readFileSync(
      "server/workers/processors/serp-enqueue.ts",
      "utf8",
    );
    // The branch with no explicit ids (daily cron) must filter on active=true —
    // this is the actual cost lever behind the admin pause toggle. If this
    // string disappears, pausing a keyword in the admin UI silently stops
    // working (the daily cron would keep fetching it).
    expect(source).toContain("eq(serpKeywords.active, true)");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/workers/processors/__tests__/serp-enqueue.test.ts`
Expected: FAIL — file doesn't exist yet, or (if you find the guard is
genuinely missing after reading the actual current source) it fails because
the string isn't present. If it's missing, add
`.where(eq(serpKeywords.active, true))` to the daily-cron branch in
`server/workers/processors/serp-enqueue.ts` yourself — re-verify against the
actual current file content first, since this plan describes the code as of
plan-writing time.

- [ ] **Step 3 (only if Step 2 revealed the guard is genuinely missing): fix it**

If the guard was already present (expected — confirmed present at plan-writing
time), skip this step; the test in Step 1 passes once created.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/workers/processors/__tests__/serp-enqueue.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/workers/processors/__tests__/serp-enqueue.test.ts
git commit -m "test(dataforseo): lock in the daily-cron active-flag skip (cost-lever regression guard)"
```

---

### Task 4: Spend aggregation helper + endpoint

**Files:**

- Create: `server/utils/dataforseo-admin.ts` (this task adds `getDataForSeoSpendSummary`; Tasks 5-7 add more exports to the same file)
- Create: `server/api/admin/dataforseo/spend.get.ts`
- Test: `server/utils/__tests__/dataforseo-admin-spend.test.ts`

**Interfaces:**

- Consumes: `worker_task_events` rows where `taskName = "serp-fetch"` and
  `summary->>'cost'` is present (written by Task 2).
- Produces: `getDataForSeoSpendSummary(db): Promise<{ today: number; month:
number; trend: { date: string; cost: number }[] }>` — consumed by the
  endpoint in this task and by Task 9 (frontend KPI cards + chart).

- [ ] **Step 1: Write the failing test**

Create `server/utils/__tests__/dataforseo-admin-spend.test.ts`. Extract the
pure aggregation-shaping logic (grouping/summing rows already fetched) into a
testable pure function, mirroring the `mergeRankAndClicksByDate` pattern from
the prior SERP plan (pure function operating on plain row arrays, DB query is a
thin wrapper around it):

```ts
import { describe, expect, it } from "vitest";
import { summarizeDataForSeoSpend } from "../dataforseo-admin";

describe("summarizeDataForSeoSpend", () => {
  it("sums today, month, and builds a daily trend from cost rows", () => {
    const today = new Date().toISOString().slice(0, 10);
    const rows = [
      { date: today, cost: 0.006 },
      { date: today, cost: 0.006 },
      { date: "2020-01-01", cost: 1.2 },
    ];
    const result = summarizeDataForSeoSpend(rows, today);
    expect(result.today).toBeCloseTo(0.012, 5);
    expect(result.month).toBeCloseTo(0.012, 5); // 2020-01-01 is outside "this month"
    expect(result.trend).toEqual([
      { date: "2020-01-01", cost: 1.2 },
      { date: today, cost: 0.012 },
    ]);
  });

  it("returns zeros for an empty row set", () => {
    const result = summarizeDataForSeoSpend([], "2026-07-18");
    expect(result).toEqual({ today: 0, month: 0, trend: [] });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/__tests__/dataforseo-admin-spend.test.ts`
Expected: FAIL — `dataforseo-admin.ts` doesn't exist.

- [ ] **Step 3: Write minimal implementation**

Create `server/utils/dataforseo-admin.ts`:

```ts
import { and, desc, eq, gte } from "drizzle-orm";

import { db, schema } from "~~/server/db";

export type SpendRow = { date: string; cost: number };

export type DataForSeoSpendSummary = {
  today: number;
  month: number;
  trend: SpendRow[];
};

/** Pure: groups/sums already-fetched cost rows by day. `nowDate` = "YYYY-MM-DD". */
export function summarizeDataForSeoSpend(
  rows: readonly { date: string; cost: number }[],
  nowDate: string,
): DataForSeoSpendSummary {
  const monthPrefix = nowDate.slice(0, 7); // "YYYY-MM"
  const byDate = new Map<string, number>();
  for (const row of rows) {
    byDate.set(row.date, (byDate.get(row.date) ?? 0) + row.cost);
  }

  const trend: SpendRow[] = [...byDate.entries()]
    .map(([date, cost]) => ({ date, cost }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const today = byDate.get(nowDate) ?? 0;
  const month = trend
    .filter((r) => r.date.startsWith(monthPrefix))
    .reduce((sum, r) => sum + r.cost, 0);

  return { today, month, trend };
}

/**
 * Reads the last 90 days of serp-fetch cost events and aggregates them.
 * `worker_task_events.createdAt` is the fetch timestamp; `summary.cost` is the
 * per-task USD charge (Task 1/2). Rows without a numeric cost are skipped.
 */
export async function getDataForSeoSpendSummary(): Promise<DataForSeoSpendSummary> {
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - 90);

  const rows = await db
    .select({
      createdAt: schema.workerTaskEvents.createdAt,
      summary: schema.workerTaskEvents.summary,
    })
    .from(schema.workerTaskEvents)
    .where(
      and(
        eq(schema.workerTaskEvents.taskName, "serp-fetch"),
        gte(schema.workerTaskEvents.createdAt, since),
      ),
    )
    .orderBy(desc(schema.workerTaskEvents.createdAt));

  const costRows: { date: string; cost: number }[] = [];
  for (const row of rows) {
    const summary = row.summary as { cost?: unknown } | null;
    const cost = typeof summary?.cost === "number" ? summary.cost : null;
    if (cost === null) continue;
    costRows.push({
      date: row.createdAt.toISOString().slice(0, 10),
      cost,
    });
  }

  return summarizeDataForSeoSpend(
    costRows,
    new Date().toISOString().slice(0, 10),
  );
}
```

Create `server/api/admin/dataforseo/spend.get.ts`:

```ts
import { requireAdmin } from "~~/server/utils/require-admin";
import { getDataForSeoSpendSummary } from "~~/server/utils/dataforseo-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  return getDataForSeoSpendSummary();
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/utils/__tests__/dataforseo-admin-spend.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/utils/dataforseo-admin.ts server/api/admin/dataforseo/spend.get.ts server/utils/__tests__/dataforseo-admin-spend.test.ts
git commit -m "feat(admin): add DataForSEO spend summary endpoint"
```

---

### Task 5: Technical-unit list + active toggle

**Files:**

- Modify: `server/utils/dataforseo-admin.ts` (add `listDataForSeoKeywords`, `setSerpKeywordActive`)
- Create: `server/api/admin/dataforseo/keywords.get.ts`
- Create: `server/api/admin/dataforseo/keywords/[id].patch.ts`
- Test: `server/utils/__tests__/dataforseo-admin-keywords.test.ts`

**Interfaces:**

- Consumes: `serp_keywords`, `tracked_keywords`, `worker_task_events` tables.
- Produces: `listDataForSeoKeywords(): Promise<DataForSeoKeywordRow[]>` where
  `DataForSeoKeywordRow = { id: number; keyword: string; locationCode: number;
languageCode: string; device: string; active: boolean; lastMeasuredAt: string
| null; costToDate: number; trackedByCount: number }`; `setSerpKeywordActive(id:
number, active: boolean): Promise<boolean>` (returns whether a row was
  updated) — both consumed by the two endpoints in this task and by Task 9
  (frontend table).

- [ ] **Step 1: Write the failing test**

Create `server/utils/__tests__/dataforseo-admin-keywords.test.ts`. Extract the
per-unit cost-summing into a pure function (same pattern as Task 4):

```ts
import { describe, expect, it } from "vitest";
import { sumCostBySerpKeywordId } from "../dataforseo-admin";

describe("sumCostBySerpKeywordId", () => {
  it("sums cost per unit from raw event summaries", () => {
    const rows = [
      { summary: { serpKeywordId: 1, cost: 0.006 } },
      { summary: { serpKeywordId: 1, cost: 0.006 } },
      { summary: { serpKeywordId: 2, cost: 0.01 } },
      { summary: { serpKeywordId: 3 } }, // no cost field — skipped
      { summary: null },
    ];
    const result = sumCostBySerpKeywordId(rows);
    expect(result.get(1)).toBeCloseTo(0.012, 5);
    expect(result.get(2)).toBeCloseTo(0.01, 5);
    expect(result.has(3)).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/__tests__/dataforseo-admin-keywords.test.ts`
Expected: FAIL — `sumCostBySerpKeywordId` not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `server/utils/dataforseo-admin.ts` (also add `serpKeywords`,
`trackedKeywords`, `count`, `eq`, `sql` imports as needed):

```ts
import { and, count, desc, eq, gte, sql } from "drizzle-orm";
import { serpKeywords, trackedKeywords } from "~~/server/db/schema.postgres";

export function sumCostBySerpKeywordId(
  rows: readonly { summary: unknown }[],
): Map<number, number> {
  const totals = new Map<number, number>();
  for (const row of rows) {
    const summary = row.summary as {
      serpKeywordId?: unknown;
      cost?: unknown;
    } | null;
    const id =
      typeof summary?.serpKeywordId === "number" ? summary.serpKeywordId : null;
    const cost = typeof summary?.cost === "number" ? summary.cost : null;
    if (id === null || cost === null) continue;
    totals.set(id, (totals.get(id) ?? 0) + cost);
  }
  return totals;
}

export type DataForSeoKeywordRow = {
  id: number;
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: string;
  active: boolean;
  lastMeasuredAt: string | null;
  costToDate: number;
  trackedByCount: number;
};

export async function listDataForSeoKeywords(): Promise<
  DataForSeoKeywordRow[]
> {
  const units = await db
    .select()
    .from(serpKeywords)
    .orderBy(desc(serpKeywords.lastMeasuredAt));
  if (units.length === 0) return [];

  const trackedCounts = await db
    .select({
      serpKeywordId: trackedKeywords.serpKeywordId,
      trackedByCount: count(trackedKeywords.id),
    })
    .from(trackedKeywords)
    .groupBy(trackedKeywords.serpKeywordId);
  const trackedCountById = new Map(
    trackedCounts.map((r) => [r.serpKeywordId, r.trackedByCount]),
  );

  const costRows = await db
    .select({ summary: schema.workerTaskEvents.summary })
    .from(schema.workerTaskEvents)
    .where(eq(schema.workerTaskEvents.taskName, "serp-fetch"));
  const costById = sumCostBySerpKeywordId(costRows);

  return units.map((unit) => ({
    id: unit.id,
    keyword: unit.keyword,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
    device: unit.device,
    active: unit.active,
    lastMeasuredAt: unit.lastMeasuredAt
      ? unit.lastMeasuredAt.toISOString()
      : null,
    costToDate: costById.get(unit.id) ?? 0,
    trackedByCount: trackedCountById.get(unit.id) ?? 0,
  }));
}

export async function setSerpKeywordActive(
  id: number,
  active: boolean,
): Promise<boolean> {
  const rows = await db
    .update(serpKeywords)
    .set({ active })
    .where(eq(serpKeywords.id, id))
    .returning({ id: serpKeywords.id });
  return rows.length > 0;
}
```

Create `server/api/admin/dataforseo/keywords.get.ts`:

```ts
import { requireAdmin } from "~~/server/utils/require-admin";
import { listDataForSeoKeywords } from "~~/server/utils/dataforseo-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  return { keywords: await listDataForSeoKeywords() };
});
```

Create `server/api/admin/dataforseo/keywords/[id].patch.ts`:

```ts
import { requireAdmin } from "~~/server/utils/require-admin";
import { setSerpKeywordActive } from "~~/server/utils/dataforseo-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const id = Number(getRouterParam(event, "id"));
  if (!Number.isFinite(id)) throw createError({ statusCode: 400 });

  const body = await readBody<{ active: boolean }>(event);
  if (typeof body?.active !== "boolean") {
    throw createError({ statusCode: 400, message: "active must be boolean" });
  }

  const updated = await setSerpKeywordActive(id, body.active);
  if (!updated) throw createError({ statusCode: 404 });

  return { ok: true };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/utils/__tests__/dataforseo-admin-keywords.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/utils/dataforseo-admin.ts server/api/admin/dataforseo/keywords.get.ts "server/api/admin/dataforseo/keywords/[id].patch.ts" server/utils/__tests__/dataforseo-admin-keywords.test.ts
git commit -m "feat(admin): list DataForSEO technical units + pause/resume toggle"
```

---

### Task 6: Per-unit task audit log

**Files:**

- Create: `server/api/admin/dataforseo/keywords/[id]/tasks.get.ts`
- Test: `server/api/admin/__tests__/dataforseo-keywords-tasks.test.ts`

**Interfaces:**

- Consumes: `worker_task_events` (filtered by `summary->>'serpKeywordId'`).
- Produces: `{ rows: {id, createdAt, status, cost, resultCount,
providerTaskId}[], page, pageSize }` — paginated, mirrors
  `worker-task-events.get.ts`'s response shape exactly, consumed by Task 9's
  drill-down panel.

- [ ] **Step 1: Write the failing test**

Create `server/api/admin/__tests__/dataforseo-keywords-tasks.test.ts`. Follow
the exact convention of `server/api/admin/__tests__/worker-task-events.test.ts`
(read it first) for how this repo tests admin GET endpoints — mirror its
mocking/DB setup pattern precisely rather than inventing a new one.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/api/admin/__tests__/dataforseo-keywords-tasks.test.ts`
Expected: FAIL — endpoint doesn't exist.

- [ ] **Step 3: Write minimal implementation**

Create `server/api/admin/dataforseo/keywords/[id]/tasks.get.ts`:

```ts
import { desc, eq, sql } from "drizzle-orm";

import { db, schema } from "~~/server/db";
import { requireAdmin } from "~~/server/utils/require-admin";

function normalizeDate(value: Date | number | string | null) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  if (typeof value === "string") return new Date(value).toISOString();
  return null;
}

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const id = Number(getRouterParam(event, "id"));
  if (!Number.isFinite(id)) throw createError({ statusCode: 400 });

  const query = getQuery(event);
  const page = Math.max(1, Number(query.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 50)));

  const rows = await db
    .select()
    .from(schema.workerTaskEvents)
    .where(
      eq(sql`(${schema.workerTaskEvents.summary}->>'serpKeywordId')::int`, id),
    )
    .orderBy(desc(schema.workerTaskEvents.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    rows: rows.map((row) => {
      const summary = row.summary as {
        cost?: number;
        resultCount?: number;
        providerTaskId?: string | null;
      } | null;
      return {
        id: row.id,
        createdAt: normalizeDate(row.createdAt),
        status: row.status,
        cost: summary?.cost ?? null,
        resultCount: summary?.resultCount ?? null,
        providerTaskId: summary?.providerTaskId ?? null,
      };
    }),
    page,
    pageSize,
  };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/api/admin/__tests__/dataforseo-keywords-tasks.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add "server/api/admin/dataforseo/keywords/[id]/tasks.get.ts" server/api/admin/__tests__/dataforseo-keywords-tasks.test.ts
git commit -m "feat(admin): add per-unit DataForSEO task audit log endpoint"
```

---

### Task 7: Tracked-keywords drill-down + project-level toggle

**Files:**

- Create: `server/api/admin/dataforseo/tracked-keywords.get.ts`
- Create: `server/api/admin/dataforseo/tracked-keywords/[id].patch.ts`
- Test: `server/api/admin/__tests__/dataforseo-tracked-keywords.test.ts`

**Interfaces:**

- Consumes: `tracked_keywords` table (`projectId`, `serpKeywordId`, `keyword`,
  `active`, `cuid`), `projects` table (for a display name/domain).
- Produces: `{ trackedKeywords: {id, projectId, projectName, keyword,
active}[] }` filtered by `?serpKeywordId=`; `PATCH` toggles one row's
  `active` — consumed by Task 9's drill-down panel.

- [ ] **Step 1: Write the failing test**

Create `server/api/admin/__tests__/dataforseo-tracked-keywords.test.ts`,
mirroring the same convention as Task 6's test file.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/api/admin/__tests__/dataforseo-tracked-keywords.test.ts`
Expected: FAIL — endpoints don't exist.

- [ ] **Step 3: Write minimal implementation**

Create `server/api/admin/dataforseo/tracked-keywords.get.ts`:

```ts
import { eq } from "drizzle-orm";

import { db } from "~~/server/db";
import { projects, trackedKeywords } from "~~/server/db/schema.postgres";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const query = getQuery(event);
  const serpKeywordId = Number(query.serpKeywordId);
  if (!Number.isFinite(serpKeywordId)) {
    throw createError({ statusCode: 400, message: "serpKeywordId required" });
  }

  const rows = await db
    .select({
      id: trackedKeywords.id,
      cuid: trackedKeywords.cuid,
      projectId: trackedKeywords.projectId,
      projectName: projects.rootUrl,
      keyword: trackedKeywords.keyword,
      active: trackedKeywords.active,
    })
    .from(trackedKeywords)
    .innerJoin(projects, eq(trackedKeywords.projectId, projects.id))
    .where(eq(trackedKeywords.serpKeywordId, serpKeywordId));

  return { trackedKeywords: rows };
});
```

Create `server/api/admin/dataforseo/tracked-keywords/[id].patch.ts`:

```ts
import { eq } from "drizzle-orm";

import { db } from "~~/server/db";
import { trackedKeywords } from "~~/server/db/schema.postgres";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const id = Number(getRouterParam(event, "id"));
  if (!Number.isFinite(id)) throw createError({ statusCode: 400 });

  const body = await readBody<{ active: boolean }>(event);
  if (typeof body?.active !== "boolean") {
    throw createError({ statusCode: 400, message: "active must be boolean" });
  }

  const rows = await db
    .update(trackedKeywords)
    .set({ active: body.active })
    .where(eq(trackedKeywords.id, id))
    .returning({ id: trackedKeywords.id });
  if (rows.length === 0) throw createError({ statusCode: 404 });

  return { ok: true };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/api/admin/__tests__/dataforseo-tracked-keywords.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/api/admin/dataforseo/tracked-keywords.get.ts "server/api/admin/dataforseo/tracked-keywords/[id].patch.ts" server/api/admin/__tests__/dataforseo-tracked-keywords.test.ts
git commit -m "feat(admin): add tracked-keywords drill-down + project-level toggle"
```

---

### Task 8: i18n — `admin.dataforseo` namespace

**Files:**

- Modify: `i18n/locales/de.ts`
- Modify: `i18n/locales/en.ts`
- Test: `i18n/__tests__/admin-dataforseo-namespace.test.ts`

**Interfaces:**

- Produces: `admin.dataforseo.*` keys consumed by Task 9's page template.

- [ ] **Step 1: Write the failing test**

Create `i18n/__tests__/admin-dataforseo-namespace.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

describe("admin.dataforseo i18n namespace", () => {
  it("has parallel keys in de and en", () => {
    expect(de.admin.dataforseo).toBeDefined();
    expect(en.admin.dataforseo).toBeDefined();
    expect(Object.keys(de.admin.dataforseo).sort()).toEqual(
      Object.keys(en.admin.dataforseo).sort(),
    );
    expect(Object.keys(de.admin.dataforseo.cols).sort()).toEqual(
      Object.keys(en.admin.dataforseo.cols).sort(),
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run i18n/__tests__/admin-dataforseo-namespace.test.ts`
Expected: FAIL — `de.admin.dataforseo` undefined.

- [ ] **Step 3: Write minimal implementation**

Add to the `admin` object in `i18n/locales/de.ts` (as a sibling of the existing
`admin.workers` block):

```ts
    dataforseo: {
      title: "DataForSEO",
      description: "Ausgaben-Monitoring und Keyword-Freigabe für DataForSEO",
      heading: "DataForSEO",
      subheading: "Ausgaben und getrackte Keyword-Einheiten im Blick behalten.",
      spendToday: "Ausgaben heute",
      spendMonth: "Ausgaben diesen Monat",
      cols: {
        keyword: "Keyword",
        location: "Standort",
        device: "Gerät",
        active: "Aktiv",
        lastMeasured: "Zuletzt gemessen",
        costToDate: "Kosten bis heute",
        trackedBy: "Projekte",
      },
      pause: "Pausieren",
      resume: "Fortsetzen",
      pauseSuccess: "Keyword-Einheit pausiert",
      resumeSuccess: "Keyword-Einheit fortgesetzt",
      toggleFailed: "Aktion fehlgeschlagen",
      empty: "Keine DataForSEO-Keywords gefunden.",
      drilldown: {
        heading: "Projekte, die dieses Keyword verfolgen",
        tasksHeading: "Task-Verlauf",
        noTasks: "Noch keine Messungen für diese Einheit.",
      },
    },
```

Add the parallel English block to `i18n/locales/en.ts`:

```ts
    dataforseo: {
      title: "DataForSEO",
      description: "Spend monitoring and keyword enable/disable for DataForSEO",
      heading: "DataForSEO",
      subheading: "Keep an eye on spend and tracked keyword units.",
      spendToday: "Spend today",
      spendMonth: "Spend this month",
      cols: {
        keyword: "Keyword",
        location: "Location",
        device: "Device",
        active: "Active",
        lastMeasured: "Last measured",
        costToDate: "Cost to date",
        trackedBy: "Projects",
      },
      pause: "Pause",
      resume: "Resume",
      pauseSuccess: "Keyword unit paused",
      resumeSuccess: "Keyword unit resumed",
      toggleFailed: "Action failed",
      empty: "No DataForSEO keywords found.",
      drilldown: {
        heading: "Projects tracking this keyword",
        tasksHeading: "Task history",
        noTasks: "No measurements for this unit yet.",
      },
    },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run i18n/__tests__/admin-dataforseo-namespace.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add i18n/locales/de.ts i18n/locales/en.ts i18n/__tests__/admin-dataforseo-namespace.test.ts
git commit -m "feat(i18n): add admin.dataforseo namespace"
```

---

### Task 9: Admin page + sidebar nav entry

**Files:**

- Modify: `app/components/admin/AdminSidebar.vue`
- Create: `app/pages/admin/dataforseo.vue`
- Test: `app/pages/admin-dataforseo.test.ts`

**Interfaces:**

- Consumes: `GET /api/admin/dataforseo/spend`, `GET
/api/admin/dataforseo/keywords`, `PATCH
/api/admin/dataforseo/keywords/{id}`, `GET
/api/admin/dataforseo/tracked-keywords?serpKeywordId=`, `PATCH
/api/admin/dataforseo/tracked-keywords/{id}`, `GET
/api/admin/dataforseo/keywords/{id}/tasks` (Tasks 4-7).
- Produces: nothing consumed by later tasks (terminal page).

- [ ] **Step 1: Write the failing test**

Create `app/pages/admin-dataforseo.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("admin DataForSEO page", () => {
  it("uses the admin layout and middleware", () => {
    const source = readFileSync("app/pages/admin/dataforseo.vue", "utf8");
    expect(source).toContain('layout: "admin"');
    expect(source).toContain('middleware: "admin"');
  });

  it("fetches spend and keyword data and can toggle active state", () => {
    const source = readFileSync("app/pages/admin/dataforseo.vue", "utf8");
    expect(source).toContain("/api/admin/dataforseo/spend");
    expect(source).toContain("/api/admin/dataforseo/keywords");
    expect(source).toContain('method: "PATCH"');
  });
});

describe("AdminSidebar DataForSEO nav entry", () => {
  it("links to /admin/dataforseo", () => {
    const source = readFileSync(
      "app/components/admin/AdminSidebar.vue",
      "utf8",
    );
    expect(source).toContain('localePath("/admin/dataforseo")');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/pages/admin-dataforseo.test.ts`
Expected: FAIL — page doesn't exist, sidebar has no entry.

- [ ] **Step 3: Write minimal implementation**

In `app/components/admin/AdminSidebar.vue`, add to the `items` computed array
(after the `workers` entry):

```ts
  {
    to: localePath("/admin/dataforseo"),
    label: t("admin.nav.dataforseo"),
    icon: "lucide:banknote",
  },
```

Add the matching nav label to both `i18n/locales/de.ts` and `en.ts`'s
`admin.nav` block (`dataforseo: "DataForSEO"` — identical in both locales,
it's a proper noun).

Create `app/pages/admin/dataforseo.vue`:

```vue
<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.dataforseo.title",
  description: "admin.dataforseo.description",
});

type SpendSummary = {
  today: number;
  month: number;
  trend: { date: string; cost: number }[];
};

type KeywordRow = {
  id: number;
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: string;
  active: boolean;
  lastMeasuredAt: string | null;
  costToDate: number;
  trackedByCount: number;
};

type TrackedKeywordRow = {
  id: number;
  cuid: string;
  projectId: number;
  projectName: string;
  keyword: string;
  active: boolean;
};

type TaskRow = {
  id: number;
  createdAt: string | null;
  status: string;
  cost: number | null;
  resultCount: number | null;
  providerTaskId: string | null;
};

const { $toast } = useNuxtApp();
const { t } = useI18n();

const { data: spend } = await useAsyncData("admin-dataforseo-spend", () =>
  $fetch<SpendSummary>("/api/admin/dataforseo/spend"),
);

const { data: keywordsData, refresh: refreshKeywords } = await useAsyncData(
  "admin-dataforseo-keywords",
  () => $fetch<{ keywords: KeywordRow[] }>("/api/admin/dataforseo/keywords"),
);

const selectedUnitId = ref<number | null>(null);
const drilldownKey = computed(() =>
  selectedUnitId.value
    ? `admin-dataforseo-drilldown:${selectedUnitId.value}`
    : null,
);
const { data: trackedKeywords, refresh: refreshTracked } = await useAsyncData(
  "admin-dataforseo-tracked",
  async () => {
    if (!selectedUnitId.value)
      return { trackedKeywords: [] as TrackedKeywordRow[] };
    return $fetch<{ trackedKeywords: TrackedKeywordRow[] }>(
      "/api/admin/dataforseo/tracked-keywords",
      { query: { serpKeywordId: selectedUnitId.value } },
    );
  },
  { watch: [selectedUnitId] },
);
const { data: tasksData, refresh: refreshTasks } = await useAsyncData(
  "admin-dataforseo-tasks",
  async () => {
    if (!selectedUnitId.value) return { rows: [] as TaskRow[] };
    return $fetch<{ rows: TaskRow[] }>(
      `/api/admin/dataforseo/keywords/${selectedUnitId.value}/tasks`,
    );
  },
  { watch: [selectedUnitId] },
);

function selectUnit(id: number) {
  selectedUnitId.value = selectedUnitId.value === id ? null : id;
}

async function toggleKeyword(row: KeywordRow) {
  try {
    await $fetch(`/api/admin/dataforseo/keywords/${row.id}`, {
      method: "PATCH",
      body: { active: !row.active },
    });
    $toast.success(
      row.active
        ? t("admin.dataforseo.pauseSuccess")
        : t("admin.dataforseo.resumeSuccess"),
    );
    await refreshKeywords();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    $toast.error(t("admin.dataforseo.toggleFailed"), { description: message });
  }
}

async function toggleTracked(row: TrackedKeywordRow) {
  try {
    await $fetch(`/api/admin/dataforseo/tracked-keywords/${row.id}`, {
      method: "PATCH",
      body: { active: !row.active },
    });
    await refreshTracked();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    $toast.error(t("admin.dataforseo.toggleFailed"), { description: message });
  }
}
</script>

<template>
  <div class="space-y-6">
    <div>
      <h1 class="text-lg font-semibold">
        {{ $t("admin.dataforseo.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground">
        {{ $t("admin.dataforseo.subheading") }}
      </p>
    </div>

    <div
      class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-4"
    >
      <AppMetricCard
        :label="$t('admin.dataforseo.spendToday')"
        :value="`$${(spend?.today ?? 0).toFixed(3)}`"
      />
      <AppMetricCard
        :label="$t('admin.dataforseo.spendMonth')"
        :value="`$${(spend?.month ?? 0).toFixed(2)}`"
      />
    </div>

    <div class="overflow-hidden rounded-md border border-border">
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-left text-xs text-muted-foreground"
          >
            <th class="px-3 py-2">{{ $t("admin.dataforseo.cols.keyword") }}</th>
            <th class="px-3 py-2">
              {{ $t("admin.dataforseo.cols.location") }}
            </th>
            <th class="px-3 py-2">{{ $t("admin.dataforseo.cols.device") }}</th>
            <th class="px-3 py-2">
              {{ $t("admin.dataforseo.cols.costToDate") }}
            </th>
            <th class="px-3 py-2">
              {{ $t("admin.dataforseo.cols.lastMeasured") }}
            </th>
            <th class="px-3 py-2">
              {{ $t("admin.dataforseo.cols.trackedBy") }}
            </th>
            <th class="px-3 py-2">{{ $t("admin.dataforseo.cols.active") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in keywordsData?.keywords ?? []"
            :key="row.id"
            class="cursor-pointer border-b border-border last:border-0 hover:bg-secondary"
            @click="selectUnit(row.id)"
          >
            <td class="px-3 py-2">{{ row.keyword }}</td>
            <td class="px-3 py-2">
              {{ row.locationCode }} · {{ row.languageCode }}
            </td>
            <td class="px-3 py-2">{{ row.device }}</td>
            <td class="tnum px-3 py-2">${{ row.costToDate.toFixed(3) }}</td>
            <td class="px-3 py-2">{{ row.lastMeasuredAt ?? "—" }}</td>
            <td class="tnum px-3 py-2">{{ row.trackedByCount }}</td>
            <td class="px-3 py-2">
              <Button
                size="sm"
                variant="outline"
                @click.stop="toggleKeyword(row)"
              >
                {{
                  row.active
                    ? $t("admin.dataforseo.pause")
                    : $t("admin.dataforseo.resume")
                }}
              </Button>
            </td>
          </tr>
        </tbody>
      </table>
      <p
        v-if="(keywordsData?.keywords ?? []).length === 0"
        class="px-3 py-6 text-sm text-muted-foreground"
      >
        {{ $t("admin.dataforseo.empty") }}
      </p>
    </div>

    <div
      v-if="selectedUnitId"
      class="space-y-4 rounded-md border border-border p-4"
    >
      <div>
        <h2 class="text-sm font-semibold">
          {{ $t("admin.dataforseo.drilldown.heading") }}
        </h2>
        <ul class="mt-2 divide-y divide-border">
          <li
            v-for="row in trackedKeywords?.trackedKeywords ?? []"
            :key="row.id"
            class="flex items-center justify-between py-2 text-sm"
          >
            <span>{{ row.projectName }} — {{ row.keyword }}</span>
            <Button size="sm" variant="outline" @click="toggleTracked(row)">
              {{
                row.active
                  ? $t("admin.dataforseo.pause")
                  : $t("admin.dataforseo.resume")
              }}
            </Button>
          </li>
        </ul>
      </div>

      <div>
        <h2 class="text-sm font-semibold">
          {{ $t("admin.dataforseo.drilldown.tasksHeading") }}
        </h2>
        <ul class="mt-2 divide-y divide-border">
          <li
            v-for="row in tasksData?.rows ?? []"
            :key="row.id"
            class="py-2 text-sm"
          >
            {{ row.createdAt }} · {{ row.status }} · ${{
              (row.cost ?? 0).toFixed(3)
            }}
          </li>
        </ul>
        <p
          v-if="(tasksData?.rows ?? []).length === 0"
          class="text-sm text-muted-foreground"
        >
          {{ $t("admin.dataforseo.drilldown.noTasks") }}
        </p>
      </div>
    </div>
  </div>
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/pages/admin-dataforseo.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/components/admin/AdminSidebar.vue app/pages/admin/dataforseo.vue app/pages/admin-dataforseo.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(admin): add DataForSEO admin page (spend, keyword list, drill-down)"
```

---

## Final verification (run once, after Task 9)

```bash
npx vitest run
npx nuxi typecheck
```

Expected: full test suite green (or documented DB-skips per Task 2/6/7's
notes), no new typecheck errors versus the established baseline (2
pre-existing unrelated errors: `PrototypeTrendChart.vue`,
`daily-performance/[date].vue`).

---

## Self-Review Notes

- **Spec coverage:** real-cost parsing (Task 1), audit log reuse (Task 2), the
  cost-lever regression guard (Task 3), spend aggregation (Task 4),
  technical-unit list + toggle (Task 5), per-unit task log (Task 6),
  project-level drill-down + toggle (Task 7), i18n (Task 8), and the page
  itself (Task 9) — every element of the design doc is covered. No automated
  budget hard-stop, per the design doc's explicit "out of scope."
- **No new tables/migrations** — verified every task reads/writes only
  existing columns (`worker_task_events.summary` jsonb, `serp_keywords.active`,
  `tracked_keywords.active`).
- **Type consistency:** `DataForSeoKeywordRow`, `TrackedKeywordRow`, `TaskRow`
  field names match exactly between the server helpers (Tasks 4-7) and the
  frontend page (Task 9) that consumes them.
- **Placeholder scan:** every step has runnable code and an exact test
  command; Tasks 2, 6, 7 explicitly instruct reading the sibling admin-test
  convention first rather than guessing it, since this repo's DB-touching
  endpoint test pattern wasn't independently re-derived for every endpoint —
  it's specified once (Task 2) and referenced by the later tasks to avoid
  repetition.
