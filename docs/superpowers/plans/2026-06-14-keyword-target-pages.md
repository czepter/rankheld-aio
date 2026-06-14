# Keyword Target Pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users and MCP clients set an intended target page for a keyword and show when the active ranking page does not match it.

**Architecture:** Reuse `keyword_queries.target_page_id` as the source of truth and add a small shared target-status model. Server endpoints calculate `unset` / `ok` / `mismatch`; Vue pages only render returned state and submit target-page changes. The MCP write tool calls the same validation and assignment behavior as the HTTP endpoint through a focused repository boundary.

**Tech Stack:** Nuxt 4, Vue 3, Nitro/h3 API routes, Drizzle ORM, PostgreSQL/TimescaleDB tables, Vitest, Rankheld MCP JSON-RPC skeleton.

---

## Working Tree Note

The repository already has uncommitted changes in files this feature will touch:

- `app/pages/project/[project]/keywords/[query].vue`
- `app/pages/project/[project]/queries.vue`
- other performance UI files

Before executing any task, run `rtk git status --short` and inspect the current file content. Do not revert or overwrite unrelated user changes. Stage only files changed for the task commit.

No task starts a Nuxt dev server, Docker container, worker, or other runtime instance. Verification uses targeted tests and typecheck only.

## File Structure

- Create `shared/types/keyword-target-pages.ts`: shared target status union and DTOs used by app and server.
- Create `server/utils/project-keyword-target-pages.ts`: pure status helpers plus DB assignment helpers.
- Create `server/utils/__tests__/project-keyword-target-pages.test.ts`: unit coverage for target status and row matching.
- Create `server/api/projects/[cuid]/queries/[query]/target-page.patch.ts`: authenticated HTTP write endpoint.
- Modify `server/api/projects/[cuid]/queries.get.ts`: include best ranking page and target status in the query list response.
- Modify `server/api/projects/[cuid]/queries/[query].get.ts`: include target status in the keyword detail response.
- Modify `app/composables/useProjectData.ts`: add `targetStatus` to `QueryRow`.
- Modify `app/pages/project/[project]/queries.vue`: render target status in the scan table.
- Modify `app/pages/project/[project]/keywords/[query].vue`: add target-page picker, save flow, detail summary signal, and subtle target row badge.
- Create `app/utils/project-keyword-target-pages.ts`: UI label/tone helpers for target status.
- Create `server/utils/mcp/tools/keyword-target-pages.ts`: MCP tool input validation and repository call.
- Modify `server/utils/mcp/metadata.ts`, `server/utils/mcp/server.ts`, and `server/utils/mcp/tools/handlers.ts`: add scope, tool definition, and handler wiring.
- Create/modify targeted Vitest files under `server/utils/mcp/**/__tests__` and `server/api/projects/__tests__`.

---

### Task 1: Shared Target Status and Pure Server Helpers

**Files:**
- Create: `shared/types/keyword-target-pages.ts`
- Create: `server/utils/project-keyword-target-pages.ts`
- Create: `server/utils/__tests__/project-keyword-target-pages.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `server/utils/__tests__/project-keyword-target-pages.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import {
  computeKeywordTargetStatus,
  isTargetPageRow,
} from "../project-keyword-target-pages";

const target = { id: "page_target", url: "https://example.com/target/" };

