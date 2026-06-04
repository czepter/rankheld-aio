# GSC Syncs Single Property Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a project Syncs screen and API that enforce exactly one GSC property per project, load durable sync state initially, and show an unlimited persisted sync log with pagination.

**Architecture:** The page must not depend on SSE for baseline data. `/api/projects/:cuid/syncs` returns the current single-property overview, quota, backfill status, and first log page; SSE remains a debounced live invalidation signal that causes the page to refresh persisted state/log entries. Sync jobs are the source of current state; `sync_events` is the durable audit trail.

**Tech Stack:** Nuxt 3, Vue 3, H3 API routes, Drizzle ORM, PostgreSQL/Timescale migrations, Redis pub/sub, BullMQ workers, Vitest, pnpm.

---

## Product Spec

The Syncs tab has two states:

- No GSC property connected: show one setup block with a `GSC verbinden` action and disabled `Sync starten`.
- One GSC property connected: show the connected property as the primary object, hide `GSC verbinden`, show `Verbindung löschen` behind a destructive confirmation modal, and allow `Sync starten`.

Hard invariants:

- A project can have at most one `project_gsc_properties` row. This is a project-property rule, not an account flow.
- Existing `project_gsc_properties` data has been cleared before this change, so no dedupe migration is required before adding the one-property unique index.
- The UI must not show `Account` as a primary column or card. The Google account may appear as small authorization detail only.
- The UI must not show `GSC Properties`, `Properties-Anzahl`, or a multi-property table.
- `Letzter Sync` is not a single summary field because backfill has multiple sync levels. Use `Letzte Aktivität` from the persisted sync log instead.
- `Live verbunden` must not be visible. SSE connection state is internal plumbing unless there is an actionable error.
- `sync_jobs` is the current status source. `sync_events` is a log, not a state machine.
- Deleting a GSC connection removes the property and imported GSC data, but keeps the project-level sync log. Property references in log rows are nulled.

Initial load:

- `/api/projects/:cuid/syncs` returns all important state needed to render the screen without waiting for SSE:
  - `property`: connected property or `null`
  - `quota`: quota for the connected Google account or `null`
  - `backfill`: planned date range, configured months, per-level row counts, per-level date coverage, aggregate rows, and current status
  - `lastActivity`: latest persisted sync event or `null`
  - `events`: first log page with `items` and `nextCursor`

Live behavior:

- `/api/projects/:cuid/events` still streams live project events.
- The Syncs UI uses live events only to trigger a refresh of the persisted overview/log. It does not display transient SSE-only rows.
- Live-triggered refreshes are debounced to avoid one HTTP reload per progress event.
- If SSE is temporarily disconnected, the screen remains useful because initial state and the log are HTTP-loaded.

Sync log:

- Events are persisted indefinitely in `sync_events`.
- The UI shows a `Sync Log` table with pagination.
- Pagination is cursor-based and stable by descending event id. The DB index matches this order: `(project_id, id desc)`.
- A newly received live event refreshes the first log page; older pages are loaded explicitly with `Ältere laden`.
- Unbounded retention is intentional for now. The table is append-only, indexed by project/id, and can later be archived without changing the UI contract.

Backfill status:

- The connected property block shows `Backfill: letzte N Monate`.
- It shows planned range derived from `backfillMonths`.
- It shows synced coverage from raw GSC tables: min/max date and row count per level.
- It shows aggregate row count and current task/status from `sync_jobs`, with `sync_events` used only for latest activity text.
- Progress events include the level where possible, so the UI can show the active sync element.
- Raw level ids are mapped to user-facing German labels in the API/UI.

## File Structure

- Modify: `server/db/schema.postgres.ts`
  - Defines `syncEvents` and relations.
  - Adds a one-property-per-project unique index on `project_gsc_properties.project_id`.
  - Uses `ON DELETE SET NULL` for `sync_events.project_gsc_property_id` so logs survive disconnects.

- Create: `server/db/migrations/postgres/0008_sync_events_single_property.sql`
  - Creates `sync_events`.
  - Adds project/id index for pagination.
  - Adds a unique index enforcing one GSC property per project.

- Modify: `server/db/migrations/postgres/meta/_journal.json`
  - Registers migration `0008_sync_events_single_property`.

- Modify: `server/utils/events.ts`
  - Adds explicit `recordProjectSyncEvent`.
  - Maps `ProjectEvent` into durable log title/detail fields.
  - `publishProjectEvent` records first by default, then publishes to Redis; DB and Redis failures are handled separately.

- Modify: `server/workers/processors/gsc-backfill.ts`
  - Publishes progress/completion/error events with `projectGscPropertyId`.
  - Uses level-specific progress task names.

- Modify: `server/utils/project-gsc-sync.ts`
  - Returns single-property sync overview instead of lists.
  - Calculates quota for the connected property.
  - Calculates backfill coverage from GSC raw tables.
  - Lists paginated persisted events.
  - Reads current status from `sync_jobs`.
  - Maps GSC level ids to German labels.
  - Keeps disconnect behavior destructive and explicit.

- Create: `server/api/projects/[cuid]/syncs/events.get.ts`
  - Returns older persisted sync events with cursor pagination.

- Modify: `server/api/projects/[cuid]/syncs.get.ts`
  - Returns the new overview shape.

- Modify: `app/pages/project/[project]/settings/syncs.vue`
  - Replaces multi-table UI with one-property overview, backfill status, quota detail, destructive delete modal, and paginated sync log.
  - Removes visible live stream status.

