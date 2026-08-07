# Service Layer Sub-Project 0: Test Harness + Lint Boundaries — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an integration-test harness backed by a dedicated test database, able to invoke REST endpoints and snapshot their responses, plus ESLint rules that catalogue every layering violation — so sub-projects 1–3 can extract services with proof that behavior did not change.

**Architecture:** The test database `rankheld_aio_test` lives on the developer's existing shared TimescaleDB instance (`databases-postgres-1`, localhost:5432), alongside other projects' databases — so the environment guard enforces both a URL distinct from `DATABASE_URL` and a database name ending in `_test`. Vitest gains a second project, `integration`, whose setup file rewrites `process.env.DATABASE_URL` to `TEST_DATABASE_URL` before `#server/db` is imported, so endpoints and services under test transparently hit the test database. Endpoints are invoked in-process by installing real `h3` functions as globals, replacing the Nitro auto-imports that do not exist under Vitest. ESLint `no-restricted-imports` rules land in warn mode.

**Tech Stack:** Vitest 3.2 (`test.projects`), Drizzle ORM + `postgres-js`, TimescaleDB (`timescale/timescaledb:latest-pg18`), h3 1.15.x, ESLint flat config via `withNuxt`, pnpm 10.

## Global Constraints

- Package manager is **pnpm**. Never invoke `npm install` or `yarn`.
- Integration tests read **`TEST_DATABASE_URL`**, never `DATABASE_URL`. The harness must refuse to run when the two are equal.
- Missing `TEST_DATABASE_URL` **skips loudly** locally and is a **hard failure** when `process.env.CI === "true"`.
- No new database enum types. Enum-like values are TEXT columns; unions live in TypeScript. (Project rule.)
- Never add `#` comment lines inside a docker-compose `environment:` block. (Project rule.)
- Branch for this work is `feat/service-layer-harness`, based on `dev`. `dev` is the integration branch; never merge a feature branch directly into `main`.
- Typecheck command is `npx tsc --noEmit`. It must exit 0 before any commit.
- Existing test files use `*.test.ts`; new **integration** tests use `*.itest.ts` so the two Vitest projects can select them apart.
- Migration SQL is hand-written (`db:generate` snapshots are frozen at 0006). This plan adds **no** migrations.

---

### Task 1: Test database scripts and documentation

**Files:**

- Modify: `package.json` scripts block (after `"db:studio"`)
- Create: `.env.test.example`

**Interfaces:**

- Consumes: nothing (first task).
- Produces: the scripts `db:test:migrate` and `test:integration`, and a documented `TEST_DATABASE_URL`.

**Already done by the controller — do not redo:**

The developer runs a shared TimescaleDB container (`databases-postgres-1`, image `timescale/timescaledb:2.27.1-pg18`) on `localhost:5432`, hosting nine databases across several projects. Rather than adding a second container, the test database `rankheld_aio_test` has been created on that instance, following the existing `*_test` convention already used by sibling projects. Migrations are applied (55 tables). `TEST_DATABASE_URL` is set in the worktree's git-ignored `.env`.

Because `vitest.config.ts` imports `dotenv/config`, `TEST_DATABASE_URL` is available to tests automatically — **no test command in this plan needs an inline `TEST_DATABASE_URL=` prefix.**

Do not add a `postgres-test` service to `docker-compose.yml`, and do not change `DATABASE_URL`.

- [ ] **Step 1: Add the test scripts**

In `package.json`, inside `"scripts"`, after `"db:studio"`:

```json
    "db:test:migrate": "DATABASE_URL=$TEST_DATABASE_URL tsx server/db/migrate.ts",
    "test:integration": "vitest run --project integration",
    "test:unit": "vitest run --project unit"
```

- [ ] **Step 2: Document the variable**

Create `.env.test.example`:

```
TEST_DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/rankheld_aio_test
```

Use that literal placeholder text. Never commit real credentials — the working value lives in the git-ignored `.env`.

- [ ] **Step 3: Verify the test database is reachable and migrated**

Run:

```bash
docker exec databases-postgres-1 psql -U adonisjs -d rankheld_aio_test -tc "select count(*) from information_schema.tables where table_schema='public'"
```

Expected: `55`.

- [ ] **Step 4: Commit**

```bash
git add package.json .env.test.example
git commit -m "test: add test database scripts and env documentation"
```

---

### Task 2: Test environment guard

**Files:**

- Create: `server/test/env.ts`
- Create: `server/test/__tests__/env.test.ts`

**Interfaces:**

- Consumes: nothing.
- Produces: `resolveTestDatabaseUrl(env: NodeJS.ProcessEnv): string | null` — returns the test URL, returns `null` when unset outside CI, throws when unset in CI, and throws when it equals `DATABASE_URL`.

This module is the safety interlock. Everything else in the harness routes through it, so a misconfigured machine can never point integration tests at the development database.

- [ ] **Step 1: Write the failing test**