describe("keyword target page status", () => {
  it("returns unset when no target page is stored", () => {
    expect(
      computeKeywordTargetStatus(null, [
        { id: "page_a", url: "https://example.com/a/", position: 1.5 },
      ]),
    ).toBe("unset");
  });

  it("returns ok when the target page is the best ranking page", () => {
    expect(
      computeKeywordTargetStatus(target, [
        { id: "page_target", url: "https://example.com/target/", position: 2 },
        { id: "page_other", url: "https://example.com/other/", position: 8 },
      ]),
    ).toBe("ok");
  });

  it("returns mismatch when another page ranks better than the target page", () => {
    expect(
      computeKeywordTargetStatus(target, [
        { id: "page_other", url: "https://example.com/other/", position: 1 },
        { id: "page_target", url: "https://example.com/target/", position: 4 },
      ]),
    ).toBe("mismatch");
  });

  it("returns mismatch when the target page does not rank", () => {
    expect(
      computeKeywordTargetStatus(target, [
        { id: "page_other", url: "https://example.com/other/", position: 1 },
      ]),
    ).toBe("mismatch");
  });

  it("matches rows by page id first and URL fallback", () => {
    expect(
      isTargetPageRow(
        { id: "page_target", url: "https://example.com/target/" },
        target,
      ),
    ).toBe(true);
    expect(
      isTargetPageRow(
        { id: null, url: "https://example.com/target/" },
        { id: null, url: "https://example.com/target/" },
      ),
    ).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:

```bash
rtk pnpm vitest run server/utils/__tests__/project-keyword-target-pages.test.ts
```

Expected: FAIL because `server/utils/project-keyword-target-pages.ts` does not exist.

- [ ] **Step 3: Add the shared target types**

Create `shared/types/keyword-target-pages.ts`:

```ts
export type KeywordTargetStatus = "unset" | "ok" | "mismatch";

export type KeywordTargetPageDto = {
  id: string | null;
  url: string;
};

export type KeywordTargetRankingPage = {
  id?: string | null;
  url: string;
  position: number | null;
  clicks?: number;
  impressions?: number;
};
```

- [ ] **Step 4: Add pure status helpers**

Create `server/utils/project-keyword-target-pages.ts`:

```ts
import type {
  KeywordTargetPageDto,
  KeywordTargetRankingPage,
  KeywordTargetStatus,
} from "~~/shared/types/keyword-target-pages";

function normalizeUrl(value: string) {
  return value.trim().replace(/\/+$/, "").toLowerCase();
}

export function isTargetPageRow(
  row: Pick<KeywordTargetRankingPage, "id" | "url">,
  targetPage: KeywordTargetPageDto | null,
) {
  if (!targetPage) return false;
  if (row.id && targetPage.id) return row.id === targetPage.id;
  return normalizeUrl(row.url) === normalizeUrl(targetPage.url);
}

export function bestRankingPageForTargetStatus(
  pages: KeywordTargetRankingPage[],
) {
  if (pages.length === 0) return null;

  return [...pages].sort((left, right) => {
    const leftPosition =
      typeof left.position === "number" && Number.isFinite(left.position)
        ? left.position
        : Number.POSITIVE_INFINITY;
    const rightPosition =
      typeof right.position === "number" && Number.isFinite(right.position)
        ? right.position
        : Number.POSITIVE_INFINITY;
    if (leftPosition !== rightPosition) return leftPosition - rightPosition;
    return (
      (right.impressions ?? 0) - (left.impressions ?? 0) ||
      (right.clicks ?? 0) - (left.clicks ?? 0)
    );
  })[0]!;
}

export function computeKeywordTargetStatus(
  targetPage: KeywordTargetPageDto | null,
  rankingPages: KeywordTargetRankingPage[],
): KeywordTargetStatus {
  if (!targetPage) return "unset";
  const bestPage = bestRankingPageForTargetStatus(rankingPages);
  if (!bestPage) return "mismatch";
  return isTargetPageRow(bestPage, targetPage) ? "ok" : "mismatch";
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run:

```bash
rtk pnpm vitest run server/utils/__tests__/project-keyword-target-pages.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
rtk git add shared/types/keyword-target-pages.ts server/utils/project-keyword-target-pages.ts server/utils/__tests__/project-keyword-target-pages.test.ts
rtk git commit -m "feat: add keyword target page status helpers"
```

---

### Task 2: HTTP Target Page Assignment Endpoint

**Files:**
- Modify: `server/utils/project-keyword-target-pages.ts`
- Create: `server/api/projects/[cuid]/queries/[query]/target-page.patch.ts`
- Create: `server/api/projects/__tests__/keyword-target-page-endpoint.test.ts`

- [ ] **Step 1: Write endpoint file-contract tests**

Create `server/api/projects/__tests__/keyword-target-page-endpoint.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../../../..");

function readRepoFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("keyword target page endpoint contract", () => {
  it("adds a dedicated PATCH endpoint for setting target pages", () => {
    const source = readRepoFile(
      "server/api/projects/[cuid]/queries/[query]/target-page.patch.ts",
    );

    expect(source).toContain("defineEventHandler");
    expect(source).toContain("readValidatedBody");
    expect(source).toContain("targetPageCuid");
    expect(source).toContain("setKeywordQueryTargetPageForUser");
    expect(source).toContain("getProjectPerformanceRequestFilters");
  });

  it("rejects synthetic unassigned keyword assignment in the shared utility", () => {
    const source = readRepoFile("server/utils/project-keyword-target-pages.ts");

    expect(source).toContain("UNASSIGNED_KEYWORD_NORMALIZED_QUERY");
    expect(source).toContain("Synthetic unassigned keywords cannot have target pages");
  });
});
```

- [ ] **Step 2: Run the endpoint tests to verify they fail**

Run:

```bash
rtk pnpm vitest run server/api/projects/__tests__/keyword-target-page-endpoint.test.ts
```

Expected: FAIL because the endpoint and DB helper are missing.

- [ ] **Step 3: Add DB assignment helper signatures**

Extend `server/utils/project-keyword-target-pages.ts` after the pure helpers:

```ts
import { and, eq, sql } from "drizzle-orm";
import { db } from "#server/db";
import {
  gscDailyQueryPage,
  keywordQueries,
  pages as projectPages,
  projectGscProperties,
  projects,
} from "#server/db/schema.postgres";
import {
  getProjectPerformanceDefaultDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import { UNASSIGNED_KEYWORD_NORMALIZED_QUERY } from "~~/shared/utils/project-unassigned-keyword";

export type SetKeywordTargetPageInput = {
  userId: string;
  projectCuid: string;
  keywordQueryCuidOrText: string;
  targetPageCuid: string;
  filters?: Pick<ProjectPerformanceRequestFilters, "startDate" | "endDate">;
};

function targetPageError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

export async function setKeywordQueryTargetPageForUser(
  input: SetKeywordTargetPageInput,
) {
  const projectRows = await db
    .select({ id: projects.id, cuid: projects.cuid })
    .from(projects)
    .where(and(eq(projects.cuid, input.projectCuid), eq(projects.userId, input.userId)))
    .limit(1)
    .execute();
  const project = projectRows[0];
  if (!project) throw targetPageError(404, "Project not found");

  const normalizedQuery = normalizeProjectKeywordQuery(
    input.keywordQueryCuidOrText,
  );
  const keywordRows = await db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, project.id))
    .execute();
  const keywordQuery =
    keywordRows.find((row) => row.cuid === input.keywordQueryCuidOrText) ??
    keywordRows.find((row) => row.normalizedQuery === normalizedQuery);
  if (!keywordQuery) throw targetPageError(404, "Keyword query not found");
  if (keywordQuery.normalizedQuery === UNASSIGNED_KEYWORD_NORMALIZED_QUERY) {
    throw targetPageError(
      400,
      "Synthetic unassigned keywords cannot have target pages",
    );
  }

  const pageRows = await db
    .select()
    .from(projectPages)
    .where(
      and(
        eq(projectPages.projectId, project.id),
        eq(projectPages.cuid, input.targetPageCuid),
      ),
    )
    .limit(1)
    .execute();
  const page = pageRows[0];
  if (!page) throw targetPageError(404, "Target page not found");

  await db
    .update(keywordQueries)
    .set({
      targetPageId: page.id,
      targetPageUrl: null,
      updatedAt: sql`now()`,
    })
    .where(eq(keywordQueries.id, keywordQuery.id))
    .execute();

  const propertyRows = await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project.id))
    .execute();
  const propertyIds = propertyRows.map((row) => row.id);
  const dateRange = input.filters ?? getProjectPerformanceDefaultDateRange();
  const rankingRows =
    propertyIds.length > 0
      ? await db
          .select({
            pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
            pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
            clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`,
            impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`,
            position: sql<number>`SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)`,
          })
          .from(gscDailyQueryPage)
          .where(
            and(
              inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
              eq(gscDailyQueryPage.query, keywordQuery.query),
              gte(gscDailyQueryPage.date, dateRange.startDate),
              lte(gscDailyQueryPage.date, dateRange.endDate),
            ),
          )
          .groupBy(sql`${gscDailyQueryPage.pageUrl}`)
          .execute()
      : [];

  return {
    keywordQuery: {
      id: keywordQuery.cuid,
      query: keywordQuery.query,
    },
    targetPage: {
      id: page.cuid,
      url: page.url,
    },
    targetStatus: computeKeywordTargetStatus(
      { id: page.cuid, url: page.url },
      rankingRows.map((row) => ({
        id: null,
        url: row.pageUrl,
        clicks: Number(row.clicks ?? 0),
        impressions: Number(row.impressions ?? 0),
        position:
          row.position === null || row.position === undefined
            ? null
            : Number(row.position),
      })),
    ),
  };
}
```

If import declarations collide with imports added in Task 1, merge them into one valid import section instead of duplicating imports in the middle of the file.
The snippet above also requires `gte`, `inArray`, and `lte` from `drizzle-orm`;
add them to the existing Drizzle import.

- [ ] **Step 4: Add the PATCH endpoint**

Create `server/api/projects/[cuid]/queries/[query]/target-page.patch.ts`:

```ts
import { z } from "zod";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { setKeywordQueryTargetPageForUser } from "#server/utils/project-keyword-target-pages";

const bodySchema = z.object({
  targetPageCuid: z.string().min(1),
});

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, query } = getRouterParams(event);
  if (typeof cuid !== "string" || typeof query !== "string") {
    throw createError({ statusCode: 404 });
  }

  const body = await readValidatedBody(event, bodySchema.safeParse);
  const filters = getProjectPerformanceRequestFilters(event);
  const result = await setKeywordQueryTargetPageForUser({
    userId: session.user.id,
    projectCuid: cuid,
    keywordQueryCuidOrText: query,
    targetPageCuid: body.targetPageCuid,
    filters,
  });

  return {
    ...result,
    filters: {
      startDate: filters.startDate,
      endDate: filters.endDate,
      country: filters.country,
    },
  };
});
```

- [ ] **Step 5: Run the endpoint tests**

Run:

```bash
rtk pnpm vitest run server/api/projects/__tests__/keyword-target-page-endpoint.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
rtk git add server/utils/project-keyword-target-pages.ts 'server/api/projects/[cuid]/queries/[query]/target-page.patch.ts' server/api/projects/__tests__/keyword-target-page-endpoint.test.ts
rtk git commit -m "feat: add keyword target page endpoint"
```

---

### Task 3: Read API Target Status

**Files:**
- Modify: `server/api/projects/[cuid]/queries.get.ts`
- Modify: `server/api/projects/[cuid]/queries/[query].get.ts`
- Modify: `app/composables/useProjectData.ts`
- Modify: `server/api/projects/__tests__/performance-query-shape.test.ts`

- [ ] **Step 1: Write failing query-shape assertions**

Append to `server/api/projects/__tests__/performance-query-shape.test.ts`:

```ts
  it("returns target status from query list and keyword detail APIs", () => {
    const listSource = readApiFile("server/api/projects/[cuid]/queries.get.ts");
    const detailSource = readApiFile(
      "server/api/projects/[cuid]/queries/[query].get.ts",
    );
    const composableSource = readApiFile("app/composables/useProjectData.ts");

    expect(listSource).toContain("targetStatus");
    expect(listSource).toContain("computeKeywordTargetStatus");
    expect(listSource).toContain("gscDailyQueryPage");
    expect(detailSource).toContain("targetStatus");
    expect(detailSource).toContain("computeKeywordTargetStatus");
    expect(composableSource).toContain("targetStatus: KeywordTargetStatus");
  });