- Modify: `server/utils/__tests__/project-gsc-sync.test.ts`
  - Covers one-property overview, event pagination, backfill coverage, and queue behavior.

- Create: `server/utils/__tests__/events.test.ts`
  - Covers durable event persistence and Redis publish behavior.

- Create: `server/api/projects/__tests__/sync-events-handler.test.ts`
  - Covers auth/project scoping and event pagination route behavior.

## Data Contract

`GET /api/projects/:cuid/syncs` returns:

```ts
type SyncOverview = {
  projectId: number;
  property: {
    id: number;
    cuid: string;
    propertyUrl: string;
    propertyType: string;
    backfillMonths: number;
    lastSyncStatus: string;
    googleAccountEmail: string | null;
  } | null;
  quota: {
    googleAccountEmail: string;
    limit: number;
    windowSeconds: number;
    remaining: number;
    resetAt: string;
    allowed: boolean;
  } | null;
  backfill: {
    configuredMonths: number | null;
    plannedStartDate: string | null;
    plannedEndDate: string | null;
    status:
      | "not-connected"
      | "not-started"
      | "queued"
      | "running"
      | "completed"
      | "failed";
    currentTask: string | null;
    currentLevel: string | null;
    percentComplete: number | null;
    rowsSynced: number;
    levels: Array<{
      level: string;
      label: string;
      status: "not-started" | "queued" | "running" | "completed" | "failed";
      percentComplete: number | null;
      rowsSynced: number;
      firstDate: string | null;
      lastDate: string | null;
      lastActivityAt: string | null;
    }>;
  };
  lastActivity: SyncLogEvent | null;
  events: {
    items: SyncLogEvent[];
    nextCursor: number | null;
  };
};

type SyncLogEvent = {
  id: number;
  cuid: string;
  type: string;
  title: string;
  detail: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};
```

`GET /api/projects/:cuid/syncs/events?cursor=123&limit=50` returns:

```ts
type SyncEventsPage = {
  items: SyncLogEvent[];
  nextCursor: number | null;
};
```

## Implementation Tasks

### Task 1: Finish Durable Event Schema

**Files:**

- Modify: `server/db/schema.postgres.ts`
- Create: `server/db/migrations/postgres/0008_sync_events_single_property.sql`
- Modify: `server/db/migrations/postgres/meta/_journal.json`

- [ ] **Step 1: Verify schema definitions**

Confirm `syncEvents` exists in `server/db/schema.postgres.ts` with this shape:

```ts
export const syncEvents = pgTable(
  "sync_events",
  {
    ...idColumns("sync_events"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    projectGscPropertyId: integer("project_gsc_property_id").references(
      () => projectGscProperties.id,
      { onDelete: "set null" },
    ),
    syncJobId: integer("sync_job_id").references(() => syncJobs.id, {
      onDelete: "set null",
    }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    detail: text("detail"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    projectIdIdx: index("sync_events_project_id_idx").on(
      table.projectId,
      table.id.desc(),
    ),
  }),
);
```

Also change `projectGscProperties` indexes to enforce one property per project:

```ts
(table) => ({
  projectUniqueIdx: uniqueIndex("project_gsc_properties_project_unique").on(
    table.projectId,
  ),
  propertyUniqueIdx: uniqueIndex("project_gsc_properties_unique").on(
    table.projectId,
    table.propertyUrl,
  ),
});
```

- [ ] **Step 2: Add migration SQL**

Create `server/db/migrations/postgres/0008_sync_events_single_property.sql`:

```sql
CREATE TABLE "sync_events" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "project_id" integer NOT NULL,
  "project_gsc_property_id" integer,
  "sync_job_id" integer,
  "type" text NOT NULL,
  "title" text NOT NULL,
  "detail" text,
  "metadata" jsonb,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "sync_events_cuid_unique" UNIQUE("cuid")
);

ALTER TABLE "sync_events"
  ADD CONSTRAINT "sync_events_project_id_projects_id_fk"
  FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id")
  ON DELETE cascade ON UPDATE no action;

ALTER TABLE "sync_events"
  ADD CONSTRAINT "sync_events_project_gsc_property_id_project_gsc_properties_id_fk"
  FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id")
  ON DELETE set null ON UPDATE no action;

ALTER TABLE "sync_events"
  ADD CONSTRAINT "sync_events_sync_job_id_sync_jobs_id_fk"
  FOREIGN KEY ("sync_job_id") REFERENCES "public"."sync_jobs"("id")
  ON DELETE set null ON UPDATE no action;

CREATE INDEX "sync_events_project_id_idx"
  ON "sync_events" USING btree ("project_id", "id" DESC NULLS LAST);

CREATE UNIQUE INDEX "project_gsc_properties_project_unique"
  ON "project_gsc_properties" USING btree ("project_id");
```

- [ ] **Step 3: Register migration**

Append this entry to `server/db/migrations/postgres/meta/_journal.json`:

```json
{
  "idx": 8,
  "version": "7",
  "when": 1780524000000,
  "tag": "0008_sync_events_single_property",
  "breakpoints": true
}
```

- [ ] **Step 4: Run schema typecheck**

Run:

```bash
rtk pnpm exec nuxi typecheck
```

Expected: typecheck passes. Existing Nuxt site-config localhost warnings are acceptable.

### Task 2: Persist Project Events Before Redis Publish

**Files:**