Create `server/test/__tests__/env.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import { resolveTestDatabaseUrl } from "#server/test/env";

const TEST_URL = "postgres://app:app@127.0.0.1:5433/app_test";
const DEV_URL = "postgres://app:app@127.0.0.1:5432/app";

describe("resolveTestDatabaseUrl", () => {
  it("returns the test url when set and distinct from DATABASE_URL", () => {
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: TEST_URL,
        DATABASE_URL: DEV_URL,
      }),
    ).toBe(TEST_URL);
  });

  it("returns null when unset outside CI", () => {
    expect(resolveTestDatabaseUrl({ DATABASE_URL: DEV_URL })).toBeNull();
  });

  it("throws when unset in CI", () => {
    expect(() =>
      resolveTestDatabaseUrl({ CI: "true", DATABASE_URL: DEV_URL }),
    ).toThrow(/TEST_DATABASE_URL is required in CI/);
  });

  it("throws when it matches DATABASE_URL", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: DEV_URL,
        DATABASE_URL: DEV_URL,
      }),
    ).toThrow(/must not equal DATABASE_URL/);
  });

  it("ignores surrounding whitespace when comparing urls", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: ` ${DEV_URL} `,
        DATABASE_URL: DEV_URL,
      }),
    ).toThrow(/must not equal DATABASE_URL/);
  });

  it("rejects a database whose name does not end in _test", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "postgres://app:app@localhost:5432/rankheld_d4s",
        DATABASE_URL: DEV_URL,
      }),
    ).toThrow(/must name a database ending in _test/);
  });

  it("accepts a _test database on the shared instance", () => {
    const shared = "postgres://app:app@localhost:5432/rankheld_aio_test";
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: shared,
        DATABASE_URL: DEV_URL,
      }),
    ).toBe(shared);
  });

  it("ignores query parameters when checking the database name", () => {
    const shared =
      "postgres://app:app@localhost:5432/rankheld_aio_test?sslmode=disable";
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: shared,
        DATABASE_URL: DEV_URL,
      }),
    ).toBe(shared);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run server/test/__tests__/env.test.ts`

Expected: FAIL — cannot resolve `#server/test/env`.

- [ ] **Step 3: Write the implementation**

Create `server/test/env.ts`:

```ts
/**
 * Resolves the integration-test database URL.
 *
 * The harness TRUNCATEs every table it knows about, and the developer's
 * Postgres instance is shared across several projects' databases. Two guards
 * stand between a typo and someone else's data: the URL must differ from
 * DATABASE_URL, and the database name must end in _test.
 *
 * A missing URL is tolerated locally (suites skip loudly) but fatal in CI,
 * where a silent skip would let a refactor land green while verifying nothing.
 */
export function resolveTestDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const testUrl = env.TEST_DATABASE_URL?.trim();
  const devUrl = env.DATABASE_URL?.trim();

  if (!testUrl) {
    if (env.CI === "true") {
      throw new Error(
        "TEST_DATABASE_URL is required in CI. Integration tests must not be skipped silently.",
      );
    }
    return null;
  }

  if (devUrl && testUrl === devUrl) {
    throw new Error(
      "TEST_DATABASE_URL must not equal DATABASE_URL. Integration tests truncate every table.",
    );
  }

  const databaseName = testUrl.split("/").pop()?.split("?")[0] ?? "";
  if (!databaseName.endsWith("_test")) {
    throw new Error(
      `TEST_DATABASE_URL must name a database ending in _test (got "${databaseName}"). ` +
        "The Postgres instance is shared with other projects and the harness truncates tables.",
    );
  }

  return testUrl;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run server/test/__tests__/env.test.ts`

Expected: PASS (5 tests).

- [ ] **Step 5: Typecheck and commit**

```bash
npx tsc --noEmit
git add server/test/env.ts server/test/__tests__/env.test.ts
git commit -m "test: add test database environment guard"
```

---

### Task 3: Vitest integration project with migrated database

**Files:**

- Modify: `vitest.config.ts` (whole `test` block, lines 8-21)
- Create: `server/test/global-setup.ts`
- Create: `server/test/setup-integration.ts`
- Create: `server/test/__tests__/canary.itest.ts`

**Interfaces:**

- Consumes: `resolveTestDatabaseUrl` from Task 2.
- Produces: two Vitest projects named `unit` and `integration`; the `integration` project has `DATABASE_URL` rewritten to the test URL before any module import, and migrations applied once per run.

The rewrite must happen in `setupFiles`, which Vitest executes before the test module graph is imported. `server/db/index.ts:13-21` reads `DATABASE_URL` and opens a connection at import time, so a later assignment would be too late.

- [ ] **Step 1: Write the failing canary test**

Create `server/test/__tests__/canary.itest.ts`:

```ts
import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";

import { db } from "#server/db";

describe("integration harness", () => {
  it("connects to the test database, not the dev database", async () => {
    const rows = await db.execute<{ current_database: string }>(
      sql`select current_database()`,
    );
    expect(rows[0]?.current_database).toBe("rankheld_aio_test");
  });

  it("has the projects table from migrations", async () => {
    const rows = await db.execute<{ count: string }>(
      sql`select count(*)::text as count from projects`,
    );
    expect(rows[0]?.count).toBeDefined();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run server/test/__tests__/canary.itest.ts`

