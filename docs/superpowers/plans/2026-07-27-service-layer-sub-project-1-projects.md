# Service Layer Sub-Project 1: Projects & Sync Domain — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the projects-and-sync data logic out of the REST endpoint and the MCP handlers into `server/services/` + `server/repositories/`, proving behavior is unchanged via the committed characterization snapshot — and fix the host-timezone bug in the freshness comparison on the way through.

**Architecture:** Repositories own Drizzle queries per table and return rows. Services take a `userId`, enforce ownership internally, and return domain objects with real `Date`s. Adapters (the endpoint, the MCP handlers) translate: session → `userId`, domain object → wire format, `ServiceError` → transport error. This is the first vertical slice; sub-projects 2–3 copy its shape.

**Tech Stack:** Nuxt 4 / Nitro (h3 1.15), Drizzle ORM + `postgres-js`, TimescaleDB, Vitest 3.2 (`unit` + `integration` projects), pnpm 10.

## Global Constraints

- Package manager is **pnpm**. Never `npm install` or `yarn`.
- `npx tsc --noEmit` must exit 0 before every commit.
- **The committed characterization snapshot must stay byte-identical.** `server/api/projects/__tests__/__snapshots__/index.characterization.itest.ts.snap` is the contract this sub-project exists to satisfy. If it changes, behavior changed — stop and report BLOCKED rather than re-recording it.
- Verify suites with the JSON reporter's `success` flag, not the printed test counts. A suite that fails to load reports zero failed _tests_ while `success` is false:
  ```bash
  npx vitest run --project integration --reporter=json --outputFile=/tmp/r.json >/dev/null 2>&1
  node -e 'const j=require("/tmp/r.json");console.log("success="+j.success+" suites "+j.numPassedTestSuites+"/"+j.numTotalTestSuites+" tests "+j.numPassedTests+"/"+j.numTotalTests)'
  ```
- Integration tests are `*.itest.ts`; unit tests are `*.test.ts` and must not touch a database.
- Never modify `DATABASE_URL`; never print or commit real credentials. `TEST_DATABASE_URL` is in the git-ignored `.env`.
- Do not weaken any guard in `server/test/env.ts` or `server/test/harness.ts`.
- Services must not import Drizzle table objects; repositories must not import services. The ESLint rules in `eslint.config.mjs` enforce the second as an error.
- `dev` is the integration branch. Branch for this work: `feat/service-layer-projects`, based on `dev`.
- **The developer's Postgres is shared across nine databases from several projects and has hit file-descriptor exhaustion under test load.** If a run dies with `No file descriptors available` (FATAL 53000), that is environmental: wait for the server to come back, re-run, and say so in your report. Do not "fix" it in code.

## Interfaces Produced (the shape sub-projects 2–3 will copy)

```ts
// server/services/errors.ts
export class ServiceError extends Error {
  constructor(readonly statusCode: number, message: string)
}

// server/repositories/project.repo.ts
findByCuidAndUser(projectCuid: string, userId: string): Promise<ProjectRow | null>
listByUserAfterId(userId: string, afterId: number | null, limit: number): Promise<ProjectRow[]>
listByUser(userId: string): Promise<ProjectRow[]>

// server/repositories/gsc-property.repo.ts
findByProjectIds(projectIds: number[]): Promise<GscPropertyRow[]>

// server/repositories/sync-job.repo.ts
latestCompletedByPropertyIds(propertyIds: number[]): Promise<{ projectId: number; lastSyncAt: Date | null }[]>

// server/repositories/gsc-daily.repo.ts
latestFetchedAtByPropertyIds(propertyIds: number[], sinceIsoDate: string): Promise<{ projectId: number; lastFetchedAt: Date | null }[]>

// server/repositories/mcp-project-context.repo.ts
listByProjectAndUser(projectId: number, userId: string): Promise<{ contextKey: string; content: string }[]>

// server/services/projects/ownership.ts
requireOwnedProject(userId: string, projectCuid: string): Promise<ProjectRow>   // throws ServiceError(404)

// server/services/projects/sync-status.ts
getProjectSyncStatuses(projectIds: number[], now?: Date): Promise<Map<number, ProjectSyncStatus>>
getProjectSyncStatus(projectId: number, now?: Date): Promise<ProjectSyncStatus>

// server/services/projects/list.ts
listProjectsForUser(userId: string, opts: { limit: number; afterId: number | null }): Promise<{ items: ProjectSummary[]; nextId: number | null }>

// server/services/projects/context.ts
getProjectContext(userId: string, projectCuid: string): Promise<ProjectContext>  // throws ServiceError(404)
```

