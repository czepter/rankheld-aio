# Keyword Ranking Row Target Actions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the vague ranking table status column with a target-page badge and row actions for setting or removing the keyword target page.

**Architecture:** Reuse the existing keyword target-page utility as the validation boundary, adding a clear operation beside the existing set operation. Add a DELETE endpoint next to the current PATCH endpoint. Render the keyword detail ranking table locally instead of forcing row actions into the generic string-only `AppPrototypeDataTable`.

**Tech Stack:** Nuxt 4, Vue 3 `<script setup>`, h3 server handlers, Drizzle ORM, Vitest, Reka/shadcn dropdown menu components, Nuxt Icon Lucide icons.

---

## File Structure

- Modify `server/utils/project-keyword-target-pages.ts`: add shared keyword lookup helper and `clearKeywordQueryTargetPageForUser`.
- Modify `server/api/projects/[cuid]/queries/[query]/target-page.patch.ts`: keep existing set behavior unchanged.
- Create `server/api/projects/[cuid]/queries/[query]/target-page.delete.ts`: authenticated clear endpoint.
- Modify `server/api/projects/__tests__/keyword-target-page-endpoint.test.ts`: add utility and DELETE endpoint tests.
- Modify `app/pages/project/[project]/keywords/[query].vue`: remove `Status` column, render target badge in `Seite`, add three-dots row menu, call PATCH/DELETE from row actions.
- Modify `app/pages/project-keyword-target-pages-ui.test.ts`: update UI contract expectations for the new table and row actions.

## Task 1: Add Target-Page Clear Server Utility

**Files:**
- Modify: `server/utils/project-keyword-target-pages.ts`
- Test: `server/api/projects/__tests__/keyword-target-page-endpoint.test.ts`

- [ ] **Step 1: Write failing utility tests**

Add these tests inside `describe("setKeywordQueryTargetPageForUser", () => { ... })` in `server/api/projects/__tests__/keyword-target-page-endpoint.test.ts`:

```ts
  it("clears an existing target page and returns unset status", async () => {
    setSelectResults([
      [{ id: 1 }],
      [{ ...keywordRow, targetPageId: 42, targetPageUrl: null }],
    ]);
    const updateBuilder = setUpdateResult([
      { ...keywordRow, targetPageId: null, targetPageUrl: null },
    ]);

    const result = await targetPageUtils.clearKeywordQueryTargetPageForUser({
      userId: "user_1",
      projectCuid: "project_cuid",
      keywordQueryCuidOrText: "keyword_cuid",
    });

    expect(updateBuilder.set).toHaveBeenCalledWith({
      targetPageId: null,
      targetPageUrl: null,
      updatedAt: expect.any(Date),
    });
    expect(result).toEqual({
      keywordQuery: {
        id: "keyword_cuid",
        firstSeenDate: "2026-01-01",
        lastSeenDate: "2026-01-31",
        targetPage: null,
      },
      targetPage: null,
      targetStatus: "unset",
    });
  });

  it("rejects synthetic unassigned keyword clearing with statusCode 400", async () => {
    setSelectResults([
      [{ id: 1 }],
      [
        {
          ...keywordRow,
          query: "Nicht zugeordnet",
          normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        },
      ],
    ]);
    setUpdateResult([]);

    await expect(
      targetPageUtils.clearKeywordQueryTargetPageForUser({
        userId: "user_1",
        projectCuid: "project_cuid",
        keywordQueryCuidOrText: "keyword_cuid",
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: "Synthetic unassigned keywords cannot have target pages",
    });
    expect(mocks.db.update).not.toHaveBeenCalled();
  });
```

- [ ] **Step 2: Run tests to verify failure**

Run:

```bash
rtk pnpm vitest run server/api/projects/__tests__/keyword-target-page-endpoint.test.ts
```

Expected: FAIL because `clearKeywordQueryTargetPageForUser` is not exported.

- [ ] **Step 3: Refactor keyword lookup and implement clear utility**

In `server/utils/project-keyword-target-pages.ts`, add this helper above `export async function setKeywordQueryTargetPageForUser`:

```ts
async function resolveProjectAndKeywordQueryForUser({
  userId,
  projectCuid,
  keywordQueryCuidOrText,
}: Pick<
  KeywordQueryTargetPageArgs,
  "keywordQueryCuidOrText" | "projectCuid" | "userId"
>) {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.cuid, projectCuid), eq(projects.userId, userId)))
    .limit(1);

  if (!project) throw createError({ statusCode: 404 });

  const rawQueryText = decodeRouteParam(keywordQueryCuidOrText);
  const normalizedQuery = normalizeProjectKeywordQuery(rawQueryText);

  const [keywordQueryByCuid] = await db
    .select()
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, project.id),
        eq(keywordQueries.cuid, keywordQueryCuidOrText),
      ),
    )
    .limit(1);
  let keywordQuery = keywordQueryByCuid;

  if (!keywordQuery) {
    const [keywordQueryByText] = await db
      .select()
      .from(keywordQueries)
      .where(
        and(
          eq(keywordQueries.projectId, project.id),
          eq(keywordQueries.normalizedQuery, normalizedQuery),
        ),
      )
      .limit(1);
    keywordQuery = keywordQueryByText;
  }

  if (!keywordQuery) throw createError({ statusCode: 404 });
  if (keywordQuery.normalizedQuery === UNASSIGNED_KEYWORD_NORMALIZED_QUERY) {
    throw createError({
      statusCode: 400,
      statusMessage: "Synthetic unassigned keywords cannot have target pages",
    });
  }

  return { keywordQuery, project };
}
```

Then replace the duplicated project/keyword lookup block at the beginning of `setKeywordQueryTargetPageForUser` with:

```ts
  const { keywordQuery, project } = await resolveProjectAndKeywordQueryForUser({
    userId,
    projectCuid,
    keywordQueryCuidOrText,
  });
```

Add this new export below `setKeywordQueryTargetPageForUser`:

```ts
export async function clearKeywordQueryTargetPageForUser({
  userId,
  projectCuid,
  keywordQueryCuidOrText,
}: Pick<
  KeywordQueryTargetPageArgs,
  "keywordQueryCuidOrText" | "projectCuid" | "userId"
>) {
  const { keywordQuery } = await resolveProjectAndKeywordQueryForUser({
    userId,
    projectCuid,
    keywordQueryCuidOrText,
  });

  const [updatedKeywordQuery] = await db
    .update(keywordQueries)
    .set({
      targetPageId: null,
      targetPageUrl: null,
      updatedAt: new Date(),
    })
    .where(eq(keywordQueries.id, keywordQuery.id))
    .returning();

  if (!updatedKeywordQuery) throw createError({ statusCode: 500 });

  return {
    keywordQuery: {
      id: updatedKeywordQuery.cuid,
      firstSeenDate: updatedKeywordQuery.firstSeenDate,
      lastSeenDate: updatedKeywordQuery.lastSeenDate,
      targetPage: null,
    },
    targetPage: null,
    targetStatus: "unset" as const,
  };
}
```

- [ ] **Step 4: Run utility tests**

Run:

```bash
rtk pnpm vitest run server/api/projects/__tests__/keyword-target-page-endpoint.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit utility changes**

Run:

```bash
rtk git add server/utils/project-keyword-target-pages.ts server/api/projects/__tests__/keyword-target-page-endpoint.test.ts
rtk git commit -m "feat: add keyword target page clear utility"
```

## Task 2: Add Target-Page DELETE Endpoint

**Files:**
- Create: `server/api/projects/[cuid]/queries/[query]/target-page.delete.ts`
- Modify: `server/api/projects/__tests__/keyword-target-page-endpoint.test.ts`

- [ ] **Step 1: Add DELETE endpoint loader and tests**

In `server/api/projects/__tests__/keyword-target-page-endpoint.test.ts`, add this loader after `loadEndpointHandler`:

```ts
async function loadDeleteEndpointHandler() {
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  vi.stubGlobal("createError", createHttpError);
  vi.stubGlobal(
    "getRouterParams",
    (event: { params: Record<string, string> }) => event.params,
  );

  const endpoint = await import("../[cuid]/queries/[query]/target-page.delete");
  return endpoint.default as (event: unknown) => Promise<unknown>;
}
```

Add this new describe block after the existing PATCH endpoint tests:

```ts
describe("keyword target page DELETE endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires an authenticated user", async () => {
    mocks.authGetSession.mockResolvedValue(null);
    const helper = vi.spyOn(
      targetPageUtils,
      "clearKeywordQueryTargetPageForUser",
    );
    const handler = await loadDeleteEndpointHandler();

    await expect(
      handler({
        headers: new Headers(),
        params: { cuid: "project_cuid", query: "keyword_cuid" },
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(helper).not.toHaveBeenCalled();
  });

  it("calls the clear helper with route params", async () => {
    mocks.authGetSession.mockResolvedValue({ user: { id: "user_1" } });
    const helperResult = {
      keywordQuery: {
        id: "keyword_cuid",
        firstSeenDate: "2026-01-01",
        lastSeenDate: "2026-01-31",
        targetPage: null,
      },
      targetPage: null,
      targetStatus: "unset" as const,
    };
    const helper = vi
      .spyOn(targetPageUtils, "clearKeywordQueryTargetPageForUser")
      .mockResolvedValue(helperResult);
    const handler = await loadDeleteEndpointHandler();

    const response = await handler({
      headers: new Headers(),
      params: { cuid: "project_cuid", query: "keyword_cuid" },
    });

    expect(helper).toHaveBeenCalledWith({
      userId: "user_1",
      projectCuid: "project_cuid",
      keywordQueryCuidOrText: "keyword_cuid",
    });
    expect(response).toEqual(helperResult);
  });
});
```

- [ ] **Step 2: Run endpoint tests to verify failure**

Run:

```bash
rtk pnpm vitest run server/api/projects/__tests__/keyword-target-page-endpoint.test.ts
```

Expected: FAIL because `target-page.delete.ts` does not exist.

- [ ] **Step 3: Create DELETE endpoint**

Create `server/api/projects/[cuid]/queries/[query]/target-page.delete.ts`:

```ts
import { auth } from "#server/utils/auth";
import { clearKeywordQueryTargetPageForUser } from "#server/utils/project-keyword-target-pages";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, query } = getRouterParams(event);
  if (typeof cuid !== "string" || typeof query !== "string") {
    throw createError({ statusCode: 404 });
  }

  return clearKeywordQueryTargetPageForUser({
    userId: session.user.id,
    projectCuid: cuid,
    keywordQueryCuidOrText: query,
  });
});
```

- [ ] **Step 4: Run endpoint tests**

Run:

```bash
rtk pnpm vitest run server/api/projects/__tests__/keyword-target-page-endpoint.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit endpoint changes**

Run:

```bash
rtk git add 'server/api/projects/[cuid]/queries/[query]/target-page.delete.ts' server/api/projects/__tests__/keyword-target-page-endpoint.test.ts
rtk git commit -m "feat: add keyword target page clear endpoint"
```

## Task 3: Update Keyword Detail UI Contract Tests

**Files:**
- Modify: `app/pages/project-keyword-target-pages-ui.test.ts`

- [ ] **Step 1: Replace the detail UI contract test**

In `app/pages/project-keyword-target-pages-ui.test.ts`, replace the body of `it("provides target-page editing in keyword detail", () => { ... })` with:

```ts
    const source = readAppFile(
      "app/pages/project/[project]/keywords/[query].vue",
    );

    expect(source).toContain("Zielseite festlegen");
    expect(source).toContain("canEditTargetPage");
    expect(source).toContain("targetPageSearch");
    expect(source).toContain("saveTargetPage");
    expect(source).toContain("removeTargetPage");
    expect(source).toContain("targetStatusSummary");
    expect(source).toContain("mode=all");
    expect(source).toContain("Als Zielseite setzen");
    expect(source).toContain("Zielseite entfernen");
```

Add this new test after it:

```ts
  it("renders ranking page target actions instead of row status text", () => {
    const source = readAppFile(
      "app/pages/project/[project]/keywords/[query].vue",
    );

    expect(source).toContain("lucide:ellipsis");
    expect(source).toContain("isTargetRankingRow(pageRow)");
    expect(source).toContain("Zielseite</span>");
    expect(source).toContain("removeTargetPage");
    expect(source).not.toContain('{ key: "status", label: "Status"');
    expect(source).not.toContain('"Aktiv · Zielseite"');
    expect(source).not.toContain(':columns="pageColumns"');
  });
```