- Modify: `server/utils/events.ts`
- Create: `server/utils/__tests__/events.test.ts`

- [ ] **Step 1: Write failing tests**

Create `server/utils/__tests__/events.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "#server/db";
import { projects, syncEvents, user } from "#server/db/schema.postgres";
import { eq } from "drizzle-orm";
import {
  createGscBackfillCompleteEvent,
  createProgressEvent,
  publishProjectEvent,
} from "#server/utils/events";

const publishMock = vi.fn();

vi.mock("ioredis", () => ({
  Redis: vi.fn(() => ({
    publish: publishMock,
  })),
}));

describe("publishProjectEvent", () => {
  const testUserId = "test-user-sync-events";
  let projectId: number;

  beforeEach(async () => {
    publishMock.mockReset();
    await db.delete(projects).where(eq(projects.userId, testUserId));
    await db.delete(user).where(eq(user.id, testUserId));
    await db.insert(user).values({
      id: testUserId,
      name: "Sync Event User",
      email: "sync-events@example.com",
      emailVerified: true,
    });
    const [project] = await db
      .insert(projects)
      .values({
        cuid: "test-sync-events-project",
        userId: testUserId,
        name: "Sync Events Project",
        rootUrl: "https://example.com",
      })
      .returning();
    projectId = project!.id;
  });

  it("persists progress events before publishing them", async () => {
    const event = createProgressEvent("gsc-backfill daily", 25, 90);

    await publishProjectEvent(projectId, event);

    const rows = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      projectId,
      type: "progress",
      title: "gsc-backfill daily",
      detail: "25 %",
    });
    expect(publishMock).toHaveBeenCalledWith(
      `projects:${projectId}:events`,
      JSON.stringify(event),
    );
  });

  it("persists completion events with row details", async () => {
    const event = createGscBackfillCompleteEvent(2, 1234, "daily_query");

    await publishProjectEvent(projectId, event);

    const rows = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));

    expect(rows[0]).toMatchObject({
      type: "gsc-backfill-complete",
      title: "Backfill daily_query abgeschlossen",
      detail: "1.234 Zeilen",
    });
  });
});
```

- [ ] **Step 2: Run tests and confirm failure**

Run:

```bash
rtk pnpm exec vitest run server/utils/__tests__/events.test.ts --reporter=verbose
```

Expected: fails because `syncEvents` persistence and title/detail mapping are not implemented yet.

- [ ] **Step 3: Implement persistence**

Modify `server/utils/events.ts`:

```ts
import { db } from "#server/db";
import { syncEvents } from "#server/db/schema.postgres";
```

Add helper types and functions:

```ts
type PublishProjectEventOptions = {
  projectGscPropertyId?: number;
  syncJobId?: number;
  persist?: boolean;
};

function formatEventNumber(value: number) {
  return new Intl.NumberFormat("de-DE").format(value);
}

function mapProjectEventToLog(event: ProjectEvent) {
  if (event.type === "progress") {
    const task = String(event.metadata?.task ?? "Sync");
    const percent = Math.round(Number(event.metadata?.percent_complete ?? 0));
    return {
      title: task,
      detail: `${percent} %`,
    };
  }

  if (event.type === "gsc-backfill-complete") {
    const level = String(event.metadata?.level ?? "GSC");
    const rows = Number(event.metadata?.total_rows_written ?? 0);
    return {
      title: `Backfill ${level} abgeschlossen`,
      detail: `${formatEventNumber(rows)} Zeilen`,
    };
  }

  if (event.type === "error") {
    return {
      title: "Fehler",
      detail: String(event.metadata?.message ?? "Unbekannter Fehler"),
    };
  }

  return {
    title: event.type,
    detail: event.metadata ? JSON.stringify(event.metadata) : null,
  };
}
```

Change `publishProjectEvent` signature and body:

```ts
export async function publishProjectEvent(
  projectId: number,
  event: ProjectEvent,
  options: PublishProjectEventOptions = {},
): Promise<void> {
  const channel = `projects:${projectId}:events`;
  const log = mapProjectEventToLog(event);

  try {
    if (options.persist !== false) {
      await db.insert(syncEvents).values({
        projectId,
        projectGscPropertyId: options.projectGscPropertyId,
        syncJobId: options.syncJobId,
        type: event.type,
        title: log.title,
        detail: log.detail,
        metadata: event.metadata ?? null,
        createdAt: new Date(event.timestamp),
      });
    }

    await redis.publish(channel, JSON.stringify(event));
  } catch (err) {
    console.error(`Failed to publish event to ${channel}:`, err);
  }
}
```

- [ ] **Step 4: Run tests and confirm pass**

Run:

```bash
rtk pnpm exec vitest run server/utils/__tests__/events.test.ts --reporter=verbose
```

Expected: all tests pass.

### Task 3: Build Single-Property Overview and Paginated Log

**Files:**

- Modify: `server/utils/project-gsc-sync.ts`
- Modify: `server/utils/__tests__/project-gsc-sync.test.ts`

- [ ] **Step 1: Update overview tests**

In `server/utils/__tests__/project-gsc-sync.test.ts`, update the overview test to assert a single property and durable events:

```ts
it("returns one connected property, quota, backfill status, and first sync log page", async () => {
  await db.insert(syncEvents).values([
    {
      cuid: "test-project-gsc-sync-event-1",
      projectId,
      projectGscPropertyId: propertyId,
      type: "progress",
      title: "gsc-backfill daily",
      detail: "50 %",
      metadata: {
        task: "gsc-backfill daily",
        percent_complete: 50,
        level: "daily",
      },
      createdAt: new Date("2026-06-03T18:00:00.000Z"),
    },
  ]);

  const result = await getProjectGscSyncOverview({
    projectCuid,
    userId: testUserId,
    quotaStatusForEmail: async (email) => ({
      allowed: true,
      remaining: email === "gsc-sync@example.com" ? 997 : 0,
      resetAt: 1_800_000_000,
    }),
  });

  expect(result.property).toEqual(
    expect.objectContaining({
      id: propertyId,
      propertyUrl: "sc-domain:example.com",
      propertyType: "domain",
      backfillMonths: 3,
      googleAccountEmail: "gsc-sync@example.com",
    }),
  );
  expect(result.quota).toEqual({
    googleAccountEmail: "gsc-sync@example.com",
    limit: 1000,
    windowSeconds: 3600,
    remaining: 997,
    resetAt: "2027-01-15T08:00:00.000Z",
    allowed: true,
  });
  expect(result.backfill).toEqual(
    expect.objectContaining({
      configuredMonths: 3,
      status: "running",
      currentTask: "gsc-backfill daily",
      currentLevel: "daily",
      percentComplete: 50,
    }),
  );
  expect(result.events.items).toHaveLength(1);
  expect(result.events.items[0]).toEqual(
    expect.objectContaining({
      type: "progress",
      title: "gsc-backfill daily",
      detail: "50 %",
    }),
  );
  expect(result.lastActivity).toEqual(result.events.items[0]);
});
```

Add a pagination test:

```ts
it("lists sync events with descending cursor pagination", async () => {
  const inserted = await db
    .insert(syncEvents)
    .values([
      {
        cuid: "test-project-gsc-sync-event-page-1",
        projectId,
        type: "progress",
        title: "first",
        detail: "1 %",
      },
      {
        cuid: "test-project-gsc-sync-event-page-2",
        projectId,
        type: "progress",
        title: "second",
        detail: "2 %",
      },
      {
        cuid: "test-project-gsc-sync-event-page-3",
        projectId,
        type: "progress",
        title: "third",
        detail: "3 %",
      },
    ])
    .returning();

  const firstPage = await listProjectSyncEvents({ projectId, limit: 2 });
  expect(firstPage.items.map((event) => event.title)).toEqual([
    "third",
    "second",
  ]);
  expect(firstPage.nextCursor).toBe(inserted[1]!.id);

  const secondPage = await listProjectSyncEvents({
    projectId,
    cursor: firstPage.nextCursor,
    limit: 2,
  });
  expect(secondPage.items.map((event) => event.title)).toEqual(["first"]);
  expect(secondPage.nextCursor).toBeNull();
});
```

- [ ] **Step 2: Run tests and confirm failure**

Run:

```bash
rtk pnpm exec vitest run server/utils/__tests__/project-gsc-sync.test.ts --reporter=verbose
```

Expected: fails because `syncEvents`, `listProjectSyncEvents`, and the new overview shape are not implemented.

- [ ] **Step 3: Implement event pagination**

Add imports in `server/utils/project-gsc-sync.ts`:

```ts
import {
  gscDaily,
  gscDailyCountry,
  gscDailyPage,
  gscDailyPageCountry,
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
  syncEvents,
} from "#server/db/schema.postgres";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
```

Add event mapping and pagination:

```ts
export type SyncLogEvent = {
  id: number;
  cuid: string;
  type: string;
  title: string;
  detail: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

function mapSyncEvent(row: typeof syncEvents.$inferSelect): SyncLogEvent {
  return {
    id: row.id,
    cuid: row.cuid,
    type: row.type,
    title: row.title,
    detail: row.detail,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listProjectSyncEvents(args: {
  projectId: number;
  cursor?: number | null;
  limit?: number;
}) {
  const limit = Math.min(Math.max(args.limit ?? 25, 1), 100);
  const whereParts = [eq(syncEvents.projectId, args.projectId)];
  if (args.cursor) {
    whereParts.push(lt(syncEvents.id, args.cursor));
  }

  const rows = await db
    .select()
    .from(syncEvents)
    .where(and(...whereParts))
    .orderBy(desc(syncEvents.id))
    .limit(limit + 1)
    .execute();

  const pageRows = rows.slice(0, limit);
  const nextCursor = rows.length > limit ? pageRows.at(-1)!.id : null;

  return {
    items: pageRows.map(mapSyncEvent),
    nextCursor,
  };
}
```

- [ ] **Step 4: Implement backfill coverage**

Add coverage helpers:

```ts
const GSC_LEVEL_TABLES = [
  { level: "daily", table: gscDaily },
  { level: "daily_query", table: gscDailyQuery },
  { level: "daily_page", table: gscDailyPage },
  { level: "daily_query_page", table: gscDailyQueryPage },
  { level: "daily_country", table: gscDailyCountry },
  { level: "daily_query_country", table: gscDailyQueryCountry },
  { level: "daily_page_country", table: gscDailyPageCountry },
] as const;

async function getBackfillCoverage(projectGscPropertyId: number) {
  const levels = [];

  for (const levelTable of GSC_LEVEL_TABLES) {
    const [coverage] = await db
      .select({
        rowsSynced: sql<number>`count(*)`.mapWith(Number),
        firstDate: sql<string | null>`min(${levelTable.table.date})`,
        lastDate: sql<string | null>`max(${levelTable.table.date})`,
      })
      .from(levelTable.table)
      .where(eq(levelTable.table.projectGscPropertyId, projectGscPropertyId))
      .execute();

    levels.push({
      level: levelTable.level,
      rowsSynced: coverage?.rowsSynced ?? 0,
      firstDate: coverage?.firstDate ?? null,
      lastDate: coverage?.lastDate ?? null,
    });
  }

  return levels;
}
```