---

### Task 1: ServiceError and the ownership service

**Files:**

- Create: `server/services/errors.ts`
- Create: `server/services/__tests__/errors.test.ts`
- Create: `server/repositories/project.repo.ts`
- Create: `server/services/projects/ownership.ts`
- Create: `server/services/projects/__tests__/ownership.itest.ts`

**Interfaces:**

- Consumes: nothing.
- Produces: `ServiceError`, `projectRepo.findByCuidAndUser`, `requireOwnedProject`.

`server/utils/mcp/tools/handlers.ts:32` currently has a private `findOwnedProject`, and four call sites hand-roll `Object.assign(new Error("Project not found"), { statusCode: 404 })`. This task replaces both with one implementation. Services cannot throw Nitro's `createError` — MCP is not HTTP — hence `ServiceError`.

- [ ] **Step 1: Write the failing unit test for ServiceError**

Create `server/services/__tests__/errors.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import { ServiceError } from "#server/services/errors";

describe("ServiceError", () => {
  it("carries a status code and message", () => {
    const error = new ServiceError(404, "Project not found");
    expect(error.statusCode).toBe(404);
    expect(error.message).toBe("Project not found");
  });

  it("is an Error subclass so instanceof and stack work", () => {
    const error = new ServiceError(400, "bad");
    expect(error).toBeInstanceOf(Error);
    expect(error.stack).toBeDefined();
    expect(error.name).toBe("ServiceError");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run --project unit server/services/__tests__/errors.test.ts`
Expected: FAIL — cannot resolve `#server/services/errors`.

- [ ] **Step 3: Implement ServiceError**

Create `server/services/errors.ts`:

```ts
/**
 * Transport-agnostic error thrown by services. Adapters translate it:
 * a Nitro endpoint into createError({ statusCode }), an MCP handler into an
 * Error carrying statusCode. Services cannot throw createError directly
 * because MCP is not HTTP.
 */
export class ServiceError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npx vitest run --project unit server/services/__tests__/errors.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Write the project repository**

Create `server/repositories/project.repo.ts`. Repositories return rows and never DTOs — no `toISOString()`, no rounding, no computed fields.

```ts
import { and, eq, gt } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";

export type ProjectRow = typeof projects.$inferSelect;

export async function findByCuidAndUser(
  projectCuid: string,
  userId: string,
): Promise<ProjectRow | null> {
  const rows = await db
    .select()
    .from(projects)
    .where(and(eq(projects.userId, userId), eq(projects.cuid, projectCuid)))
    .limit(1);
  return rows[0] ?? null;
}

export async function listByUser(userId: string): Promise<ProjectRow[]> {
  return db.select().from(projects).where(eq(projects.userId, userId));
}

/**
 * Keyset pagination by ascending id. `afterId` null starts from the beginning.
 * Returns at most `limit` rows; callers asking for limit+1 detect "more".
 */
export async function listByUserAfterId(
  userId: string,
  afterId: number | null,
  limit: number,
): Promise<ProjectRow[]> {
  const where =
    afterId === null
      ? eq(projects.userId, userId)
      : and(eq(projects.userId, userId), gt(projects.id, afterId));

  return db
    .select()
    .from(projects)
    .where(where)
    .orderBy(projects.id)
    .limit(limit);
}
```

- [ ] **Step 6: Write the failing ownership test**

Create `server/services/projects/__tests__/ownership.itest.ts`:

```ts
import { expect, it } from "vitest";