```

- [ ] **Step 2: Run the query-shape test to verify it fails**

Run:

```bash
rtk pnpm vitest run server/api/projects/__tests__/performance-query-shape.test.ts
```

Expected: FAIL because the APIs do not return `targetStatus` yet.

- [ ] **Step 3: Extend `QueryRow` type**

Modify `app/composables/useProjectData.ts`:

```ts
import type { KeywordTargetStatus } from "~~/shared/types/keyword-target-pages";
```

Add to `QueryRow`:

```ts
  targetStatus: KeywordTargetStatus;
```

In visual prototype query mapping, set:

```ts
          targetStatus: "unset",
```

- [ ] **Step 4: Add target status to keyword detail API**

Modify `server/api/projects/[cuid]/queries/[query].get.ts`:

```ts
import { computeKeywordTargetStatus } from "#server/utils/project-keyword-target-pages";
```

For the no-property and unassigned paths, include:

```ts
      targetStatus: "unset",
```

In the normal return path, build the detail object first:

```ts
  const targetPageDto = targetPage
    ? {
        id: targetPage.cuid,
        url: targetPage.url,
      }
    : keywordQuery?.targetPageUrl
      ? {
          id: null,
          url: keywordQuery.targetPageUrl,
        }
      : null;

  const detail = aggregateProjectQueryDetail(
    trendRows,
    pageRows,
    pageIdentities,
    historicalPageRows,
    comparisonTrendRows,
    comparisonPageRows,
  );

  return {
    keywordQuery: keywordQuery
      ? {
          id: keywordQuery.cuid,
          firstSeenDate: keywordQuery.firstSeenDate,
          lastSeenDate: keywordQuery.lastSeenDate,
          targetPage: targetPageDto,
        }
      : null,
    targetStatus: computeKeywordTargetStatus(targetPageDto, detail.pages),
    query: queryText,
    ...detail,
  };