Expected: FAIL — the file is not matched by the current `include` patterns (`0 tests`), or it connects to the dev database and returns `app`.

- [ ] **Step 3: Write the global setup that applies migrations**

Create `server/test/global-setup.ts`:

```ts
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { resolveTestDatabaseUrl } from "./env";

/**
 * Runs once per Vitest invocation, before any worker starts. Applying
 * migrations here keeps individual suites from racing each other.
 */
export default async function setup() {
  const url = resolveTestDatabaseUrl();
  if (!url) {
    console.warn(
      "\n[integration] TEST_DATABASE_URL is not set — integration tests will skip.\n" +
        "Set TEST_DATABASE_URL in .env to enable them.\n",
    );
    return;
  }

  const client = postgres(url, { max: 1 });
  try {
    await migrate(drizzle(client), {
      migrationsFolder: "./server/db/migrations/postgres",
    });
  } finally {
    await client.end();
  }
}
```

- [ ] **Step 4: Write the setup file that redirects the database connection**

Create `server/test/setup-integration.ts`:

```ts
import { resolveTestDatabaseUrl } from "./env";

/**
 * Runs before the test module graph is imported. server/db/index.ts reads
 * DATABASE_URL and opens its connection at import time, so the rewrite must
 * happen here rather than inside a beforeAll hook.
 */
const url = resolveTestDatabaseUrl();

if (url) {
  process.env.DATABASE_URL = url;
} else {
  process.env.DATABASE_URL ??= "postgres://unset:unset@127.0.0.1:1/unset";
}

export const integrationDatabaseUrl = url;
```

- [ ] **Step 5: Split vitest.config.ts into unit and integration projects**

Replace the `test` block in `vitest.config.ts` (keep the existing `resolve.alias` block untouched, and add the `#server/test` alias) so the file reads:

```ts
import { fileURLToPath } from "node:url";
import "dotenv/config";
import { defineConfig } from "vitest/config";

const resolvePath = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

const alias = {
  "#server": resolvePath("./server"),
  "#shared": resolvePath("./shared"),
  "~~": resolvePath("./"),
  "@@": resolvePath("./"),
  "~": resolvePath("./app"),
  "@": resolvePath("./app"),
};

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          environment: "node",
          globals: true,
          include: [
            "server/**/*.test.ts",
            "server/**/__tests__/**/*.ts",
            "app/**/*.test.ts",
            "app/**/__tests__/**/*.ts",
            "shared/**/*.test.ts",
            "shared/**/__tests__/**/*.ts",
            "i18n/**/*.test.ts",
            "i18n/**/__tests__/**/*.ts",
          ],
          exclude: ["**/node_modules/**", "**/*.itest.ts"],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "integration",
          environment: "node",
          globals: true,
          include: ["server/**/*.itest.ts"],
          globalSetup: ["./server/test/global-setup.ts"],
          setupFiles: ["./server/test/setup-integration.ts"],
          fileParallelism: false,
        },
      },
    ],
  },
  resolve: { alias },
});
```

`fileParallelism: false` matters: integration suites truncate shared tables, so parallel files would clobber each other.

- [ ] **Step 6: Run the canary with the test database configured**

Run:

```bash
npx vitest run --project integration
```

Expected: PASS (2 tests), with `current_database()` returning `rankheld_aio_test`.

- [ ] **Step 7: Verify the unit project still passes and excludes .itest.ts**

Run: `npx vitest run --project unit`

Expected: the previously passing suites still pass, and the canary is not among them.

- [ ] **Step 8: Commit**

```bash
git add vitest.config.ts server/test/global-setup.ts server/test/setup-integration.ts server/test/__tests__/canary.itest.ts
git commit -m "test: add integration vitest project backed by test database"
```

---

### Task 4: Deterministic fixture factories

**Files:**

- Create: `server/test/factories.ts`
- Create: `server/test/__tests__/factories.itest.ts`

**Interfaces:**

- Consumes: the `integration` Vitest project from Task 3.
- Produces:
  - `makeUser(overrides?: Partial<NewUser>): Promise<{ id: string }>`
  - `makeProject(input: { userId: string } & Partial<NewProject>): Promise<{ id: number; cuid: string }>`
  - `makeGscProperty(input: { projectId: number } & Partial<NewProperty>): Promise<{ id: number; cuid: string }>`
  - `makeDaily(input: { propertyId: number; date: string; clicks?: number; impressions?: number; ctr?: number; position?: number; fetchedAt?: Date }): Promise<void>`
  - `FIXED_NOW: Date` — the pinned clock all fixtures and assertions use.

Fixtures must be deterministic: no `Date.now()`, no random ids. Snapshots that embed a moving clock rot within a day.

- [ ] **Step 1: Write the failing test**

Create `server/test/__tests__/factories.itest.ts`:

```ts
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import {
  FIXED_NOW,
  makeDaily,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { withCleanDb } from "#server/test/harness";

describe("factories", () => {
  it("creates a project owned by a user", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const [row] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, project.id));

      expect(row?.userId).toBe(user.id);
      expect(row?.rootUrl).toBe("https://example.com");
    });
  });

  it("creates a property with daily rows at a pinned clock", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({ projectId: project.id });

      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
      });

      expect(FIXED_NOW.toISOString()).toBe("2026-07-15T12:00:00.000Z");
    });
  });
});
```