- [ ] **Step 5: Implement single-property overview**

Replace the return section of `getProjectGscSyncOverview` so it builds one property:

```ts
const property = properties[0] ?? null;
const connection = property?.gscConnectionId
  ? connectionById.get(property.gscConnectionId)
  : undefined;
const quota = connection
  ? await quotaStatusForEmail(connection.googleAccountEmail)
  : null;
const events = await listProjectSyncEvents({
  projectId: project.id,
  limit: 25,
});
const lastActivity = events.items[0] ?? null;
const levels = property ? await getBackfillCoverage(property.id) : [];
const latestMetadata = lastActivity?.metadata ?? {};
const plannedEndDate = new Date();
const plannedStartDate = property ? new Date(plannedEndDate) : null;
if (plannedStartDate && property) {
  plannedStartDate.setMonth(
    plannedStartDate.getMonth() - property.backfillMonths,
  );
}
const rowsSynced = levels.reduce((sum, level) => sum + level.rowsSynced, 0);
const latestType = lastActivity?.type ?? null;
const status = !property
  ? "not-connected"
  : latestType === "error"
    ? "failed"
    : latestType === "progress"
      ? "running"
      : latestType === "gsc-backfill-complete"
        ? "completed"
        : property.lastSyncStatus === "queued"
          ? "queued"
          : (property.lastSyncStatus ?? "not-started");

return {
  projectId: project.id,
  property: property
    ? {
        id: property.id,
        cuid: property.cuid,
        propertyUrl: property.propertyUrl,
        propertyType: property.propertyType,
        backfillMonths: property.backfillMonths,
        lastSyncStatus: property.lastSyncStatus ?? "not-started",
        googleAccountEmail: connection?.googleAccountEmail ?? null,
      }
    : null,
  quota:
    connection && quota
      ? {
          googleAccountEmail: connection.googleAccountEmail,
          limit: 1000,
          windowSeconds: 3600,
          remaining: quota.remaining,
          resetAt: new Date(quota.resetAt * 1000).toISOString(),
          allowed: quota.allowed,
        }
      : null,
  backfill: {
    configuredMonths: property?.backfillMonths ?? null,
    plannedStartDate: plannedStartDate?.toISOString().slice(0, 10) ?? null,
    plannedEndDate: property ? plannedEndDate.toISOString().slice(0, 10) : null,
    status,
    currentTask:
      typeof latestMetadata.task === "string"
        ? latestMetadata.task
        : (lastActivity?.title ?? null),
    currentLevel:
      typeof latestMetadata.level === "string" ? latestMetadata.level : null,
    percentComplete:
      typeof latestMetadata.percent_complete === "number"
        ? latestMetadata.percent_complete
        : null,
    rowsSynced,
    levels,
  },
  lastActivity,
  events,
};
```

- [ ] **Step 6: Run tests and confirm pass**

Run:

```bash
rtk pnpm exec vitest run server/utils/__tests__/project-gsc-sync.test.ts --reporter=verbose
```

Expected: all tests pass.

### Task 4: Add Sync Events HTTP Pagination Route

**Files:**

- Create: `server/api/projects/[cuid]/syncs/events.get.ts`
- Create: `server/api/projects/__tests__/sync-events-handler.test.ts`

- [ ] **Step 1: Write route test**

Create `server/api/projects/__tests__/sync-events-handler.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../[cuid]/syncs/events.get";
import { listProjectSyncEvents } from "#server/utils/project-gsc-sync";

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => ({ user: { id: "test-user" } })),
    },
  },
}));

vi.mock("#server/utils/project-gsc-sync", () => ({
  getProjectByCuidForUser: vi.fn(async () => ({ id: 17 })),
  listProjectSyncEvents: vi.fn(async () => ({
    items: [],
    nextCursor: null,
  })),
}));

describe("GET /api/projects/:cuid/syncs/events", () => {
  beforeEach(() => {
    vi.mocked(listProjectSyncEvents).mockClear();
  });

  it("passes cursor and clamped limit to sync event pagination", async () => {
    const result = await handler({
      headers: new Headers(),
      context: { params: { cuid: "project-cuid" } },
      node: {
        req: {
          url: "/api/projects/project-cuid/syncs/events?cursor=42&limit=200",
        },
      },
    } as never);

    expect(result).toEqual({ items: [], nextCursor: null });
    expect(listProjectSyncEvents).toHaveBeenCalledWith({
      projectId: 17,
      cursor: 42,
      limit: 100,
    });
  });
});
```

- [ ] **Step 2: Run test and confirm failure**

Run:

```bash
rtk pnpm exec vitest run server/api/projects/__tests__/sync-events-handler.test.ts --reporter=verbose
```

Expected: fails because the route and `getProjectByCuidForUser` do not exist.

- [ ] **Step 3: Add project lookup helper**

In `server/utils/project-gsc-sync.ts`, add:

```ts
export async function getProjectByCuidForUser(args: {
  projectCuid: string;
  userId: string;
}) {
  const rows = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.cuid, args.projectCuid),
        eq(projects.userId, args.userId),
      ),
    )
    .limit(1)
    .execute();

  const project = rows[0];
  if (!project) {
    throw createHttpError(404, "Project not found");
  }

  return project;
}
```

Use this helper inside `queueProjectGscBackfillForProject`, `disconnectProjectGscAccount`, and `getProjectGscSyncOverview` to remove repeated project lookup code.

- [ ] **Step 4: Create route**

Create `server/api/projects/[cuid]/syncs/events.get.ts`:

```ts
import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";
import { auth } from "#server/utils/auth";
import {
  getProjectByCuidForUser,
  listProjectSyncEvents,
} from "#server/utils/project-gsc-sync";

function parsePositiveInt(value: unknown) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event) as { cuid: string };
  const query = getQuery(event);
  const project = await getProjectByCuidForUser({
    projectCuid: cuid,
    userId: session.user.id,
  });

  const requestedLimit = parsePositiveInt(query.limit) ?? 25;
  return listProjectSyncEvents({
    projectId: project.id,
    cursor: parsePositiveInt(query.cursor) ?? null,
    limit: Math.min(requestedLimit, 100),
  });
});
```

- [ ] **Step 5: Run route test and confirm pass**

Run:

```bash
rtk pnpm exec vitest run server/api/projects/__tests__/sync-events-handler.test.ts --reporter=verbose
```

Expected: all tests pass.

### Task 5: Attach Property Context to Worker Events

**Files:**

- Modify: `server/workers/processors/gsc-backfill.ts`
- Modify: `server/utils/__tests__/project-gsc-sync.test.ts`

- [ ] **Step 1: Add expectations to queue test**

Update the existing queue test so the queued event includes property context:

```ts
expect(mockedPublishProjectEvent).toHaveBeenCalledWith(
  projectId,
  {
    type: "progress",
    timestamp: expect.any(String),
    metadata: {
      task: "gsc-backfill queued",
      percent_complete: 0,
      eta_seconds: 0,
    },
  },
  { projectGscPropertyId: propertyId },
);
```

- [ ] **Step 2: Run test and confirm failure**

Run:

```bash
rtk pnpm exec vitest run server/utils/__tests__/project-gsc-sync.test.ts --reporter=verbose
```

Expected: fails because queue code does not pass event options.

- [ ] **Step 3: Update queue event**

In `server/utils/project-gsc-sync.ts`, replace the single project-level queued event with a per-property event inside the existing property loop:

```ts
for (const property of properties) {
  await enqueueGscBackfill({
    projectGscPropertyId: property.id,
    projectId: project.id,
  });
  await publishProjectEvent(
    project.id,
    createProgressEvent("gsc-backfill queued", 0, 0),
    { projectGscPropertyId: property.id },
  );
}
```

- [ ] **Step 4: Update worker progress events**

In `server/workers/processors/gsc-backfill.ts`, pass `projectGscPropertyId` to every GSC backfill publish call:

```ts
await publishProjectEvent(
  projectId,
  createProgressEvent(`gsc-backfill ${level}`, 0, 0),
  { projectGscPropertyId },
);
```

Inside batch progress:

```ts
const progressEvent = createProgressEvent(
  `gsc-backfill ${level}`,
  percentComplete,
  etaSeconds,
);
await publishProjectEvent(projectId, progressEvent, { projectGscPropertyId });
```

On completion:

```ts
await publishProjectEvent(projectId, completionEvent, { projectGscPropertyId });
```

On error:

```ts
await publishProjectEvent(projectId, createErrorEvent(errorMessage), {
  projectGscPropertyId,
});
```

- [ ] **Step 5: Run tests and confirm pass**

Run:

```bash
rtk pnpm exec vitest run server/utils/__tests__/project-gsc-sync.test.ts --reporter=verbose
```

Expected: all tests pass.

### Task 6: Rebuild Syncs UI Around One Property and Persisted Log

**Files:**

- Modify: `app/pages/project/[project]/settings/syncs.vue`

- [ ] **Step 1: Replace frontend types**

Replace the `SyncProperty`, `QuotaRow`, and `SyncOverview` types with:

```ts
type SyncLogEvent = {
  id: number;
  cuid: string;
  type: string;
  title: string;
  detail: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

type SyncOverview = {
  property: {
    id: number;
    cuid: string;
    propertyUrl: string;
    propertyType: string;
    backfillMonths: number;
    lastSyncStatus: string;
    googleAccountEmail: string | null;
  } | null;
  quota: {
    googleAccountEmail: string;
    limit: number;
    windowSeconds: number;
    remaining: number;
    resetAt: string;
    allowed: boolean;
  } | null;
  backfill: {
    configuredMonths: number | null;
    plannedStartDate: string | null;
    plannedEndDate: string | null;
    status:
      | "not-connected"
      | "not-started"
      | "queued"
      | "running"
      | "completed"
      | "failed";
    currentTask: string | null;
    currentLevel: string | null;
    percentComplete: number | null;
    rowsSynced: number;
    levels: Array<{
      level: string;
      label: string;
      status: "not-started" | "queued" | "running" | "completed" | "failed";
      percentComplete: number | null;
      rowsSynced: number;
      firstDate: string | null;
      lastDate: string | null;
      lastActivityAt: string | null;
    }>;
  };
  lastActivity: SyncLogEvent | null;
  events: {
    items: SyncLogEvent[];
    nextCursor: number | null;
  };
};
```