import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("requireOwnedProject", () => {
  it("returns the project when the user owns it", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const found = await requireOwnedProject(user.id, project.cuid);
      expect(found.id).toBe(project.id);
    });
  });

  it("throws ServiceError 404 when another user owns it", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const intruder = await makeUser();
      const project = await makeProject({ userId: owner.id });

      await expect(
        requireOwnedProject(intruder.id, project.cuid),
      ).rejects.toBeInstanceOf(ServiceError);
      await expect(
        requireOwnedProject(intruder.id, project.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("throws ServiceError 404 when the project does not exist", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      await expect(
        requireOwnedProject(user.id, "no-such-project"),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
```

Note the not-found and not-owned cases both produce 404 — that is deliberate, so the API does not leak which project cuids exist.

- [ ] **Step 7: Run it to verify it fails**

Run: `npx vitest run --project integration server/services/projects/__tests__/ownership.itest.ts`
Expected: FAIL — cannot resolve `#server/services/projects/ownership`.

- [ ] **Step 8: Implement the ownership service**

Create `server/services/projects/ownership.ts`:

```ts
import * as projectRepo from "#server/repositories/project.repo";
import { ServiceError } from "#server/services/errors";

/**
 * The single ownership check for project-scoped services. Because userId is a
 * required parameter, forgetting the check is a type error at the call site
 * rather than a silent data leak.
 *
 * Not-found and not-owned both raise 404 so the API does not disclose which
 * project cuids exist.
 */
export async function requireOwnedProject(
  userId: string,
  projectCuid: string,
): Promise<projectRepo.ProjectRow> {
  const project = await projectRepo.findByCuidAndUser(projectCuid, userId);
  if (!project) throw new ServiceError(404, "Project not found");
  return project;
}
```

- [ ] **Step 9: Run the tests**

Run: `npx vitest run --project integration server/services/projects/__tests__/ownership.itest.ts`
Expected: PASS (3 tests).

- [ ] **Step 10: Typecheck and commit**

```bash
npx tsc --noEmit
git add server/services server/repositories
git commit -m "feat(services): add ServiceError and the project ownership service"
```

---

### Task 2: Characterize the MCP project tools before moving them

**Files:**

- Create: `server/utils/mcp/tools/__tests__/projects.characterization.itest.ts`

**Interfaces:**

- Consumes: factories, `withCleanDb`, `describeIntegration`.
- Produces: a committed snapshot of `rankheld_list_projects` and `rankheld_get_project_context` output.

The REST endpoint has a characterization snapshot; the MCP tools do not. Tasks 5–6 rewire both. Without this, the MCP half of the refactor has no contract.

Read `server/utils/mcp/tools/handlers.ts:199-278` first — that is the code being frozen.

- [ ] **Step 1: Write the characterization test**

Create `server/utils/mcp/tools/__tests__/projects.characterization.itest.ts`:

```ts
import { expect, it } from "vitest";

import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("MCP project tools characterization", () => {
  it("matches the committed list + context contract", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "mcp-char-user" });

      const synced = await makeProject({
        userId: user.id,
        cuid: "mcp-char-synced",
        name: "Synced Project",
        rootUrl: "https://synced.example.com",
      });
      await makeGscProperty({
        projectId: synced.id,
        userId: user.id,
        propertyUrl: "sc-domain:synced.example.com",
        lastSyncAt: new Date("2026-07-14T03:00:00.000Z"),
        lastSyncStatus: "completed",
      });

      await makeProject({
        userId: user.id,
        cuid: "mcp-char-bare",
        name: "Bare Project",
        rootUrl: "https://bare.example.com",
      });

      const handlers = createRankheldMcpToolHandlers();
      const auth = authFor(user.id);

      const list = await handlers.rankheld_list_projects({
        input: { limit: 25 },
        auth,
      });
      const syncedContext = await handlers.rankheld_get_project_context({
        input: { project_cuid: "mcp-char-synced" },
        auth,
      });
      const bareContext = await handlers.rankheld_get_project_context({
        input: { project_cuid: "mcp-char-bare" },
        auth,
      });

      expect({
        list: {
          ...list,
          projects: [...list.projects].sort((a, b) =>
            a.cuid.localeCompare(b.cuid),
          ),
        },
        syncedContext,
        bareContext,
      }).toMatchSnapshot();
    });
  });

  it("refuses a project owned by someone else", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const intruder = await makeUser();
      const project = await makeProject({ userId: owner.id });

      const handlers = createRankheldMcpToolHandlers();

      await expect(
        handlers.rankheld_get_project_context({
          input: { project_cuid: project.cuid },
          auth: authFor(intruder.id),
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
```

Add this helper at the top of the file, below the imports — `createRankheldMcpToolHandlers()` returns tool functions keyed by tool name, each taking `{ input, auth }` where `auth` is an `McpRequestAuth` (`server/utils/mcp/auth.ts:6`):

```ts
import type { McpRequestAuth } from "#server/utils/mcp/auth";

const authFor = (userId: string): McpRequestAuth => ({
  userId,
  clientId: "characterization-client",
  scopes: [],
  resource: "https://example.com/mcp",
  tokenId: "characterization-token",
});
```

Note the repository returns `null` for a project the user does not own, but the tool wrapper at `server/utils/mcp/tools/projects.ts:84` converts that into a 404 — hence `rejects`, not `toBeNull()`. If `scopes: []` is rejected by a scope guard, read `server/utils/mcp/scope.ts` and supply the scopes those two tools require.

- [ ] **Step 2: Generate and eyeball the snapshot**

Run: `npx vitest run --project integration server/utils/mcp/tools/__tests__/projects.characterization.itest.ts`
Expected: PASS, `1 snapshot written`.

Read the generated `.snap`. Confirm: the synced project has a non-null `gscProperty` and `latestSyncAt`, the bare project has both null, and `syncStatus` is `"completed"` for the synced project and `null` for the bare one. **A snapshot with wrong values is a broken fixture, not a contract** — fix the fixture, delete the snapshot, regenerate.

- [ ] **Step 3: Re-run to prove stability**

Run the same command. Expected: `1 snapshot passed`, none written.

- [ ] **Step 4: Commit**

```bash
git add server/utils/mcp/tools/__tests__
git commit -m "test: characterize the MCP project tools before extraction"
```

---

### Task 3: Diagnose and fix the timestamp round-trip

**Files:**

- Create: `server/repositories/__tests__/timestamp-roundtrip.itest.ts`
- Create: `server/repositories/gsc-property.repo.ts`
- Create: `server/repositories/sync-job.repo.ts`
- Create: `server/repositories/gsc-daily.repo.ts`

**Interfaces:**

- Consumes: factories, harness.
- Produces: the three freshness repositories, each returning real `Date` values that represent the same instant regardless of host timezone.

**The bug** (recorded in `docs/superpowers/notes/2026-07-26-sub-project-0-followups.md`): `server/utils/project-sync-status.ts` compares `property.lastSyncAt` — a driver-built `Date` from a typed column — against `MAX(...)` aggregate results that arrive as **naive strings** (`"2026-07-14 03:05:00"`), which its `toDate()` feeds to `new Date()`, parsing them in **host-local** time. On a UTC+2 machine a genuinely newer `gsc_daily.fetched_at` can lose to an older `last_sync_at`.

The characterization snapshots **cannot** catch this: the integration project pins `TZ=UTC`, so local and UTC agree there. This task needs its own targeted test.

**Diagnose before fixing.** The exact shape of the discrepancy depends on how `postgres-js` parses `timestamp without time zone` for typed columns versus raw aggregates. Measure it, then fix what you measured.

- [ ] **Step 1: Write the diagnostic test**

Create `server/repositories/__tests__/timestamp-roundtrip.itest.ts`:

```ts
import { expect, it } from "vitest";
import { sql } from "drizzle-orm";

import { db } from "#server/db";
import { projectGscProperties } from "#server/db/schema.postgres";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const KNOWN = new Date("2026-07-14T03:00:00.000Z");

describeIntegration("timestamp round-trip", () => {
  it("returns the same instant from a typed column and from a MAX() aggregate", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: KNOWN,
      });

      const [typed] = await db
        .select({ lastSyncAt: projectGscProperties.lastSyncAt })
        .from(projectGscProperties);

      const [aggregate] = await db
        .select({
          lastSyncAt: sql<
            Date | string | null
          >`MAX(${projectGscProperties.lastSyncAt})`,
        })
        .from(projectGscProperties);

      const typedMs = typed!.lastSyncAt!.getTime();
      const aggregateMs = new Date(aggregate!.lastSyncAt as never).getTime();

      // Both must describe the same instant. Before the fix these differ by the
      // host UTC offset whenever TZ is not UTC.
      expect(aggregateMs).toBe(typedMs);
    });
  });
});
```

- [ ] **Step 2: Run it under a NON-UTC timezone to expose the bug**

The integration project pins `TZ=UTC`, which hides this. Force a different zone for one run:

```bash
TZ=Europe/Berlin npx vitest run --project integration server/repositories/__tests__/timestamp-roundtrip.itest.ts
```

Record the actual numbers in your report: what the typed column returned, what the aggregate returned, and the delta. **If the test PASSES here**, the bug is not what the note describes — stop, report exactly what you measured, and do not invent a fix for a bug that is not there.

- [ ] **Step 3: Write the repositories with an explicit, timezone-safe mapping**

Create the three repositories. Every timestamp a repository returns must be a real `Date` describing the correct instant. Whatever Step 2 measured determines how you achieve that — the two straightforward options are casting the aggregate in SQL so the driver applies the same parser as the typed column, or normalizing naive strings explicitly as UTC in one shared helper. Pick one, apply it consistently in all three repositories, and write a comment explaining which discrepancy it corrects.

`server/repositories/gsc-property.repo.ts`:

```ts
import { inArray } from "drizzle-orm";

import { db } from "#server/db";
import { projectGscProperties } from "#server/db/schema.postgres";

export type GscPropertyRow = {
  id: number;
  projectId: number;
  propertyUrl: string;
  lastSyncAt: Date | null;
  lastSyncStatus: string | null;
};

export async function findByProjectIds(
  projectIds: number[],
): Promise<GscPropertyRow[]> {
  if (projectIds.length === 0) return [];
  return db
    .select({
      id: projectGscProperties.id,
      projectId: projectGscProperties.projectId,
      propertyUrl: projectGscProperties.propertyUrl,
      lastSyncAt: projectGscProperties.lastSyncAt,
      lastSyncStatus: projectGscProperties.lastSyncStatus,
    })
    .from(projectGscProperties)
    .where(inArray(projectGscProperties.projectId, projectIds));
}
```

`server/repositories/sync-job.repo.ts` exposes `latestCompletedByPropertyIds(propertyIds)` returning `{ projectId, lastSyncAt: Date | null }[]`, grouping `MAX(completed_at)` by project for jobs whose `status` is `"completed"` — the same predicate as `server/utils/project-sync-status.ts:99-113`.

`server/repositories/gsc-daily.repo.ts` exposes `latestFetchedAtByPropertyIds(propertyIds, sinceIsoDate)` returning `{ projectId, lastFetchedAt: Date | null }[]`, joining `gsc_daily` to `project_gsc_properties` and grouping `MAX(fetched_at)` by project.

**The `sinceIsoDate` bound is mandatory and must stay a parameter.** `gsc_daily` is chunked by `date`; an unbounded `MAX(fetched_at)` Append-scans every chunk and transiently fails with `53200 out_of_memory`. See `server/utils/date-window.ts`.

- [ ] **Step 4: Re-run the diagnostic under a non-UTC timezone**

```bash
TZ=Europe/Berlin npx vitest run --project integration server/repositories/__tests__/timestamp-roundtrip.itest.ts
```

Expected: PASS. Then extend the test to cover the repositories themselves — seed a property whose `lastSyncAt` is older than a `gsc_daily.fetched_at`, and assert `latestFetchedAtByPropertyIds` returns the later instant under `TZ=Europe/Berlin`. That is the actual regression guard; the raw round-trip test only proves the mechanism.

- [ ] **Step 5: Full suites and commit**

```bash
npx tsc --noEmit
npx vitest run --project integration    # check success flag per Global Constraints
git add server/repositories
git commit -m "fix(repositories): return timezone-correct instants from freshness aggregates"
```

---

### Task 4: The sync-status service

**Files:**

- Create: `server/services/projects/sync-status.ts`
- Create: `server/services/projects/__tests__/sync-status.itest.ts`

**Interfaces:**

- Consumes: the three repositories from Task 3.
- Produces: `getProjectSyncStatuses(projectIds, now?)`, `getProjectSyncStatus(projectId, now?)`, and the `ProjectSyncStatus` type.

Port the logic from `server/utils/project-sync-status.ts` — read it in full first. Preserve exactly:

- `syncStatus` is `null` when no property is attached, `"not-started"` when a property exists but never synced, otherwise the property's `lastSyncStatus`.
- `latestSyncAt` is the newest of: the property's `lastSyncAt`, the newest completed sync job, and the newest fetched `gsc_daily` row within the lookback window.
- `FRESHNESS_LOOKBACK_DAYS = 30`.

Change exactly two things: the queries move to repositories, and the window is computed from an injected `now` (defaulting to `new Date()` at the boundary) so tests can pin it.

- [ ] **Step 1: Write the failing test**

Create `server/services/projects/__tests__/sync-status.itest.ts`:

```ts
import { expect, it } from "vitest";

import {
  getProjectSyncStatus,
  getProjectSyncStatuses,
} from "#server/services/projects/sync-status";
import {
  makeDaily,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2026-07-15T12:00:00.000Z");

describeIntegration("getProjectSyncStatus", () => {
  it("reports nulls for a project with no GSC property", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status).toEqual({
        projectId: project.id,
        gscProperty: null,
        syncStatus: null,
        latestSyncAt: null,
      });
    });
  });

  it("reports not-started for an attached property that never synced", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        propertyUrl: "sc-domain:example.com",
        lastSyncAt: null,
        lastSyncStatus: null,
      });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status.syncStatus).toBe("not-started");
      expect(status.gscProperty).toBe("sc-domain:example.com");
      expect(status.latestSyncAt).toBeNull();
    });
  });

  it("passes through the property's own sync status", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncStatus: "completed",
      });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status.syncStatus).toBe("completed");
    });
  });

  it("takes the newest of the property stamp and the fetched GSC row", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: new Date("2026-07-14T03:00:00.000Z"),
        lastSyncStatus: "completed",
      });

      const laterFetch = new Date("2026-07-14T09:00:00.000Z");
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-13",
        fetchedAt: laterFetch,
      });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status.latestSyncAt?.toISOString()).toBe(laterFetch.toISOString());
    });
  });

  it("ignores gsc_daily rows outside the 30-day window", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: new Date("2026-07-14T03:00:00.000Z"),
        lastSyncStatus: "completed",
      });

      // 2026-05-01 is far outside the 30 days before NOW, so its very recent
      // fetchedAt must not count.
      await makeDaily({
        propertyId: property.id,
        date: "2026-05-01",
        fetchedAt: new Date("2026-07-15T11:00:00.000Z"),
      });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status.latestSyncAt?.toISOString()).toBe(
        "2026-07-14T03:00:00.000Z",
      );
    });
  });

  it("returns an empty map for no project ids", async () => {
    const statuses = await getProjectSyncStatuses([], NOW);
    expect(statuses.size).toBe(0);
  });
});
```

The window test is the one that matters most: it proves `now` is genuinely injected rather than read from the wall clock.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run --project integration server/services/projects/__tests__/sync-status.itest.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the service**

Create `server/services/projects/sync-status.ts`. It imports only repositories and `#server/utils/date-window` — no Drizzle tables, no `#server/db`.

```ts
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as syncJobRepo from "#server/repositories/sync-job.repo";
import { subtractDaysIso } from "#server/utils/date-window";

const FRESHNESS_LOOKBACK_DAYS = 30;

export type ProjectSyncStatus = {
  projectId: number;
  gscProperty: string | null;
  syncStatus: string | null;
  latestSyncAt: Date | null;
};
```

Keep the "newest wins" merge as a small pure helper so it can be reasoned about without a database.

- [ ] **Step 4: Run the tests, then the whole integration suite**

```bash
npx vitest run --project integration server/services/projects/__tests__/sync-status.itest.ts
npx vitest run --project integration   # success flag, per Global Constraints
```

- [ ] **Step 5: Typecheck and commit**

```bash
npx tsc --noEmit
git add server/services/projects
git commit -m "feat(services): add the project sync-status service"
```

---

### Task 5: Rewire the REST endpoint

**Files:**

- Modify: `server/api/projects/index.get.ts`
- Create: `server/services/projects/list.ts`

**Interfaces:**

- Consumes: `projectRepo.listByUser`, the sync-status service.
- Produces: `listProjectsForUser(userId)` returning domain objects; the endpoint becomes a thin adapter.

**The characterization snapshot is the gate.** It must pass byte-identical after this task.

Read `server/api/projects/index.get.ts` in full first. Preserve every wire-format detail, because the snapshot encodes them:

- field renames `cuid → id`, `rootUrl → domain`
- `avgCtr` and `avgPosition` rounded to 2 decimals; `avgCtr` is a percentage
- **`clicks` and `impressions` come back as STRINGS** (Postgres `SUM()` → bigint → `postgres-js` string) while the empty case yields numeric `0`. This is a known pre-existing inconsistency, deliberately frozen. Do NOT normalize it — that would change the snapshot.
- `verifiedAt` is the creation date, `YYYY-MM-DD`
- the 30-day metrics window
- the early return `{ projects: [] }` when the user has no projects

The 30-day metrics aggregation is list-page-specific; it may stay in the endpoint or move into the service, but its output must not change.

- [ ] **Step 1: Confirm the snapshot passes before you touch anything**

```bash
npx vitest run --project integration server/api/projects/__tests__/index.characterization.itest.ts
```

Expected: PASS. This is your baseline — if it is not green now, stop and report BLOCKED.

- [ ] **Step 2: Move the logic behind the service, leaving the endpoint as an adapter**

The endpoint keeps: session retrieval, the 401, and serialization. Everything touching the database goes behind `#server/services/projects/*`. When done, `server/api/projects/index.get.ts` must not import `#server/db` or any table object — that is the ESLint boundary rule, and this endpoint is one of the 99 catalogued violations.

- [ ] **Step 3: The snapshot must be byte-identical**

```bash
npx vitest run --project integration server/api/projects/__tests__/index.characterization.itest.ts
git diff --stat -- '*.snap'
```

Expected: PASS, and the `git diff --stat` output EMPTY. A changed snapshot means behavior changed: **stop and report BLOCKED.** Never re-record it to make the test pass.

- [ ] **Step 4: Confirm the violation count dropped**

```bash
npx eslint server/api server/utils/mcp --format json --output-file /tmp/l.json >/dev/null 2>&1
node -e 'const r=require("/tmp/l.json");console.log("warnings="+r.reduce((s,f)=>s+f.warningCount,0))'
```

Expected: fewer than 99. Record the new number.

- [ ] **Step 5: Full suites, typecheck, commit**

```bash
npx tsc --noEmit
npx vitest run --project unit          # success flag
npx vitest run --project integration   # success flag
git add server/api/projects/index.get.ts server/services/projects
git commit -m "refactor(api): serve the project list from the service layer"
```

---

### Task 6: Rewire the MCP project tools

**Files:**

- Modify: `server/utils/mcp/tools/handlers.ts`
- Create: `server/repositories/mcp-project-context.repo.ts`
- Create: `server/services/projects/context.ts`

**Interfaces:**

- Consumes: `requireOwnedProject`, the sync-status service, `projectRepo.listByUserAfterId`, `mcpProjectContextRepo.listByProjectAndUser`.
- Produces: `getProjectContext(userId, projectCuid)`; `projectRepository` in handlers.ts becomes a thin adapter.

**Task 2's MCP snapshot is the gate here.** It must pass byte-identical.

**One deliberate behavior change in this task — the only one.** Task 2 discovered a real off-by-one in the existing cursor pagination: `nextCursor` is set to `rows[limit].id`, the id of the first EXCLUDED row, while the next page queries `id > cursor`. That row is therefore skipped and appears on no page at all. The committed snapshot proves it — with four projects at `limit: 2`, page one returns `a, b`, page two returns `d`, and `c` is lost. This is silent data loss, not a cosmetic quirk, so fix it here: the cursor must be the id of the LAST INCLUDED row.

Because the snapshot froze the buggy behavior, this is the one case where re-recording is correct rather than forbidden. Update the pagination snapshot deliberately, in its own commit, with a message explaining the change; the new snapshot must show pages `a, b` then `c, d` with nothing missing. **Every other snapshot entry must stay byte-identical.**

Add a **completeness assertion** while you are there. The existing test checks only that pages do not overlap, which a lossy implementation also satisfies — that is precisely how this bug survived. Walk the cursor to exhaustion and assert the union of all pages equals the full set of seeded project cuids. Non-overlap plus completeness is what makes pagination provably correct.

Preserve exactly:

- keyset pagination by ascending `id`, fetching `limit + 1` to detect "more"; the cursor is the stringified id
- `persistedContext` joins rows as `## <contextKey>\n\n<content>` separated by `\n\n`, ordered by `contextKey`, and is `null` when there are no rows
- `latestSyncAt` serialized as an ISO string
- `getProjectContextForUser` returns **null** for a project the user does not own — the tool wrapper in `server/utils/mcp/tools/projects.ts:84` turns that into the 404. Do not make the service throw here unless you also update that wrapper; the snapshot covers this case.

Also in this task: delete the now-unused `findOwnedProject` from `handlers.ts:32` and replace the hand-rolled `Object.assign(new Error(...), { statusCode: 404 })` sites in the same file with `ServiceError`, adding the translation at the adapter boundary.

- [ ] **Step 1: Confirm both snapshots pass first**

```bash
npx vitest run --project integration server/utils/mcp/tools/__tests__/projects.characterization.itest.ts
```

Expected: PASS. Baseline.

- [ ] **Step 2: Extract the context repository and service**

`server/repositories/mcp-project-context.repo.ts` exposes `listByProjectAndUser(projectId, userId)` ordered by `contextKey`. `server/services/projects/context.ts` composes `requireOwnedProject` + sync-status + that repository into a domain object with a real `Date` for `latestSyncAt`; the adapter serializes.

- [ ] **Step 3: Rewire handlers.ts and verify both snapshots**

```bash
npx vitest run --project integration
git diff --stat -- '*.snap'
```

Expected: suites green (check the `success` flag) and the snapshot diff EMPTY. Any snapshot change → **BLOCKED**.

- [ ] **Step 4: Confirm handlers.ts no longer queries the database for projects**

```bash
rg -n "from \"#server/db\"|projects\b" server/utils/mcp/tools/handlers.ts | head -20
```

The remaining `#server/db` usage should belong to the other repositories in that file (performance, annotations, sync events), which sub-projects 2–3 handle. The project repository object must be free of Drizzle.

- [ ] **Step 5: Full suites, typecheck, commit**

```bash
npx tsc --noEmit
npx vitest run --project unit          # success flag
npx vitest run --project integration   # success flag
git commit -am "refactor(mcp): serve project tools from the service layer"
```

---

### Task 7: Retire the old module and update the baseline

**Files:**

- Delete: `server/utils/project-sync-status.ts`
- Modify: `docs/superpowers/notes/2026-07-26-layering-violations.md`
- Modify: `docs/superpowers/notes/2026-07-26-sub-project-0-followups.md`

**Interfaces:**

- Consumes: everything above.
- Produces: a single implementation of sync status, and an updated violation count.

- [ ] **Step 1: Prove nothing imports the old module**

```bash
rg -n "project-sync-status" --glob '!*.md' .
```

Expected: no hits outside the file itself. If anything still imports it, rewire that caller first.

- [ ] **Step 2: Delete it and re-run everything**

```bash
git rm server/utils/project-sync-status.ts
npx tsc --noEmit
npx vitest run --project unit          # success flag
npx vitest run --project integration   # success flag
git diff --stat -- '*.snap'            # must be empty
```

- [ ] **Step 3: Update the violation baseline**

Re-run the count from Task 5 Step 4 and update `docs/superpowers/notes/2026-07-26-layering-violations.md` with the new total, noting which files sub-project 1 cleared.

- [ ] **Step 4: Update the follow-ups note**

In `docs/superpowers/notes/2026-07-26-sub-project-0-followups.md`, mark the timezone bug **fixed** (naming the test that guards it) and leave the string-typed `clicks`/`impressions` finding open, since it is deliberately still frozen.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "refactor: retire server/utils/project-sync-status.ts"
```

---

## Exit Criteria

All must hold before merging into `dev`:

1. `npx tsc --noEmit` exits 0.
2. Both Vitest projects report `success: true` via the JSON reporter — not merely a zero failed-test count.
3. **Both characterization snapshots are byte-identical to their committed versions.** `git diff -- '*.snap'` is empty.
4. `server/api/projects/index.get.ts` and the `projectRepository` in `server/utils/mcp/tools/handlers.ts` import no Drizzle tables and no `#server/db`.
5. The ESLint warning count is below 99 and the baseline document records the new number.
6. `server/utils/project-sync-status.ts` no longer exists, and nothing references it.
7. The timezone regression test passes under `TZ=Europe/Berlin`, not only under the pinned UTC.

## Notes for Sub-Project 2

- The endpoint mock in `server/test/endpoint.ts` supports `event.headers` only. Sub-project 2 targets `overview.get.ts` (1148 lines), `queries.get.ts`, `pages/[slug].get.ts` and others that use `getQuery`/`getRouterParam` — **extend `buildEvent` before characterizing them**, or their snapshots will be meaningless.
- This sub-project establishes the file layout and the `ServiceError` translation pattern. Copy it rather than inventing a second convention.