```

- [ ] **Step 5: Add target status to query list API**

Modify `server/api/projects/[cuid]/queries.get.ts`:

```ts
import { gscDailyQueryPage } from "#server/db/schema.postgres";
import { computeKeywordTargetStatus } from "#server/utils/project-keyword-target-pages";
```

After `queryRows`, collect best page rows for the visible queries:

```ts
  const queryTexts = queryRows.map((row) => String(row.query));
  const queryPageRows =
    queryTexts.length > 0
      ? await db
          .select({
            query: sql<string>`${gscDailyQueryPage.query}`,
            pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
            pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
            clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`,
            impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`,
            position: sql<number>`SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)`,
          })
          .from(gscDailyQueryPage)
          .where(
            and(
              inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryPage.date, filters.startDate),
              lte(gscDailyQueryPage.date, filters.endDate),
              inArray(gscDailyQueryPage.query, queryTexts),
            ),
          )
          .groupBy(sql`${gscDailyQueryPage.query}`, sql`${gscDailyQueryPage.pageUrl}`)
          .execute()
      : [];

  const rankingPagesByQuery = new Map<string, Array<{
    id: string | null;
    url: string;
    clicks: number;
    impressions: number;
    position: number | null;
  }>>();
  for (const row of queryPageRows) {
    const pageIdentity =
      typeof row.pageId === "number" ? targetPageById.get(row.pageId) : null;
    const list = rankingPagesByQuery.get(row.query) ?? [];
    list.push({
      id: pageIdentity?.cuid ?? null,
      url: row.pageUrl,
      clicks: toNumber(row.clicks),
      impressions: toNumber(row.impressions),
      position: toNullableNumber(row.position),
    });
    rankingPagesByQuery.set(row.query, list);
  }