- [ ] **Step 2: Update data defaults and local log state**

Use this default:

```ts
default: () => ({
  property: null,
  quota: null,
  backfill: {
    configuredMonths: null,
    plannedStartDate: null,
    plannedEndDate: null,
    status: "not-connected",
    currentTask: null,
    currentLevel: null,
    percentComplete: null,
    rowsSynced: 0,
    levels: [],
  },
  lastActivity: null,
  events: { items: [], nextCursor: null },
}),
```

Add refs:

```ts
const logItems = ref<SyncLogEvent[]>([]);
const logNextCursor = ref<number | null>(null);
const logPending = ref(false);
```

Sync them from initial data:

```ts
watch(
  data,
  (value) => {
    logItems.value = value.events.items;
    logNextCursor.value = value.events.nextCursor;
  },
  { immediate: true },
);
```

- [ ] **Step 3: Use SSE only as refresh trigger**

Remove visible connection state from the toolbar. Keep `useProjectEvents(projectId)`, but only use it for refresh:

```ts
const { events: projectEvents, error: eventsError } =
  useProjectEvents(projectId);

let refreshTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => projectEvents.value.at(-1)?.timestamp,
  (timestamp) => {
    if (!timestamp) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      void refresh();
    }, 1000);
  },
);
```

- [ ] **Step 4: Add log pagination loader**

Add:

```ts
const loadOlderEvents = async () => {
  if (!logNextCursor.value || logPending.value) return;
  logPending.value = true;

  try {
    const page = await $fetch<SyncOverview["events"]>(
      `/api/projects/${encodeURIComponent(projectId)}/syncs/events`,
      {
        query: {
          cursor: logNextCursor.value,
          limit: 50,
        },
      },
    );
    logItems.value = [...logItems.value, ...page.items];
    logNextCursor.value = page.nextCursor;
  } finally {
    logPending.value = false;
  }
};
```

- [ ] **Step 5: Replace computed rows**

Use these computed values:

```ts
const connectedProperty = computed(() => data.value.property);
const hasConnectedProperty = computed(() => connectedProperty.value !== null);
const connectedAccount = computed(
  () =>
    data.value.property?.googleAccountEmail ??
    data.value.quota?.googleAccountEmail ??
    null,
);
const quotaText = computed(() =>
  data.value.quota
    ? `${formatInt(data.value.quota.remaining)} / ${formatInt(data.value.quota.limit)}`
    : "-",
);
const lastActivityText = computed(() =>
  data.value.lastActivity
    ? new Date(data.value.lastActivity.createdAt).toLocaleString("de-DE")
    : "-",
);
const backfillRangeText = computed(() =>
  data.value.backfill.plannedStartDate && data.value.backfill.plannedEndDate
    ? `${data.value.backfill.plannedStartDate} bis ${data.value.backfill.plannedEndDate}`
    : "-",
);
const levelRows = computed(() =>
  data.value.backfill.levels.map((level) => ({
    level: level.level,
    label: level.label,
    status: level.status,
    rows: formatInt(level.rowsSynced),
    coverage:
      level.firstDate && level.lastDate
        ? `${level.firstDate} bis ${level.lastDate}`
        : "-",
  })),
);
const logRows = computed(() =>
  logItems.value.map((event) => ({
    time: new Date(event.createdAt).toLocaleString("de-DE"),
    type: event.type,
    title: event.title,
    detail: event.detail ?? "-",
  })),
);
```

- [ ] **Step 6: Replace template blocks**

Use one primary property card instead of the two table cards:

```vue
<div class="prototype-card overflow-hidden">
  <div class="border-b border-border px-4 py-3">
    <h2 class="text-sm font-semibold">Search Console Property</h2>
  </div>
  <div v-if="connectedProperty" class="grid gap-4 p-4 md:grid-cols-3">
    <div class="md:col-span-2">
      <p class="text-xs uppercase text-muted-foreground">Property</p>
      <p class="mt-1 truncate text-sm font-medium">{{ connectedProperty.propertyUrl }}</p>
      <p v-if="connectedAccount" class="mt-1 text-xs text-muted-foreground">
        Autorisiert über {{ connectedAccount }}
      </p>
    </div>
    <div>
      <p class="text-xs uppercase text-muted-foreground">Status</p>
      <p class="mt-1 text-sm font-medium">{{ data.backfill.status }}</p>
    </div>
    <div>
      <p class="text-xs uppercase text-muted-foreground">Backfill</p>
      <p class="mt-1 text-sm font-medium">
        letzte {{ formatInt(connectedProperty.backfillMonths) }} Monate
      </p>
      <p class="mt-1 text-xs text-muted-foreground">{{ backfillRangeText }}</p>
    </div>
    <div>
      <p class="text-xs uppercase text-muted-foreground">Datenbestand</p>
      <p class="mt-1 text-sm font-medium">{{ formatInt(data.backfill.rowsSynced) }} Zeilen</p>
    </div>
    <div>
      <p class="text-xs uppercase text-muted-foreground">Letzte Aktivität</p>
      <p class="mt-1 text-sm font-medium">{{ lastActivityText }}</p>
    </div>
    <div>
      <p class="text-xs uppercase text-muted-foreground">Quota</p>
      <p class="mt-1 text-sm font-medium">{{ quotaText }}</p>
    </div>
    <div class="md:col-span-3">
      <p class="text-xs uppercase text-muted-foreground">Aktuelle Aufgabe</p>
      <p class="mt-1 text-sm font-medium">{{ data.backfill.currentTask ?? "-" }}</p>
    </div>
  </div>
  <div v-else class="p-4 text-sm text-muted-foreground">
    Keine Search-Console-Property verbunden.
  </div>
</div>
```