Note this test consumes `withCleanDb` from Task 5. Implement Task 5 before running it — the two tasks are split for review, not for execution order within this file.

- [ ] **Step 2: Write the factories**

Create `server/test/factories.ts`:

```ts
import { db } from "#server/db";
import {
  gscConnections,
  gscDaily,
  projectGscProperties,
  projects,
  user,
} from "#server/db/schema.postgres";

/** Pinned clock. Every fixture date is expressed relative to this instant. */
export const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");

let sequence = 0;
const nextSuffix = () => String(++sequence).padStart(4, "0");

export function resetFactorySequence() {
  sequence = 0;
}

export async function makeUser(
  overrides: { id?: string; email?: string } = {},
) {
  const suffix = nextSuffix();
  const id = overrides.id ?? `test-user-${suffix}`;

  await db
    .insert(user)
    .values({
      id,
      name: `Test User ${suffix}`,
      email: overrides.email ?? `test-user-${suffix}@example.com`,
      emailVerified: true,
    })
    .onConflictDoNothing();

  return { id };
}

export async function makeProject(input: {
  userId: string;
  cuid?: string;
  name?: string;
  rootUrl?: string;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(projects)
    .values({
      cuid: input.cuid ?? `test-project-${suffix}`,
      userId: input.userId,
      name: input.name ?? `Test Project ${suffix}`,
      rootUrl: input.rootUrl ?? "https://example.com",
    })
    .returning({ id: projects.id, cuid: projects.cuid });

  return row!;
}

export async function makeGscProperty(input: {
  projectId: number;
  userId?: string;
  propertyUrl?: string;
  propertyType?: string;
  lastSyncAt?: Date | null;
  lastSyncStatus?: string | null;
}) {
  const suffix = nextSuffix();

  let connectionId: number | null = null;
  if (input.userId) {
    const [connection] = await db
      .insert(gscConnections)
      .values({
        cuid: `test-conn-${suffix}`,
        userId: input.userId,
        googleAccountEmail: `gsc-${suffix}@example.com`,
        accessTokenEncrypted: "test-access",
        refreshTokenEncrypted: "test-refresh",
        scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
        expiresAt: new Date(FIXED_NOW.getTime() + 86_400_000),
      })
      .returning({ id: gscConnections.id });
    connectionId = connection!.id;
  }

  const [row] = await db
    .insert(projectGscProperties)
    .values({
      cuid: `test-property-${suffix}`,
      projectId: input.projectId,
      gscConnectionId: connectionId,
      propertyUrl: input.propertyUrl ?? "sc-domain:example.com",
      propertyType: input.propertyType ?? "domain",
      lastSyncAt: input.lastSyncAt ?? null,
      lastSyncStatus: input.lastSyncStatus ?? null,
    })
    .returning({
      id: projectGscProperties.id,
      cuid: projectGscProperties.cuid,
    });

  return row!;
}

export async function makeDaily(input: {
  propertyId: number;
  date: string;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  fetchedAt?: Date;
}) {
  await db
    .insert(gscDaily)
    .values({
      projectGscPropertyId: input.propertyId,
      date: input.date,
      clicks: input.clicks ?? 0,
      impressions: input.impressions ?? 0,
      ctr: input.ctr ?? 0,
      position: input.position ?? 0,
      fetchedAt: input.fetchedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}
```

- [ ] **Step 3: Run the test after Task 5 lands**

Run:

```bash
npx vitest run --project integration server/test/__tests__/factories.itest.ts
```

Expected: PASS (2 tests).

- [ ] **Step 4: Commit**

```bash
git add server/test/factories.ts server/test/__tests__/factories.itest.ts
git commit -m "test: add deterministic fixture factories"
```

---

### Task 5: withCleanDb harness

**Files:**

- Create: `server/test/harness.ts`

**Interfaces:**

- Consumes: `resetFactorySequence` from Task 4.
- Produces: `withCleanDb<T>(fn: () => Promise<T>): Promise<T>` — truncates all application tables, resets the factory sequence, runs `fn`.
- Produces: `describeIntegration` — a `describe` that skips with a printed warning when `TEST_DATABASE_URL` is unset.

Truncation, rather than transaction rollback, because endpoints under test open their own connections from the `postgres-js` pool and would not see uncommitted data.

- [ ] **Step 1: Write the implementation**

Create `server/test/harness.ts`:

```ts
import { sql } from "drizzle-orm";
import { describe } from "vitest";

import { db } from "#server/db";
import { resolveTestDatabaseUrl } from "./env";
import { resetFactorySequence } from "./factories";

/**
 * Every application table, children before parents. `drizzle_migrations` is
 * deliberately absent: truncating it would force a re-migration mid-run.
 */
const TABLES = [
  "mcp_project_contexts",
  "performance_annotation_keywords",
  "performance_annotation_pages",
  "performance_annotations",
  "gsc_daily_query",
  "gsc_daily_page",
  "gsc_daily",
  "sync_jobs",
  "sync_events",
  "project_gsc_properties",
  "gsc_connections",
  "projects",
  "user",
] as const;

export async function truncateAll() {
  await db.execute(
    sql.raw(
      `TRUNCATE TABLE ${TABLES.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`,
    ),
  );
}

export async function withCleanDb<T>(fn: () => Promise<T>): Promise<T> {
  await truncateAll();
  resetFactorySequence();
  return fn();
}

/**
 * describe() that skips loudly when the harness is not configured. In CI,
 * resolveTestDatabaseUrl throws instead, so a missing database fails the build.
 */
export const describeIntegration: typeof describe = ((
  name: string,
  fn: () => void,
) => {
  const url = resolveTestDatabaseUrl();
  if (!url) {
    console.warn(`[integration] skipping "${name}" — TEST_DATABASE_URL unset`);
    return describe.skip(name, fn);
  }
  return describe(name, fn);
}) as typeof describe;
```

- [ ] **Step 2: Verify truncation covers every table the tests touch**

Run:

```bash
docker exec databases-postgres-1 psql -U adonisjs -d rankheld_aio_test -c "\dt" | wc -l
```

Compare against the `TABLES` list. Any application table used by a factory but missing from `TABLES` leaves rows behind and makes suites order-dependent. Tables not touched by any fixture may be omitted; note the omission in a comment if you leave one out deliberately.

- [ ] **Step 3: Run the factories test from Task 4**

Run:

```bash
npx vitest run --project integration
```

Expected: PASS — canary (2) and factories (2).

- [ ] **Step 4: Run it a second time to prove idempotency**

Run the same command again. Expected: PASS with identical counts. A unique-constraint failure on the second run means truncation is incomplete.

- [ ] **Step 5: Typecheck and commit**

```bash
npx tsc --noEmit
git add server/test/harness.ts
git commit -m "test: add withCleanDb harness and integration describe guard"
```

---

### Task 6: In-process endpoint invocation shim

**Files:**

- Modify: `package.json` (devDependencies — add `h3`)
- Create: `server/test/endpoint.ts`
- Create: `server/test/__tests__/endpoint.itest.ts`

**Interfaces:**

- Consumes: `withCleanDb`, factories.
- Produces:
  - `installNitroGlobals(): void` — installs h3 functions as globals so endpoint modules can be imported under Vitest.
  - `callEndpoint<T>(handler: EventHandler, options?: { params?: Record<string, string>; query?: Record<string, string>; method?: string }): Promise<T>`
  - `mockSession(userId: string | null): void` — stubs `#server/utils/auth`.

Endpoint files call `defineEventHandler`, `createError`, `getQuery` and `getRouterParam` as Nitro auto-imports. Those do not exist under Vitest, which is why no existing test imports an endpoint. Nitro 2.13.4 depends on `h3@^1.15.11`, which exports all of them, but h3 is not hoisted to `node_modules/h3` — so it must be added as an explicit devDependency rather than assumed present.

- [ ] **Step 1: Add h3 as a devDependency**

Run:

```bash
pnpm add -D h3@^1.15.11
```

Verify the resolved version matches what Nitro uses:

```bash
node -e "import('h3').then(m => console.log(typeof m.defineEventHandler, typeof m.createEvent))"
```

Expected: `function function`.

- [ ] **Step 2: Write the failing test**

Create `server/test/__tests__/endpoint.itest.ts`:

```ts
import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("callEndpoint", () => {
  let handler: typeof import("#server/api/projects/index.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/index.get")).default;
  });

  it("returns the authenticated user's projects", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      await makeProject({ userId: user.id, name: "Visible Project" });

      mockSession(user.id);
      const result = await callEndpoint<{ projects: Array<{ name: string }> }>(
        handler,
      );

      expect(result.projects).toHaveLength(1);
      expect(result.projects[0]?.name).toBe("Visible Project");
    });
  });

  it("rejects an unauthenticated request with 401", async () => {
    await withCleanDb(async () => {
      mockSession(null);
      await expect(callEndpoint(handler)).rejects.toMatchObject({
        statusCode: 401,
      });
    });
  });

  it("does not leak another user's projects", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const intruder = await makeUser();
      await makeProject({ userId: owner.id, name: "Private Project" });

      mockSession(intruder.id);
      const result = await callEndpoint<{ projects: unknown[] }>(handler);

      expect(result.projects).toHaveLength(0);
    });
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run:

```bash
npx vitest run --project integration server/test/__tests__/endpoint.itest.ts
```

Expected: FAIL — cannot resolve `#server/test/endpoint`.

- [ ] **Step 4: Write the shim**

Create `server/test/endpoint.ts`:

```ts
import {
  createError,
  defineEventHandler,
  getHeader,
  getQuery,
  getRequestURL,
  getRouterParam,
  readBody,
  setResponseStatus,
  type EventHandler,
  type H3Event,
} from "h3";
import { vi } from "vitest";

/**
 * Endpoint modules call Nitro's auto-imported helpers, which do not exist under
 * Vitest. Installing the real h3 implementations as globals lets an endpoint be
 * imported and invoked in-process, with genuine h3 semantics rather than fakes.
 */
export function installNitroGlobals() {
  const globals = {
    defineEventHandler,
    createError,
    getQuery,
    getRouterParam,
    readBody,
    setResponseStatus,
    getHeader,
    getRequestURL,
  } as const;

  for (const [name, fn] of Object.entries(globals)) {
    (globalThis as Record<string, unknown>)[name] ??= fn;
  }
}

type CallOptions = {
  params?: Record<string, string>;
  query?: Record<string, string>;
  method?: string;
};

/**
 * Minimal H3Event good enough for read endpoints: router params, query string,
 * headers and method. Endpoints needing a request body should extend this.
 */
function buildEvent(options: CallOptions): H3Event {
  const query = new URLSearchParams(options.query ?? {}).toString();
  const path = `/api/test${query ? `?${query}` : ""}`;

  const event = {
    method: options.method ?? "GET",
    path,
    headers: new Headers(),
    context: { params: options.params ?? {} },
    node: {
      req: {
        method: options.method ?? "GET",
        url: path,
        headers: {},
      },
      res: {
        statusCode: 200,
        setHeader: () => undefined,
        getHeader: () => undefined,
      },
    },
  };

  return event as unknown as H3Event;
}

export async function callEndpoint<T>(
  handler: EventHandler,
  options: CallOptions = {},
): Promise<T> {
  return (await handler(buildEvent(options))) as T;
}

/**
 * Stubs the session for the mocked #server/utils/auth module. The calling test
 * file must declare vi.mock("#server/utils/auth", ...) itself — vi.mock is
 * hoisted per module and cannot be applied from a helper.
 */
export function mockSession(userId: string | null) {
  const { auth } = require("#server/utils/auth") as {
    auth: { api: { getSession: ReturnType<typeof vi.fn> } };
  };

  auth.api.getSession.mockResolvedValue(
    userId ? { user: { id: userId } } : null,
  );
}
```

If `require` is unavailable in this ESM context, replace the body of `mockSession` with a dynamic import and make the function async, updating call sites to `await mockSession(...)`.

- [ ] **Step 5: Run the test to verify it passes**

Run:

```bash
npx vitest run --project integration server/test/__tests__/endpoint.itest.ts
```

Expected: PASS (3 tests).

If it fails with a missing global (for example `getRouterParams`, plural), add that export to the `globals` object in Step 4 and re-run. The failure message names the missing symbol.

- [ ] **Step 6: Typecheck and commit**

```bash
npx tsc --noEmit
git add package.json pnpm-lock.yaml server/test/endpoint.ts server/test/__tests__/endpoint.itest.ts
git commit -m "test: add in-process endpoint invocation shim"
```

---

### Task 7: Characterization snapshot for the project list endpoint

**Files:**

- Create: `server/api/projects/__tests__/index.characterization.itest.ts`

**Interfaces:**

- Consumes: `callEndpoint`, `mockSession`, factories, `withCleanDb`.
- Produces: a committed snapshot of `GET /api/projects` that sub-project 1 must reproduce byte-for-byte after extracting `getProjectSyncStatuses` into a service.

This is the contract that makes sub-project 1 safe. It is written before any code moves.

- [ ] **Step 1: Write the characterization test**

Create `server/api/projects/__tests__/index.characterization.itest.ts`:

```ts
import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeDaily,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("GET /api/projects characterization", () => {
  let handler: typeof import("#server/api/projects/index.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/index.get")).default;
  });

  it("matches the committed response contract", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "char-user" });

      const synced = await makeProject({
        userId: user.id,
        cuid: "char-project-synced",
        name: "Synced Project",
        rootUrl: "https://synced.example.com",
      });
      const property = await makeGscProperty({
        projectId: synced.id,
        userId: user.id,
        propertyUrl: "sc-domain:synced.example.com",
        lastSyncAt: new Date("2026-07-14T03:00:00.000Z"),
        lastSyncStatus: "completed",
      });

      await makeDaily({
        propertyId: property.id,
        date: "2026-07-10",
        clicks: 40,
        impressions: 1000,
        ctr: 0.04,
        position: 7.5,
        fetchedAt: new Date("2026-07-14T03:05:00.000Z"),
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-11",
        clicks: 60,
        impressions: 1400,
        ctr: 0.0428,
        position: 6.5,
        fetchedAt: new Date("2026-07-14T03:05:00.000Z"),
      });

      await makeProject({
        userId: user.id,
        cuid: "char-project-bare",
        name: "Bare Project",
        rootUrl: "https://bare.example.com",
      });

      mockSession(user.id);
      const result = await callEndpoint<{
        projects: Array<Record<string, unknown>>;
      }>(handler);

      const normalized = {
        projects: result.projects
          .map((project) => ({
            ...project,
            verifiedAt: "<created-date>",
          }))
          .sort((a, b) => String(a.id).localeCompare(String(b.id))),
      };

      expect(normalized).toMatchSnapshot();
    });
  });

  it("keeps the fixed clock assumption valid", () => {
    expect(FIXED_NOW.toISOString()).toBe("2026-07-15T12:00:00.000Z");
  });
});
```

`verifiedAt` derives from row creation time and is normalized out. Everything else — including `avgCtr` and `avgPosition` rounding, and `lastSyncAt` — is part of the frozen contract.

- [ ] **Step 2: Generate and inspect the snapshot**

Run:

```bash
npx vitest run --project integration server/api/projects/__tests__/index.characterization.itest.ts
```

Expected: PASS, with `1 snapshot written`.

Read the generated `__snapshots__/index.characterization.itest.ts.snap`. Confirm it contains two projects, that `Synced Project` has a non-null `lastSyncAt`, and that `Bare Project` has `lastSyncAt: null`. A snapshot that fails these checks captured a broken fixture, not a contract — fix the fixture and delete the snapshot before regenerating.

- [ ] **Step 3: Re-run to prove stability**

Run the same command again. Expected: PASS with `1 snapshot passed` and none written. A second write means non-determinism leaked in (usually a live clock).

- [ ] **Step 4: Commit**

```bash
git add server/api/projects/__tests__/index.characterization.itest.ts server/api/projects/__tests__/__snapshots__
git commit -m "test: characterize GET /api/projects response contract"
```

---

### Task 8: Migrate the silently-skipping seeded tests

**Files:**

- Modify: `server/api/projects/__tests__/overview.test.ts` → rename to `overview.itest.ts`
- Audit and migrate: any other file under `server/**/__tests__/` that imports `#server/db` and wraps setup in try/catch

**Interfaces:**

- Consumes: `withCleanDb`, factories, `describeIntegration`.
- Produces: seeded suites that fail loudly instead of passing when the database is unreachable.

- [ ] **Step 1: Find every affected file**

Run:

```bash
rg -l 'from "#server/db"' --glob 'server/**/__tests__/**' --glob 'server/**/*.test.ts'
rg -n 'try \{' --glob 'server/**/__tests__/**' -l
```

Record the list. `server/api/projects/__tests__/overview.test.ts` is known to be one; treat the rest of the output as the working set.

- [ ] **Step 2: Rename the first file and remove the silent-skip try/catch**

```bash
git mv server/api/projects/__tests__/overview.test.ts server/api/projects/__tests__/overview.itest.ts
```

In the renamed file:

- Replace `describe(` with `describeIntegration(` and import it from `#server/test/harness`.
- Delete the `try { ... } catch { ... }` wrapper inside `beforeAll` so a seeding failure propagates.
- Replace hand-rolled inserts with the factories where they map cleanly; keep bespoke inserts where the test asserts something the factories do not model.
- Replace the `afterAll` cleanup with `withCleanDb` around the body, or keep an explicit `afterAll` that calls `truncateAll()`.

- [ ] **Step 3: Run the migrated suite**

Run:

```bash
npx vitest run --project integration server/api/projects/__tests__/overview.itest.ts
```

Expected: PASS. If it now fails, the test was previously passing only because its seeding silently no-opped — fix the assertions against real seeded data rather than restoring the try/catch.

- [ ] **Step 4: Verify it fails loudly without a database**

Run:

```bash
CI=true npx vitest run --project integration server/api/projects/__tests__/overview.itest.ts
```

Expected: FAIL with `TEST_DATABASE_URL is required in CI`. This is the behavior the whole harness exists to guarantee.

- [ ] **Step 5: Repeat for the remaining files from Step 1, then run the full suite**

Run:

```bash
npx vitest run --project unit
npx vitest run --project integration
```

Expected: both green.

- [ ] **Step 6: Commit**

```bash
git add -A server/api/projects/__tests__ server
git commit -m "test: migrate seeded suites onto the integration harness"
```

---

### Task 9: ESLint layering boundaries in warn mode

**Files:**

- Modify: `eslint.config.mjs`
- Create: `docs/superpowers/notes/2026-07-26-layering-violations.md`

**Interfaces:**

- Consumes: nothing.
- Produces: warnings on every `#server/db` import in `server/api/**` and `server/utils/mcp/**`, plus a committed baseline count that sub-projects 1–3 drive to zero.

- [ ] **Step 1: Add the rules**

In `eslint.config.mjs`, add two entries after the existing `rules` object:

```js
  {
    files: ["server/api/**/*.ts", "server/utils/mcp/**/*.ts"],
    ignores: ["**/__tests__/**", "**/*.test.ts", "**/*.itest.ts"],
    rules: {
      "no-restricted-imports": [
        "warn",
        {
          paths: [
            {
              name: "#server/db",
              message:
                "Adapters must not query the database directly. Call a service in #server/services instead.",
            },
            {
              name: "#server/db/schema.postgres",
              message:
                "Adapters must not import table objects. Call a service in #server/services instead.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["server/repositories/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["#server/services/**"],
              message:
                "Repositories must not depend on services — dependencies point one way.",
            },
          ],
        },
      ],
    },
  },
```

The repository rule is `error` from day one: there are no repositories yet, so it cannot regress anything and prevents the first cycle from ever landing.

- [ ] **Step 2: Count the baseline violations**

Run:

```bash
npx eslint server/api server/utils/mcp --format compact 2>&1 | rg -c "no-restricted-imports"
```

Record the number. Then capture the per-file list:

```bash
npx eslint server/api server/utils/mcp --format compact 2>&1 | rg "no-restricted-imports" | sort > /tmp/layering-violations.txt
wc -l /tmp/layering-violations.txt
```

- [ ] **Step 3: Write the baseline document**

Create `docs/superpowers/notes/2026-07-26-layering-violations.md` containing the total count, the per-file list from Step 2, and this text:

```markdown
# Layering violation baseline (sub-project 0)

Rules are `warn` until sub-project 3 completes, then flip to `error` for the
paths cleaned by sub-projects 1-3. Workers are out of scope (sub-project 5,
deferred).

Target: this count only ever goes down.
```

- [ ] **Step 4: Verify lint still exits 0**

Run: `npx eslint server/api server/utils/mcp`

Expected: exit code 0 with warnings printed. Warnings must not fail the build yet — a failing lint here would block every unrelated change.

- [ ] **Step 5: Commit**

```bash
git add eslint.config.mjs docs/superpowers/notes/2026-07-26-layering-violations.md
git commit -m "chore(lint): add layering boundary rules in warn mode"
```

---

### Task 10: CI workflow running both test projects

**Files:**

- Create: `.github/workflows/test.yml`

**Interfaces:**

- Consumes: everything above.
- Produces: CI that fails when integration tests cannot run.

The repository currently has only `docker-ci.yml`, which builds images on pushes to `main` and never runs Vitest. Without this task the CI half of the harness contract does not exist.

- [ ] **Step 1: Write the workflow**

Create `.github/workflows/test.yml`:

```yaml
name: Tests

on:
  push:
    branches:
      - main
      - dev
  pull_request:

concurrency:
  group: tests-${{ github.ref }}
  cancel-in-progress: true

jobs:
  test:
    name: unit + integration
    runs-on: ubuntu-24.04

    services:
      postgres:
        image: timescale/timescaledb:latest-pg18
        env:
          POSTGRES_USER: app
          POSTGRES_PASSWORD: app
          POSTGRES_DB: app_test
        ports:
          - 5433:5432
        options: >-
          --health-cmd "pg_isready -U app -d app_test"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 20

    env:
      CI: "true"
      TEST_DATABASE_URL: postgres://app:app@127.0.0.1:5433/app_test
      DATABASE_URL: postgres://app:app@127.0.0.1:5433/app_ci_placeholder

    steps:
      - uses: actions/checkout@v6

      - uses: pnpm/action-setup@v4
        with:
          version: 10.34.5

      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: pnpm

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Typecheck
        run: npx tsc --noEmit

      - name: Unit tests
        run: npx vitest run --project unit

      - name: Integration tests
        run: npx vitest run --project integration
```

`DATABASE_URL` is set to a deliberately different value so the guard in `server/test/env.ts` does not trip, while `server/db/index.ts` still finds a value at import time.

- [ ] **Step 2: Validate the workflow file parses**

Run:

```bash
npx --yes yaml-lint .github/workflows/test.yml 2>/dev/null || python3 -c "import yaml,sys; yaml.safe_load(open('.github/workflows/test.yml')); print('yaml ok')"
```

Expected: `yaml ok`.

- [ ] **Step 3: Reproduce the CI sequence locally**

Run:

```bash

npx tsc --noEmit
npx vitest run --project unit
CI=true npx vitest run --project integration
```

Expected: all four green. This is exactly what CI will run.

- [ ] **Step 4: Commit and push the branch**

```bash
git add .github/workflows/test.yml
git commit -m "ci: run unit and integration test projects"
git push -u origin feat/service-layer-harness
```

- [ ] **Step 5: Confirm the workflow ran**

Run:

```bash
gh run list --branch feat/service-layer-harness --limit 3
```

Expected: a `Tests` run. If it fails, fix forward on the branch — do not merge a red harness, since sub-projects 1–3 depend on it being trustworthy.

---

## Exit Criteria

All four must hold before merging into `dev`:

1. `npx tsc --noEmit` exits 0.
2. `npx vitest run --project unit` and `npx vitest run --project integration` both pass with `TEST_DATABASE_URL` set.
3. `CI=true npx vitest run --project integration` **fails** when `TEST_DATABASE_URL` is unset — the silent-skip hole is closed.
4. `npx eslint server/api server/utils/mcp` exits 0 with the violation count recorded in `docs/superpowers/notes/2026-07-26-layering-violations.md`.

## Notes for Sub-Project 1

- The characterization snapshot from Task 7 is the contract. After moving `getProjectSyncStatuses` into `server/services/projects/sync-status.ts` and its queries into `server/repositories/*.repo.ts`, that snapshot must pass unchanged.
- `server/utils/project-sync-status.ts` (committed in d449923) is the module to relocate. It already implements the freshness rule and the 30-day hypertable bound.
- Add a matching characterization test for the MCP `rankheld_list_projects` and `rankheld_get_project_context` tools before moving their repository methods.