```

When returning each query row, add:

```ts
      targetStatus: computeKeywordTargetStatus(
        targetPage
          ? { id: targetPage.cuid, url: targetPage.url }
          : keywordQuery?.targetPageUrl
            ? { id: null, url: keywordQuery.targetPageUrl }
            : null,
        rankingPagesByQuery.get(row.query) ?? [],
      ),
```

For the unassigned synthetic row, add:

```ts
            targetStatus: "unset",
```

- [ ] **Step 6: Run query-shape and helper tests**

Run:

```bash
rtk pnpm vitest run server/api/projects/__tests__/performance-query-shape.test.ts server/utils/__tests__/project-keyword-target-pages.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
rtk git add 'server/api/projects/[cuid]/queries.get.ts' 'server/api/projects/[cuid]/queries/[query].get.ts' app/composables/useProjectData.ts server/api/projects/__tests__/performance-query-shape.test.ts
rtk git commit -m "feat: expose keyword target status"
```

---

### Task 4: Query List and Keyword Detail UI

**Files:**
- Create: `app/utils/project-keyword-target-pages.ts`
- Modify: `app/pages/project/[project]/queries.vue`
- Modify: `app/pages/project/[project]/keywords/[query].vue`

- [ ] **Step 1: Write UI file-contract tests**

Create `app/pages/project-keyword-target-pages-ui.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../..");

function readAppFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("keyword target page UI contract", () => {
  it("renders target status in the query list", () => {
    const source = readAppFile("app/pages/project/[project]/queries.vue");

    expect(source).toContain("targetStatusLabel");
    expect(source).toContain('{ key: "targetStatus", label: "Zielstatus"');
  });

  it("provides target-page editing in keyword detail", () => {
    const source = readAppFile(
      "app/pages/project/[project]/keywords/[query].vue",
    );

    expect(source).toContain("Zielseite festlegen");
    expect(source).toContain("targetPageSearch");
    expect(source).toContain("saveTargetPage");
    expect(source).toContain("Zielseite ist beste rankende Seite");
    expect(source).toContain("Zielseite rankt aktuell nicht");
  });
});
```

- [ ] **Step 2: Run UI tests to verify they fail**

Run:

```bash
rtk pnpm vitest run app/pages/project-keyword-target-pages-ui.test.ts
```

Expected: FAIL because UI helpers and strings are missing.

- [ ] **Step 3: Add UI label helper**

Create `app/utils/project-keyword-target-pages.ts`:

```ts
import type { KeywordTargetStatus } from "~~/shared/types/keyword-target-pages";

export function targetStatusLabel(status: KeywordTargetStatus) {
  if (status === "ok") return "OK";
  if (status === "mismatch") return "Abweichung";
  return "Nicht gesetzt";
}

export function targetStatusClass(status: KeywordTargetStatus) {
  if (status === "ok") {
    return "border-[rgba(74,222,128,0.25)] bg-[rgba(74,222,128,0.1)] text-success";
  }
  if (status === "mismatch") {
    return "border-[rgba(248,113,113,0.25)] bg-[rgba(248,113,113,0.1)] text-danger";
  }
  return "border-border bg-secondary text-muted-foreground";
}

export function targetStatusSummary(
  status: KeywordTargetStatus,
  targetPageRanks: boolean,
) {
  if (status === "ok") return "Zielseite ist beste rankende Seite";
  if (status === "mismatch" && targetPageRanks) {
    return "Eine andere Seite rankt vor der Zielseite";
  }
  if (status === "mismatch") return "Zielseite rankt aktuell nicht";
  return "Keine Zielseite festgelegt";
}
```

- [ ] **Step 4: Render target status in `queries.vue`**

Modify `app/pages/project/[project]/queries.vue`:

```ts
import { targetStatusLabel } from "~/utils/project-keyword-target-pages";
```

In `queryRows`, add:

```ts
    targetStatus: targetStatusLabel(q.targetStatus),
```

In `queryColumns`, add after `targetPage`:

```ts
  { key: "targetStatus", label: "Zielstatus" },
```

Keep the table text neutral. Do not add per-row wording like `Unerwünscht`.

- [ ] **Step 5: Add target page picker state to keyword detail**

Modify `app/pages/project/[project]/keywords/[query].vue`:

```ts
import type { KeywordTargetStatus } from "~~/shared/types/keyword-target-pages";
import {
  targetStatusClass,
  targetStatusSummary,
} from "~/utils/project-keyword-target-pages";
```

Update `QueryDetailData`:

```ts
  targetStatus: KeywordTargetStatus;
```

Update `emptyQueryDetail`:

```ts
  targetStatus: "unset",