- [ ] **Step 2: Run UI contract tests to verify failure**

Run:

```bash
rtk pnpm vitest run app/pages/project-keyword-target-pages-ui.test.ts
```

Expected: FAIL because `removeTargetPage`, `lucide:ellipsis`, and the local row actions do not exist yet, while `pageColumns` and row status still exist.

- [ ] **Step 3: Commit failing test only if using a red commit workflow**

Skip committing at this step unless the team intentionally commits failing tests. The normal flow continues to Task 4.

## Task 4: Render Target Badge and Row Action Menu

**Files:**
- Modify: `app/pages/project/[project]/keywords/[query].vue`
- Test: `app/pages/project-keyword-target-pages-ui.test.ts`

- [ ] **Step 1: Add row action state and remove action**

In `app/pages/project/[project]/keywords/[query].vue`, near the existing target page refs:

```ts
const targetPageDialogOpen = ref(false);
const targetPageSearch = ref("");
const targetPageSaving = ref(false);
const targetPageError = ref<string | null>(null);
```

add:

```ts
const targetPageRowActionPending = ref<string | null>(null);
```

After `saveTargetPage`, add:

```ts
async function removeTargetPage() {
  targetPageRowActionPending.value = "__remove__";
  targetPageError.value = null;

  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/queries/${encodeURIComponent(keywordQueryId)}/target-page`,
      {
        method: "DELETE",
      },
    );
    await refreshNuxtData(queryListDataKey.value);
    await refreshQueryDetail();
  } catch {
    targetPageError.value = "Zielseite konnte nicht aktualisiert werden.";
  } finally {
    targetPageRowActionPending.value = null;
  }
}
```

Change the `catch` block in `saveTargetPage` from:

```ts
    targetPageError.value = "Zielseite konnte nicht gespeichert werden.";
```

to:

```ts
    targetPageError.value = "Zielseite konnte nicht aktualisiert werden.";