Use one level table:

```vue
<div class="prototype-card overflow-hidden">
  <div class="border-b border-border px-4 py-3">
    <h2 class="text-sm font-semibold">Backfill Status</h2>
  </div>
  <AppPrototypeDataTable
    :columns="[
      { key: 'level', label: 'Element' },
      { key: 'rows', label: 'Zeilen', align: 'right' },
      { key: 'coverage', label: 'Abdeckung', align: 'right' },
    ]"
    :rows="levelRows"
    empty-text="Noch keine Backfill-Daten vorhanden."
  />
</div>
```

Use persisted log table:

```vue
<div class="prototype-card overflow-hidden">
  <div class="border-b border-border px-4 py-3">
    <h2 class="text-sm font-semibold">Sync Log</h2>
  </div>
  <AppPrototypeDataTable
    :columns="[
      { key: 'time', label: 'Zeit' },
      { key: 'type', label: 'Typ' },
      { key: 'title', label: 'Ereignis' },
      { key: 'detail', label: 'Detail', align: 'right' },
    ]"
    :rows="logRows"
    empty-text="Noch keine Sync-Ereignisse protokolliert."
  />
  <div v-if="logNextCursor" class="flex justify-end border-t border-border p-3">
    <Button variant="outline" :loading="logPending" @click="loadOlderEvents">
      Ältere laden
    </Button>
  </div>
</div>
```

- [ ] **Step 7: Update actions**

Show actions based on one property:

```vue
<a
  v-if="!hasConnectedProperty"
  :href="`/api/gsc/oauth-start?projectCuid=${encodeURIComponent(projectId)}&returnTo=settings-syncs`"
  class="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-all hover:bg-primary/90"
>
  <Icon name="lucide:link" class="size-4" aria-hidden="true" />
  GSC verbinden
</a>
<Button v-else variant="outline" @click="disconnectDialogOpen = true">
  <Icon name="lucide:trash-2" class="size-4" aria-hidden="true" />
  Verbindung löschen
</Button>
<Button
  variant="outline"
  :loading="syncPending"
  :disabled="!hasConnectedProperty"
  @click="startSync"
>
  <Icon name="lucide:refresh-cw" class="size-4" aria-hidden="true" />
  Sync starten
</Button>
```

- [ ] **Step 8: Run frontend validation**

Run:

```bash
rtk pnpm exec nuxi typecheck
rtk pnpm exec prettier --check 'app/pages/project/[project]/settings/syncs.vue'
```

Expected: typecheck and Prettier pass.

### Task 7: Run Full Targeted Verification

**Files:**

- No new files.

- [ ] **Step 1: Run targeted backend tests**

Run:

```bash
rtk pnpm exec vitest run server/utils/__tests__/events.test.ts server/utils/__tests__/project-gsc-sync.test.ts server/api/projects/__tests__/sync-events-handler.test.ts server/api/projects/__tests__/events-handler.test.ts --reporter=verbose
```

Expected: all targeted tests pass.

- [ ] **Step 2: Run typecheck**

Run:

```bash
rtk pnpm exec nuxi typecheck
```

Expected: typecheck passes. Existing Nuxt site-config localhost warnings are acceptable.

- [ ] **Step 3: Run formatting check**

Run:

```bash
rtk pnpm exec prettier --check server/db/schema.postgres.ts server/utils/events.ts server/utils/project-gsc-sync.ts server/workers/processors/gsc-backfill.ts 'server/api/projects/[cuid]/syncs.get.ts' 'server/api/projects/[cuid]/syncs/events.get.ts' 'app/pages/project/[project]/settings/syncs.vue'
```

Expected: all checked files match Prettier.

- [ ] **Step 4: Browser verification**

Start the app if it is not already running:

```bash
rtk pnpm dev
```

Open the Syncs tab for a project and verify:

- No connected property shows setup state and no visible live-status text.
- Connected property shows one property block, backfill status, quota detail, and sync log.
- `GSC verbinden` is hidden while connected.
- `Verbindung löschen` opens a destructive modal warning that existing imported Search Console data for the project property will be deleted.
- `Sync starten` creates persisted log rows after refresh.
- `Ältere laden` appends older persisted log rows without replacing the current first page.

## Self-Review

Spec coverage:

- One property per project is covered by Task 1 schema/index, Task 3 API shape, and Task 6 UI.
- Initial load of important sync state is covered by Task 3 and Task 6.
- SSE as event-only refresh trigger is covered by Task 6.
- Persistent unlimited log with pagination is covered by Tasks 1, 2, 3, 4, and 6.
- Backfill period, data coverage, active status, and rows synced are covered by Tasks 3, 5, and 6.
- Removal of visible `Live verbunden`, `Account` primary UI, `Properties-Anzahl`, and multi-property tables is covered by Task 6.

Placeholder scan:

- This plan contains no open-ended implementation placeholders and no references to undefined helper names without a defining task.

Type consistency:

- `SyncLogEvent`, `SyncOverview`, `listProjectSyncEvents`, `getProjectByCuidForUser`, and `publishProjectEvent` option names are consistent across backend tests, routes, utilities, and frontend types.