```

Change the data load to also get project pages:

```ts
const { queries, pages: projectPages } = await useProjectData(
  projectId,
  normalizedFilterQuery,
);
```

Add state and computed values:

```ts
const targetPageDialogOpen = ref(false);
const targetPageSearch = ref("");
const targetPageSaving = ref(false);
const targetPageError = ref("");

const filteredTargetPages = computed(() => {
  const term = targetPageSearch.value.trim().toLowerCase();
  if (!term) return projectPages.value;
  return projectPages.value.filter((page) =>
    page.url.toLowerCase().includes(term),
  );
});

const isCurrentTargetPage = (pageId: string) =>
  queryDetail.value.keywordQuery?.targetPage?.id === pageId;

const isTargetRankingRow = (page: PageRow) =>
  queryDetail.value.keywordQuery?.targetPage?.id
    ? page.id === queryDetail.value.keywordQuery.targetPage.id
    : false;

const targetPageRanks = computed(() =>
  rankedPages.value.some((page) => isTargetRankingRow(page)),
);

const targetPageSummary = computed(() =>
  targetStatusSummary(queryDetail.value.targetStatus, targetPageRanks.value),
);

async function saveTargetPage(pageId: string) {
  targetPageSaving.value = true;
  targetPageError.value = "";
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/queries/${encodeURIComponent(keywordQueryId)}/target-page?${filterQueryString.value}`,
      {
        method: "PATCH",
        body: { targetPageCuid: pageId },
      },
    );
    targetPageDialogOpen.value = false;
    await refreshNuxtData(`project-query-detail:${projectId}:${keywordQueryId}`);
    await refreshNuxtData(`project-data:${projectId}:queries?${filterQueryString.value}`);
  } catch {
    targetPageError.value = "Zielseite konnte nicht gespeichert werden.";
  } finally {
    targetPageSaving.value = false;
  }
}
```

When implementing, verify the exact `useAsyncData` keys in the file. If the query-list key differs from the string above, use the existing key expression instead of inventing a new one.

- [ ] **Step 6: Render detail actions and neutral row badge**

In the `Suchanfragen-Info` `Ziel-Seite` row, replace the plain `<dd>` with URL text plus action:

```vue
<dd class="flex max-w-[190px] items-center gap-2">
  <span class="min-w-0 truncate font-mono" :title="queryDetail.keywordQuery?.targetPage?.url">
    {{
      queryDetail.keywordQuery?.targetPage
        ? displayUrl(queryDetail.keywordQuery.targetPage.url)
        : "Nicht festgelegt"
    }}
  </span>
  <button
    type="button"
    class="shrink-0 text-xs font-medium text-primary hover:text-primary/80"
    @click="targetPageDialogOpen = true"
  >
    {{ queryDetail.keywordQuery?.targetPage ? "Ändern" : "Zielseite festlegen" }}
  </button>
</dd>
```

Near the ranking table header, show the summary:

```vue
<span
  class="inline-flex rounded-sm border px-2 py-0.5 text-xs font-medium"
  :class="targetStatusClass(queryDetail.targetStatus)"
>
  {{ targetPageSummary }}
</span>
```

In `rankedPageRows`, include a target marker without changing other statuses:

```ts
    status: isTargetRankingRow(pageRow) ? "Aktiv · Zielseite" : "Aktiv",
```

Add the page picker modal near the bottom of the template:

```vue
<div
  v-if="targetPageDialogOpen"
  class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4"
>
  <div class="w-full max-w-2xl rounded-md border border-border bg-background shadow-xl">
    <div class="flex items-center justify-between border-b border-border px-4 py-3">
      <h2 class="text-sm font-semibold">Zielseite festlegen</h2>
      <button
        type="button"
        class="text-muted-foreground hover:text-foreground"
        @click="targetPageDialogOpen = false"
      >
        Schließen
      </button>
    </div>
    <div class="space-y-3 p-4">
      <input
        v-model="targetPageSearch"
        type="search"
        placeholder="Seite suchen"
        class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
      />
      <p v-if="targetPageError" class="text-xs text-danger">
        {{ targetPageError }}
      </p>
      <div class="max-h-[360px] divide-y divide-border overflow-y-auto rounded-sm border border-border">
        <button
          v-for="page in filteredTargetPages"
          :key="page.id"
          type="button"
          class="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-secondary/40"
          :disabled="targetPageSaving"
          @click="saveTargetPage(page.id)"
        >
          <span class="min-w-0 truncate font-mono">{{ displayUrl(page.url) }}</span>
          <span
            v-if="isCurrentTargetPage(page.id)"
            class="shrink-0 rounded-sm border border-[rgba(74,222,128,0.25)] bg-[rgba(74,222,128,0.1)] px-2 py-0.5 text-xs text-success"
          >
            Aktuell
          </span>
        </button>
        <p
          v-if="filteredTargetPages.length === 0"
          class="px-3 py-6 text-center text-sm text-muted-foreground"
        >
          Keine Seiten gefunden.
        </p>
      </div>
    </div>
  </div>
</div>
```

- [ ] **Step 7: Run UI tests**

Run:

```bash
rtk pnpm vitest run app/pages/project-keyword-target-pages-ui.test.ts
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
rtk git add app/utils/project-keyword-target-pages.ts 'app/pages/project/[project]/queries.vue' 'app/pages/project/[project]/keywords/[query].vue' app/pages/project-keyword-target-pages-ui.test.ts
rtk git commit -m "feat: add keyword target page UI"
```

---

### Task 5: MCP Keyword Target Page Tool

**Files:**
- Create: `server/utils/mcp/tools/keyword-target-pages.ts`
- Create: `server/utils/mcp/tools/__tests__/keyword-target-pages.test.ts`
- Modify: `server/utils/mcp/metadata.ts`
- Modify: `server/utils/mcp/server.ts`
- Modify: `server/utils/mcp/tools/handlers.ts`
- Modify: `server/api/mcp/__tests__/tools-list.test.ts`
- Modify: `server/utils/mcp/__tests__/metadata.test.ts`

- [ ] **Step 1: Write MCP tool tests**

Create `server/utils/mcp/tools/__tests__/keyword-target-pages.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

import { rankheldSetKeywordTargetPage } from "../keyword-target-pages";

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:keyword:write" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

describe("MCP keyword target page tool", () => {
  it("sets a keyword target page through the repository", async () => {
    const repo = {
      setKeywordTargetPageForUser: vi.fn(async () => ({
        keywordQuery: { id: "kw_1", query: "hochzeitsfotograf jena" },
        targetPage: { id: "page_1", url: "https://example.com/jena/" },
        targetStatus: "ok" as const,
      })),
    };

    await expect(
      rankheldSetKeywordTargetPage(
        {
          project_cuid: "project_1",
          keyword_query: "hochzeitsfotograf jena",
          target_page_cuid: "page_1",
        },
        auth,
        repo,
      ),
    ).resolves.toEqual({
      keywordQuery: { id: "kw_1", query: "hochzeitsfotograf jena" },
      targetPage: { id: "page_1", url: "https://example.com/jena/" },
      targetStatus: "ok",
    });

    expect(repo.setKeywordTargetPageForUser).toHaveBeenCalledWith({
      userId: "user_1",
      projectCuid: "project_1",
      keywordQueryCuidOrText: "hochzeitsfotograf jena",
      targetPageCuid: "page_1",
    });
  });

  it("requires either keyword_query or keyword_query_cuid", async () => {
    const repo = { setKeywordTargetPageForUser: vi.fn() };

    await expect(
      rankheldSetKeywordTargetPage(
        {
          project_cuid: "project_1",
          target_page_cuid: "page_1",
        },
        auth,
        repo,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
```

Update `server/api/mcp/__tests__/tools-list.test.ts`:

```ts
async function createAuth(
  scopes:
    | ["rankheld:project:read"]
    | ["rankheld:analysis:read"]
    | ["rankheld:keyword:write"],
) {
```

Add a test:

```ts
  it("requires keyword write scope for the keyword target page tool", async () => {
    await expect(
      handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "rankheld_set_keyword_target_page", arguments: {} },
        },
        await createAuth(["rankheld:analysis:read"]),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
```

Update `server/utils/mcp/__tests__/metadata.test.ts`:

```ts
    expect(metadata.scopes_supported).toContain("rankheld:keyword:write");
```

- [ ] **Step 2: Run MCP tests to verify they fail**

Run:

```bash
rtk pnpm vitest run server/utils/mcp/tools/__tests__/keyword-target-pages.test.ts server/api/mcp/__tests__/tools-list.test.ts server/utils/mcp/__tests__/metadata.test.ts
```

Expected: FAIL because the tool, scope, and registration do not exist.

- [ ] **Step 3: Add MCP scope and tool definition**

Modify `server/utils/mcp/metadata.ts`:

```ts
  "rankheld:keyword:write",
```

Modify `server/utils/mcp/server.ts` instructions:

```ts
  "Use Rankheld MCP tools only for the authenticated user's projects. Read tools return compact SEO/GSC/CWV context. Write tools may create or update performance annotations, project agent context, and keyword target-page mappings only when the token has the matching scope. Never request secrets in tool input.";
```

Add to `RANKHELD_MCP_TOOLS`:

```ts
  {
    name: "rankheld_set_keyword_target_page",
    description: "Set the intended target page for a keyword query.",
    requiredScope: "rankheld:keyword:write",
    inputSchema: {
      type: "object",
      required: ["project_cuid", "target_page_cuid"],
      properties: {
        project_cuid: { type: "string" },
        keyword_query: { type: "string" },
        keyword_query_cuid: { type: "string" },
        target_page_cuid: { type: "string" },
      },
      additionalProperties: false,
    },
  },
```

- [ ] **Step 4: Add MCP tool implementation**

Create `server/utils/mcp/tools/keyword-target-pages.ts`:

```ts
import type { KeywordTargetStatus } from "~~/shared/types/keyword-target-pages";
import type { McpRequestAuth } from "../auth";

type SetKeywordTargetPageInput = {
  project_cuid?: string;
  keyword_query?: string;
  keyword_query_cuid?: string;
  target_page_cuid?: string;
};

export type McpKeywordTargetPageRepository = {
  setKeywordTargetPageForUser(input: {
    userId: string;
    projectCuid: string;
    keywordQueryCuidOrText: string;
    targetPageCuid: string;
  }): Promise<{
    keywordQuery: { id: string; query: string };
    targetPage: { id: string; url: string };
    targetStatus: KeywordTargetStatus;
  }>;
};

function toolError(statusCode: number, message: string) {
  const error = new Error(message) as Error & { statusCode: number };
  error.statusCode = statusCode;
  return error;
}

export async function rankheldSetKeywordTargetPage(
  input: SetKeywordTargetPageInput,
  auth: McpRequestAuth,
  repository: McpKeywordTargetPageRepository,
) {
  if (!input.project_cuid) throw toolError(400, "project_cuid is required");
  if (!input.target_page_cuid) {
    throw toolError(400, "target_page_cuid is required");
  }
  const keywordQuery = input.keyword_query_cuid ?? input.keyword_query;
  if (!keywordQuery) {
    throw toolError(400, "keyword_query or keyword_query_cuid is required");
  }

  return repository.setKeywordTargetPageForUser({
    userId: auth.userId,
    projectCuid: input.project_cuid,
    keywordQueryCuidOrText: keywordQuery,
    targetPageCuid: input.target_page_cuid,
  });
}
```

- [ ] **Step 5: Wire MCP handler**

Modify `server/utils/mcp/tools/handlers.ts` imports:

```ts
import { setKeywordQueryTargetPageForUser } from "#server/utils/project-keyword-target-pages";
import { rankheldSetKeywordTargetPage } from "./keyword-target-pages";
```

Inside `createRankheldMcpToolHandlers`, add:

```ts
  const keywordTargetPageRepository = {
    async setKeywordTargetPageForUser(input: {
      userId: string;
      projectCuid: string;
      keywordQueryCuidOrText: string;
      targetPageCuid: string;
    }) {
      return setKeywordQueryTargetPageForUser(input);
    },
  };
```

Add to the returned handler map:

```ts
    rankheld_set_keyword_target_page: ({ input, auth }: ToolHandlerInput) =>
      rankheldSetKeywordTargetPage(
        input as Parameters<typeof rankheldSetKeywordTargetPage>[0],
        auth,
        keywordTargetPageRepository,
      ),
```

- [ ] **Step 6: Run MCP tests**

Run:

```bash
rtk pnpm vitest run server/utils/mcp/tools/__tests__/keyword-target-pages.test.ts server/api/mcp/__tests__/tools-list.test.ts server/utils/mcp/__tests__/metadata.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
rtk git add server/utils/mcp/tools/keyword-target-pages.ts server/utils/mcp/tools/__tests__/keyword-target-pages.test.ts server/utils/mcp/metadata.ts server/utils/mcp/server.ts server/utils/mcp/tools/handlers.ts server/api/mcp/__tests__/tools-list.test.ts server/utils/mcp/__tests__/metadata.test.ts
rtk git commit -m "feat: add MCP keyword target page tool"
```

---

### Task 6: Final Verification

**Files:**
- All files changed by Tasks 1-5

- [ ] **Step 1: Run focused tests**

Run:

```bash
rtk pnpm vitest run server/utils/__tests__/project-keyword-target-pages.test.ts server/api/projects/__tests__/keyword-target-page-endpoint.test.ts server/api/projects/__tests__/performance-query-shape.test.ts app/pages/project-keyword-target-pages-ui.test.ts server/utils/mcp/tools/__tests__/keyword-target-pages.test.ts server/api/mcp/__tests__/tools-list.test.ts server/utils/mcp/__tests__/metadata.test.ts
```

Expected: PASS.

- [ ] **Step 2: Run typecheck**

Run:

```bash
rtk pnpm typecheck
```

Expected: PASS. If it fails because of unrelated pre-existing dirty files, capture the exact diagnostics and separate them from this feature's diagnostics before fixing anything.

- [ ] **Step 3: Inspect final diff**

Run:

```bash
rtk git status --short
rtk git diff --stat
```

Expected: only intended files from this feature are changed, plus any unrelated pre-existing user changes that remain unstaged.

- [ ] **Step 4: Confirm no final feature diff remains unstaged**

Run:

```bash
rtk git status --short
```

Expected: no unstaged keyword-target-page files remain. Unrelated pre-existing
user changes may still appear and must remain untouched.