```

- [ ] **Step 2: Add row action set helper**

After `removeTargetPage`, add:

```ts
async function setTargetPageFromRankingRow(pageRow: PageRow) {
  if (!pageRow.id) {
    targetPageError.value = "Zielseite konnte nicht aktualisiert werden.";
    return;
  }

  targetPageRowActionPending.value = pageRow.id;
  targetPageError.value = null;

  try {
    await saveTargetPage(pageRow.id);
  } finally {
    targetPageRowActionPending.value = null;
  }
}
```

This reuses `saveTargetPage` so the existing PATCH path and refresh behavior stay in one place.

- [ ] **Step 3: Remove display-only row status and page columns**

Replace `rankedPageRows` with:

```ts
const rankedPageRows = computed(() =>
  rankedPages.value.map((pageRow) => ({
    id: pageRow.id,
    raw: pageRow,
    page: displayUrl(pageRow.url),
    clicks: formatInt(pageRow.clicks),
    impressions: formatInt(pageRow.impressions),
    ctr: formatPct(pageRow.ctr),
    position: formatOptionalPosition(pageRow.position),
    to: pagePath(pageRow),
  })),
);
```

Remove the entire `pageColumns` constant:

```ts
const pageColumns = [
  { key: "page", label: "Seite" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressions", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Pos.", align: "right" as const },
  { key: "status", label: "Status", align: "left" as const },
];
```

- [ ] **Step 4: Replace rank table component with local table markup**

Replace the `<AppPrototypeDataTable ... />` block inside the current ranking pages card with:

```vue
                <table class="w-full text-sm">
                  <thead>
                    <tr
                      class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
                    >
                      <th class="px-4 py-2 text-left font-medium">Seite</th>
                      <th class="px-4 py-2 text-right font-medium">Klicks</th>
                      <th class="px-4 py-2 text-right font-medium">
                        Impressions
                      </th>
                      <th class="px-4 py-2 text-right font-medium">CTR</th>
                      <th class="px-4 py-2 text-right font-medium">Pos.</th>
                      <th class="w-10 px-2 py-2">
                        <span class="sr-only">Aktionen</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="pageRow in rankedPageRows"
                      :key="`${pageRow.raw.url}:${pageRow.raw.position}`"
                      class="border-b border-border last:border-0 hover:bg-secondary/40"
                    >
                      <td class="px-4 py-2 text-[13px]">
                        <NuxtLink
                          :to="pageRow.to"
                          class="inline-flex max-w-[360px] items-center gap-2 text-primary/90 hover:underline"
                        >
                          <span class="truncate">{{ pageRow.page }}</span>
                          <span
                            v-if="isTargetRankingRow(pageRow.raw)"
                            class="shrink-0 rounded-sm border border-border bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-foreground"
                          >
                            Zielseite</span
                          >
                        </NuxtLink>
                      </td>
                      <td class="whitespace-nowrap px-4 py-2 text-right text-[13px]">
                        {{ pageRow.clicks }}
                      </td>
                      <td class="whitespace-nowrap px-4 py-2 text-right text-[13px]">
                        {{ pageRow.impressions }}
                      </td>
                      <td class="whitespace-nowrap px-4 py-2 text-right text-[13px]">
                        {{ pageRow.ctr }}
                      </td>
                      <td class="whitespace-nowrap px-4 py-2 text-right text-[13px]">
                        {{ pageRow.position }}
                      </td>
                      <td class="px-2 py-2 text-right">
                        <DropdownMenu v-if="canEditTargetPage">
                          <DropdownMenuTrigger as-child>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              class="size-8"
                              :aria-label="`Zielseiten-Aktionen fuer ${pageRow.page}`"
                            >
                              <Icon
                                name="lucide:ellipsis"
                                class="size-4"
                                aria-hidden="true"
                              />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" class="min-w-44">
                            <DropdownMenuItem
                              v-if="isTargetRankingRow(pageRow.raw)"
                              :disabled="
                                targetPageRowActionPending === '__remove__'
                              "
                              class="text-danger focus:text-danger"
                              @click="removeTargetPage"
                            >
                              Zielseite entfernen
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              v-else
                              :disabled="
                                !pageRow.id ||
                                targetPageRowActionPending === pageRow.id
                              "
                              @click="setTargetPageFromRankingRow(pageRow.raw)"
                            >
                              Als Zielseite setzen
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                    <tr
                      v-if="rankedPageRows.length === 0"
                      class="border-b border-border last:border-0"
                    >
                      <td
                        colspan="6"
                        class="px-4 py-6 text-center text-sm text-muted-foreground"
                      >
                        Keine query-spezifischen Seitendaten verfügbar.
                      </td>
                    </tr>
                  </tbody>
                </table>
```

- [ ] **Step 5: Run UI contract tests**

Run:

```bash
rtk pnpm vitest run app/pages/project-keyword-target-pages-ui.test.ts
```

Expected: PASS.

- [ ] **Step 6: Run typecheck for Vue/template correctness**

Run:

```bash
rtk pnpm typecheck
```

Expected: PASS.

- [ ] **Step 7: Commit UI changes**

Run:

```bash
rtk git add 'app/pages/project/[project]/keywords/[query].vue' app/pages/project-keyword-target-pages-ui.test.ts
rtk git commit -m "feat: add keyword ranking target row actions"
```

## Task 5: Final Verification

**Files:**
- Verify only; no intended file changes.

- [ ] **Step 1: Run focused tests**

Run:

```bash
rtk pnpm vitest run server/api/projects/__tests__/keyword-target-page-endpoint.test.ts app/pages/project-keyword-target-pages-ui.test.ts
```

Expected: PASS.

- [ ] **Step 2: Run typecheck**

Run:

```bash
rtk pnpm typecheck
```

Expected: PASS.

- [ ] **Step 3: Inspect worktree**

Run:

```bash
rtk git status --short
```

Expected: only pre-existing unrelated changes remain, such as `AGENTS.md`, `.superpowers/brainstorm/...`, or worker files if they were not intentionally committed separately.

- [ ] **Step 4: Report completion**

Summarize:

```text
Implemented keyword ranking row target actions.
Verified with focused Vitest tests and Nuxt typecheck.
No app dev server or Docker container was started.
```

Do not claim visual browser verification unless the user has already started the app and the UI was checked against that running service.
