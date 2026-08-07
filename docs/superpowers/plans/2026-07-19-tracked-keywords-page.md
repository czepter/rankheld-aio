# Tracked Keywords Management Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the empty `serp-tracking/keywords/index.vue` stub into a real tracked-keywords management page (add, sort, search, assign target page, deactivate/reactivate); reduce `serp-tracking/settings.vue` to a placeholder.

**Architecture:** New `PATCH /tracked-keywords/[id]` endpoint (active toggle + target-page assignment) built on the existing `trackedKeywords` table (both columns already exist — no migration needed). A new lightweight `GET /pages/options` endpoint feeds the target-page dropdown. The page itself reuses the existing `TrackKeywordDialog.vue` component (already used by `rankings/index.vue`) instead of duplicating the add-form, and reuses `AppRankDeltaCell`/`AppSearchVolumeCell`/`AppPrototypeDataTable` exactly as `rankings/index.vue` does.

**Tech Stack:** Nuxt 3/4, Vue 3 `<script setup>`, Drizzle ORM (Postgres), vitest, `@nuxtjs/i18n`.

**Spec:** `docs/superpowers/specs/2026-07-19-tracked-keywords-page-design.md`

## Global Constraints

- **Spec correction (found during planning):** the spec says "no i18n — hardcoded German labels." This is wrong for page content — every sibling SERP page (`rankings/index.vue`, `rankings/[keyword].vue`) uses `useI18n()`/`t()`/`$t()` with keys under the `serp` namespace in `i18n/locales/de.ts:392` and its `en.ts` counterpart. Only the _sidebar_ (`AppSidebar.vue`) hardcodes German — that's a different, unrelated component. This plan follows the real page convention: **i18n keys for all new page copy**, added to both `de.ts` and `en.ts`.
- **Spec correction:** the spec describes moving the add-form "verbatim from settings.vue." Instead, reuse the existing `app/components/app/TrackKeywordDialog.vue` component directly (already does exactly this, already tested, already used by `rankings/index.vue`) — do not duplicate the inline form.
- No hard delete — only `active` boolean toggle (column already exists on `tracked_keywords`, default `true`).
- `targetPageId`/`targetPageUrl` columns already exist on `tracked_keywords` (schema.postgres.ts:1221-1224) — no migration needed for this plan.
- No change needed to the daily-measurement enqueue path (`server/workers/processors/serp-enqueue.ts`): it operates on the shared `serp_keywords` technical unit (line 37, `.where(eq(serpKeywords.active, true))`), not on a project's `tracked_keywords` row. A project's tracked-keyword `active` flag is purely list/UI-level (matches how `TrackedKeywordDto.active` is already returned by `listTrackedKeywordDtos` today with no filtering — both active and inactive rows come back). Deactivating in one project does not, and should not, stop measurement of a technical unit other projects may still track.
- Baseline: 8 pre-existing DB-connectivity test failures, 2 pre-existing typecheck errors. No NEW failures.
- `pnpm vitest run <file>`; full suite `pnpm test`; typecheck `pnpm typecheck`.

---

### Task 1: `PATCH /api/projects/[cuid]/tracked-keywords/[id]` endpoint

**Files:**

- Create: `server/api/projects/[cuid]/tracked-keywords/[id].patch.ts`
- Modify: `server/utils/serp-keywords.ts` (add `updateTrackedKeyword` function, near `getTrackedKeywordDetail` at line 265)
- Test: `server/api/projects/__tests__/tracked-keyword-patch.test.ts`

**Interfaces:**

- Consumes: `trackedKeywords` table (`server/db/schema.postgres.ts:1207-1238`), `pages` table (`:904-919`).
- Produces: `updateTrackedKeyword(projectId: number, trackedKeywordCuid: string, patch: { active?: boolean; targetPageId?: string | null }): Promise<{ ok: true } | { ok: false; reason: "not_found" | "target_page_not_found" }>` — used only by this endpoint. Endpoint returns the updated `TrackedKeywordDto` (reuses `listTrackedKeywordDtos`-style single-row fetch — see Step 3) on success, `404` with `{ statusMessage: "not_found" }` or `{ statusMessage: "target_page_not_found" }` on failure.

- [ ] **Step 1: Write the failing test**

```ts
// server/api/projects/__tests__/tracked-keyword-patch.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL("../[cuid]/tracked-keywords/[id].patch.ts", import.meta.url),
  ),
  "utf8",
);

describe("tracked-keyword PATCH endpoint", () => {
  it("requires an authenticated session", () => {
    expect(source).toContain("auth.api.getSession");
    expect(source).toContain("statusCode: 401");
  });

  it("scopes the tracked keyword to the authenticated user's project", () => {
    expect(source).toContain("eq(projects.userId, session.user.id)");
  });

  it("returns 404 when the tracked keyword does not belong to the project", () => {
    expect(source).toContain("not_found");
  });

  it("returns 404 when targetPageId does not resolve within the project", () => {
    expect(source).toContain("target_page_not_found");
  });

  it("calls updateTrackedKeyword with the parsed body", () => {
    expect(source).toContain("updateTrackedKeyword(");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run server/api/projects/__tests__/tracked-keyword-patch.test.ts`
Expected: FAIL — `ENOENT` (endpoint file doesn't exist yet).

- [ ] **Step 3: Implement `updateTrackedKeyword` in `server/utils/serp-keywords.ts`**

Add after `getTrackedKeywordDetail` (after line ~332, before the `listTrackedKeywordDtos` block). Import `pages` from `#server/db/schema.postgres` at the top of the file if not already imported (check existing imports first — `pages` is likely not yet imported into this file).

```ts
export async function updateTrackedKeyword(
  projectId: number,
  trackedKeywordCuid: string,
  patch: { active?: boolean; targetPageId?: string | null },
): Promise<
  { ok: true } | { ok: false; reason: "not_found" | "target_page_not_found" }
> {
  const [tracked] = await db
    .select({ id: trackedKeywords.id })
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
  }> = {};

  if (patch.active !== undefined) {
    update.active = patch.active;
  }

  if (patch.targetPageId !== undefined) {
    if (patch.targetPageId === null) {
      update.targetPageId = null;
      update.targetPageUrl = null;
    } else {
      const [page] = await db
        .select({ id: pages.id, url: pages.url })
        .from(pages)
        .where(
          and(
            eq(pages.cuid, patch.targetPageId),
            eq(pages.projectId, projectId),
          ),
        )
        .limit(1);
      if (!page) return { ok: false, reason: "target_page_not_found" };
      update.targetPageId = page.id;
      update.targetPageUrl = page.url;
    }
  }

  if (Object.keys(update).length > 0) {
    await db
      .update(trackedKeywords)
      .set(update)
      .where(eq(trackedKeywords.id, tracked.id));
  }

  return { ok: true };
}
```

- [ ] **Step 4: Implement the endpoint**

```ts
// server/api/projects/[cuid]/tracked-keywords/[id].patch.ts
import { defineEventHandler, readBody } from "h3";
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import {
  getTrackedKeywordDetail,
  projectDomain,
  updateTrackedKeyword,
} from "#server/utils/serp-keywords";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, id } = getRouterParams(event);
  const [project] = await db
    .select({ id: projects.id, rootUrl: projects.rootUrl })
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user.id),
      ),
    )
    .limit(1);
  if (!project) throw createError({ statusCode: 404 });

  const body = await readBody<{
    active?: boolean;
    targetPageId?: string | null;
  }>(event);

  const result = await updateTrackedKeyword(project.id, id as string, {
    active: body?.active,
    targetPageId: body?.targetPageId,
  });

  if (!result.ok)
    throw createError({ statusCode: 404, statusMessage: result.reason });

  const detail = await getTrackedKeywordDetail(
    project.id,
    projectDomain(project.rootUrl),
    id as string,
  );
  if (!detail)
    throw createError({ statusCode: 404, statusMessage: "not_found" });

  return detail;
});
```

Note: `getTrackedKeywordDetail` returns `KeywordRankingDetail`, not `TrackedKeywordDto` — check `shared/types/serp-rankings.ts` for `KeywordRankingDetail`'s shape before assuming field names match; the frontend (Task 3) only needs `active` and `targetPageUrl` off the response to update its local row, both of which exist on `KeywordRankingDetail` per the spec (it's a superset of `TrackedKeywordDto`'s fields plus GSC comparison fields — verify by reading the type before wiring the frontend call).

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run server/api/projects/__tests__/tracked-keyword-patch.test.ts`
Expected: PASS (5/5).

- [ ] **Step 6: Typecheck**

Run: `pnpm typecheck`
Expected: only the 2 pre-existing errors.

- [ ] **Step 7: Commit**

```bash
git add server/api/projects/\[cuid\]/tracked-keywords/\[id\].patch.ts server/utils/serp-keywords.ts server/api/projects/__tests__/tracked-keyword-patch.test.ts
git commit -m "feat(serp): add PATCH endpoint to activate/deactivate tracked keywords and assign target pages"
```

---

### Task 2: `GET /api/projects/[cuid]/pages/options` endpoint

**Files:**

- Create: `server/api/projects/[cuid]/pages/options.get.ts`
- Test: `server/api/projects/__tests__/pages-options.test.ts`

**Interfaces:**

- Consumes: `pages` table (`server/db/schema.postgres.ts:904-919`).
- Produces: `GET /api/projects/[cuid]/pages/options` → `{ pages: { id: string; url: string }[] }` (id = page cuid), sorted by `url` ascending. Consumed by Task 3's target-page dropdown.

- [ ] **Step 1: Write the failing test**

```ts
// server/api/projects/__tests__/pages-options.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(new URL("../[cuid]/pages/options.get.ts", import.meta.url)),
  "utf8",
);

describe("project pages options endpoint", () => {
  it("requires an authenticated session", () => {
    expect(source).toContain("auth.api.getSession");
    expect(source).toContain("statusCode: 401");
  });

  it("scopes pages to the authenticated user's project", () => {
    expect(source).toContain("eq(projects.userId, session.user.id)");
    expect(source).toContain("eq(pages.projectId, project.id)");
  });

  it("selects only id (cuid) and url, ordered by url", () => {
    expect(source).toContain("pages.cuid");
    expect(source).toContain("pages.url");
    expect(source).toContain("orderBy");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run server/api/projects/__tests__/pages-options.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Implement the endpoint**

```ts
// server/api/projects/[cuid]/pages/options.get.ts
import { defineEventHandler } from "h3";
import { and, asc, eq } from "drizzle-orm";

import { db } from "#server/db";
import { pages, projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user.id),
      ),
    )
    .limit(1);
  if (!project) throw createError({ statusCode: 404 });

  const rows = await db
    .select({ id: pages.cuid, url: pages.url })
    .from(pages)
    .where(and(eq(pages.projectId, project.id)))
    .orderBy(asc(pages.url));

  return { pages: rows };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run server/api/projects/__tests__/pages-options.test.ts`
Expected: PASS (3/3).

- [ ] **Step 5: Typecheck + commit**

Run: `pnpm typecheck` — only the 2 pre-existing errors.

```bash
git add server/api/projects/\[cuid\]/pages/options.get.ts server/api/projects/__tests__/pages-options.test.ts
git commit -m "feat(serp): add lightweight project pages options endpoint for target-page selection"
```

---

### Task 3: i18n keys for the keywords management page

**Files:**

- Modify: `i18n/locales/de.ts:392-451` (the `serp` block)
- Modify: `i18n/locales/en.ts` (find the matching `serp` block — same structure as `de.ts`)
- Test: `i18n/__tests__/serp-keywords-page-keys.test.ts` (new)

**Interfaces:**

- Produces: `t("serp.keywordsPage.*")` keys consumed by Task 4's page.

- [ ] **Step 1: Write the failing test**

```ts
// i18n/__tests__/serp-keywords-page-keys.test.ts
import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

const REQUIRED_KEYS = [
  "title",
  "columns.keyword",
  "columns.position",
  "columns.change",
  "columns.volume",
  "columns.features",
  "columns.device",
  "columns.targetPage",
  "columns.status",
  "columns.actions",
  "searchPlaceholder",
  "targetPagePlaceholder",
  "deactivate",
  "reactivate",
  "inactiveSectionTitle",
  "empty",
] as const;

function get(obj: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (acc, key) =>
        acc && typeof acc === "object"
          ? (acc as Record<string, unknown>)[key]
          : undefined,
      obj,
    );
}

describe("serp.keywordsPage i18n keys", () => {
  for (const key of REQUIRED_KEYS) {
    it(`de and en both define serp.keywordsPage.${key}`, () => {
      expect(get(de, `serp.keywordsPage.${key}`)).toBeTypeOf("string");
      expect(get(en, `serp.keywordsPage.${key}`)).toBeTypeOf("string");
    });
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run i18n/__tests__/serp-keywords-page-keys.test.ts`
Expected: FAIL — `serp.keywordsPage` keys undefined.

- [ ] **Step 3: Add the keys**

In `i18n/locales/de.ts`, inside the existing `serp: { ... }` object (after the `rankings` block that ends around line 415, before `detail:`), add:

```ts
    keywordsPage: {
      title: "Keywords",
      columns: {
        keyword: "Keyword",
        position: "Rang",
        change: "Δ",
        volume: "Volumen",
        features: "SERP-Features",
        device: "Gerät",
        targetPage: "Ziel-Seite",
        status: "Status",
        actions: "Aktion",
      },
      searchPlaceholder: "Keyword filtern",
      targetPagePlaceholder: "Keine Ziel-Seite",
      deactivate: "Deaktivieren",
      reactivate: "Reaktivieren",
      inactiveSectionTitle: "Deaktivierte Keywords",
      empty: "Noch keine Keywords verfolgt. Füge oben welche hinzu.",
    },
```

In `i18n/locales/en.ts`, find the equivalent `serp: { rankings: {...}, detail: {...}, trackDialog: {...}, device: {...} }` block (same nesting as `de.ts`) and add the matching English block:

```ts
    keywordsPage: {
      title: "Keywords",
      columns: {
        keyword: "Keyword",
        position: "Position",
        change: "Δ",
        volume: "Volume",
        features: "SERP Features",
        device: "Device",
        targetPage: "Target Page",
        status: "Status",
        actions: "Action",
      },
      searchPlaceholder: "Filter keyword",
      targetPagePlaceholder: "No target page",
      deactivate: "Deactivate",
      reactivate: "Reactivate",
      inactiveSectionTitle: "Deactivated Keywords",
      empty: "No keywords tracked yet. Add some above.",
    },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run i18n/__tests__/serp-keywords-page-keys.test.ts`
Expected: PASS.

- [ ] **Step 5: Typecheck + commit**

Run: `pnpm typecheck` — only the 2 pre-existing errors.

```bash
git add i18n/locales/de.ts i18n/locales/en.ts i18n/__tests__/serp-keywords-page-keys.test.ts
git commit -m "feat(serp): add i18n keys for tracked-keywords management page"
```

---

### Task 4: Rewrite `keywords/index.vue`

**Files:**

- Modify: `app/pages/project/[project]/serp-tracking/keywords/index.vue` (full rewrite, currently the Task-3-from-nav-plan stub)
- Test: `app/pages/project-serp-keywords-management.test.ts` (new)

**Interfaces:**

- Consumes: `TrackKeywordDialog.vue` (props `{ projectId: string }`, emits `tracked`), `GET /tracked-keywords` (existing, returns `TrackedKeywordListResponse`), `PATCH /tracked-keywords/[id]` (Task 1, body `{ active?: boolean; targetPageId?: string|null }`), `GET /pages/options` (Task 2, `{ pages: { id: string; url: string }[] }`), `AppRankDeltaCell`, `AppSearchVolumeCell`, `AppSerpFeatureBadge`, `AppPrototypeDataTable`, `AppPrototypeToolbar`, `AppPrototypePageHeader`, `AppMetricCard` — all used exactly as in `rankings/index.vue`. i18n keys from Task 3 (`serp.keywordsPage.*`).
- Produces: nothing consumed by later tasks in this plan (Task 5 only touches `settings.vue`).

- [ ] **Step 1: Write the failing test**

```ts
// app/pages/project-serp-keywords-management.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL(
      "./project/[project]/serp-tracking/keywords/index.vue",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("keywords management page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("reuses TrackKeywordDialog instead of a duplicate inline form", () => {
    expect(source).toContain("TrackKeywordDialog");
    expect(source).not.toContain("<textarea");
  });

  it("fetches the tracked-keywords list and pages options", () => {
    expect(source).toContain("/tracked-keywords");
    expect(source).toContain("/pages/options");
  });

  it("supports search filtering", () => {
    expect(source).toContain("search");
  });

  it("supports sorting by position", () => {
    expect(source).toContain("sort");
  });

  it("wires deactivate/reactivate via the PATCH endpoint", () => {
    expect(source).toContain("PATCH");
    expect(source).toContain("active");
  });

  it("separates active and inactive keywords into distinct sections", () => {
    expect(source).toContain("inactiveSectionTitle");
  });

  it("uses i18n for all page copy, not hardcoded German", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run app/pages/project-serp-keywords-management.test.ts`
Expected: FAIL — current stub has none of this (no `TrackKeywordDialog`, no `/tracked-keywords` fetch, etc).

- [ ] **Step 3: Implement the page**

```vue
<!-- app/pages/project/[project]/serp-tracking/keywords/index.vue -->
<script setup lang="ts">
import type {
  SerpFeatureFlag,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";

definePageMeta({ middleware: "auth", layout: "app", title: "Keywords" });

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, refresh } = await useAsyncData(
  `project-tracked-keywords:${projectId}`,
  () =>
    $fetch<{ keywords: TrackedKeywordDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords`,
      fetchOptions,
    ),
  { default: () => ({ keywords: [] }) },
);

const { data: pageOptions } = await useAsyncData(
  `project-pages-options:${projectId}`,
  () =>
    $fetch<{ pages: { id: string; url: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/options`,
      fetchOptions,
    ),
  { default: () => ({ pages: [] }) },
);

const search = ref("");
const sortDirection = ref<"asc" | "desc">("asc");

function toggleSort() {
  sortDirection.value = sortDirection.value === "asc" ? "desc" : "asc";
}

const filtered = computed(() => {
  const term = search.value.trim().toLowerCase();
  return term
    ? data.value.keywords.filter((k) => k.keyword.toLowerCase().includes(term))
    : data.value.keywords;
});

function bySortedPosition(rows: TrackedKeywordDto[]) {
  const withPos = rows.filter((k) => typeof k.position === "number");
  const withoutPos = rows.filter((k) => typeof k.position !== "number");
  withPos.sort((a, b) =>
    sortDirection.value === "asc"
      ? (a.position as number) - (b.position as number)
      : (b.position as number) - (a.position as number),
  );
  return [...withPos, ...withoutPos];
}

const activeKeywords = computed(() =>
  bySortedPosition(filtered.value.filter((k) => k.active)),
);
const inactiveKeywords = computed(() =>
  filtered.value.filter((k) => !k.active),
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.keywordsPage.title") },
]);

async function setActive(keyword: TrackedKeywordDto, active: boolean) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keyword.id)}`,
    { method: "PATCH", body: { active } },
  );
  await refresh();
}

async function setTargetPage(
  keyword: TrackedKeywordDto,
  targetPageId: string | null,
) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keyword.id)}`,
    { method: "PATCH", body: { targetPageId } },
  );
  await refresh();
}
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="$t('serp.keywordsPage.title')"
      :crumbs="crumbs"
    >
      <template #actions>
        <TrackKeywordDialog :project-id="projectId" @tracked="refresh" />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <AppPrototypeToolbar>
        <template #filters>
          <div class="relative">
            <label for="keywords-search" class="sr-only">{{
              $t("serp.keywordsPage.searchPlaceholder")
            }}</label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="keywords-search"
              v-model="search"
              type="search"
              :placeholder="$t('serp.keywordsPage.searchPlaceholder')"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
        </template>
      </AppPrototypeToolbar>

      <div class="prototype-card overflow-hidden">
        <table class="w-full text-sm">
          <thead>
            <tr
              class="border-b border-border text-left text-xs text-muted-foreground"
            >
              <th class="px-4 py-2">
                {{ $t("serp.keywordsPage.columns.keyword") }}
              </th>
              <th
                class="cursor-pointer px-4 py-2 text-right"
                @click="toggleSort"
              >
                {{ $t("serp.keywordsPage.columns.position") }}
              </th>
              <th class="px-4 py-2 text-right">
                {{ $t("serp.keywordsPage.columns.change") }}
              </th>
              <th class="px-4 py-2 text-right">
                {{ $t("serp.keywordsPage.columns.volume") }}
              </th>
              <th class="px-4 py-2">
                {{ $t("serp.keywordsPage.columns.features") }}
              </th>
              <th class="px-4 py-2">
                {{ $t("serp.keywordsPage.columns.device") }}
              </th>
              <th class="px-4 py-2">
                {{ $t("serp.keywordsPage.columns.targetPage") }}
              </th>
              <th class="px-4 py-2">
                {{ $t("serp.keywordsPage.columns.status") }}
              </th>
              <th class="px-4 py-2">
                {{ $t("serp.keywordsPage.columns.actions") }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="k in activeKeywords"
              :key="k.id"
              class="border-b border-border last:border-0"
            >
              <td class="px-4 py-2 font-medium">{{ k.keyword }}</td>
              <td class="px-4 py-2 text-right">
                {{ k.pending ? "—" : (k.position ?? "—") }}
              </td>
              <td class="px-4 py-2 text-right">
                <AppRankDeltaCell :change="k.change" />
              </td>
              <td class="px-4 py-2 text-right">
                <AppSearchVolumeCell :volume="k.searchVolume" />
              </td>
              <td class="px-4 py-2">
                <div class="flex flex-wrap gap-1">
                  <AppSerpFeatureBadge
                    v-for="feature in k.features as SerpFeatureFlag[]"
                    :key="feature"
                    :feature="feature"
                  />
                </div>
              </td>
              <td class="px-4 py-2">
                {{
                  k.device === "mobile"
                    ? $t("serp.device.mobile")
                    : $t("serp.device.desktop")
                }}
              </td>
              <td class="px-4 py-2">
                <select
                  class="h-7 rounded-sm border border-border bg-secondary px-2 text-xs"
                  :value="
                    pageOptions.pages.find((p) => p.url === k.targetPageUrl)
                      ?.id ?? ''
                  "
                  @change="
                    setTargetPage(
                      k,
                      ($event.target as HTMLSelectElement).value || null,
                    )
                  "
                >
                  <option value="">
                    {{ $t("serp.keywordsPage.targetPagePlaceholder") }}
                  </option>
                  <option
                    v-for="p in pageOptions.pages"
                    :key="p.id"
                    :value="p.id"
                  >
                    {{ p.url }}
                  </option>
                </select>
              </td>
              <td class="px-4 py-2">
                {{
                  k.pending
                    ? $t("serp.rankings.pendingStatus")
                    : $t("serp.rankings.activeStatus")
                }}
              </td>
              <td class="px-4 py-2">
                <Button
                  variant="outline"
                  size="sm"
                  @click="setActive(k, false)"
                >
                  {{ $t("serp.keywordsPage.deactivate") }}
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
        <p
          v-if="activeKeywords.length === 0 && inactiveKeywords.length === 0"
          class="px-4 py-6 text-sm text-muted-foreground"
        >
          {{ $t("serp.keywordsPage.empty") }}
        </p>
      </div>

      <div
        v-if="inactiveKeywords.length > 0"
        class="prototype-card overflow-hidden opacity-60"
      >
        <div class="border-b border-border px-4 py-3">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.keywordsPage.inactiveSectionTitle") }} ({{
              inactiveKeywords.length
            }})
          </h2>
        </div>
        <ul class="divide-y divide-border">
          <li
            v-for="k in inactiveKeywords"
            :key="k.id"
            class="flex items-center justify-between px-4 py-2.5 text-sm"
          >
            <span>{{ k.keyword }}</span>
            <Button variant="outline" size="sm" @click="setActive(k, true)">
              {{ $t("serp.keywordsPage.reactivate") }}
            </Button>
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>
```

Verify component auto-import names (`TrackKeywordDialog`, `AppRankDeltaCell`, `AppSearchVolumeCell`, `AppSerpFeatureBadge`, `AppPrototypeDataTable`/`AppPrototypeToolbar`/`AppPrototypePageHeader`/`AppMetricCard`) against how `rankings/index.vue` imports/uses them — Nuxt auto-imports components from `app/components/**` by filename with directory prefix stripped for the `app/` dir (confirmed by `rankings/index.vue` using `<AppTrackKeywordDialog>` for a file actually named `TrackKeywordDialog.vue` under `app/components/app/` — the `App` prefix comes from the `app/` subdirectory, not the filename). Use the exact same tag Nuxt resolves — check `rankings/index.vue`'s template for the precise tag name before assuming.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run app/pages/project-serp-keywords-management.test.ts`
Expected: PASS (8/8).

- [ ] **Step 5: Typecheck**

Run: `pnpm typecheck`
Expected: only the 2 pre-existing errors. Fix any type mismatches against `TrackedKeywordDto`/`KeywordRankingDetail` discovered here.

- [ ] **Step 6: Commit**

```bash
git add app/pages/project/\[project\]/serp-tracking/keywords/index.vue app/pages/project-serp-keywords-management.test.ts
git commit -m "feat(serp): build tracked-keywords management page (add, sort, search, target page, deactivate)"
```

---

### Task 5: Reduce `settings.vue` to a placeholder

**Files:**

- Modify: `app/pages/project/[project]/serp-tracking/settings.vue` (full rewrite)
- Test: `app/pages/project-serp-settings-placeholder.test.ts` (new)

**Interfaces:**

- Consumes: nothing new.
- Produces: nothing consumed elsewhere.

- [ ] **Step 1: Write the failing test**

```ts
// app/pages/project-serp-settings-placeholder.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL("./project/[project]/serp-tracking/settings.vue", import.meta.url),
  ),
  "utf8",
);

describe("serp-tracking settings placeholder", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("no longer fetches or submits tracked-keyword data", () => {
    expect(source).not.toContain("useAsyncData");
    expect(source).not.toContain("$fetch");
    expect(source).not.toContain("<textarea");
  });

  it("shows a coming-soon empty state", () => {
    expect(source).toContain("AppPrototypePageHeader");
    expect(source).toContain("folgt in Kürze");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run app/pages/project-serp-settings-placeholder.test.ts`
Expected: FAIL — current `settings.vue` still has the form/list/`useAsyncData`.

- [ ] **Step 3: Rewrite the page**

```vue
<!-- app/pages/project/[project]/serp-tracking/settings.vue -->
<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "SERP-Tracking Einstellungen",
});

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Einstellungen" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Einstellungen" :crumbs="crumbs" />
    <section class="prototype-content">
      <div class="prototype-card">
        <p class="px-4 py-6 text-sm text-muted-foreground">
          Konfiguration folgt in Kürze. Keywords hinzufügen und verwalten geht
          jetzt direkt über die Keywords-Seite.
        </p>
      </div>
    </section>
  </div>
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run app/pages/project-serp-settings-placeholder.test.ts`
Expected: PASS (3/3).

- [ ] **Step 5: Check for now-orphaned test coverage**

The old `settings.vue` had SSE-refresh wiring (`useProjectEvents`) and a submit flow. Run a repo-wide search for tests that exercised the _old_ settings.vue behavior (form submission, SSE refresh) — e.g. `grep -rln "serp-tracking/settings" app --include="*.test.ts"` — and check whether any pre-existing test (not the one you just wrote) asserted on the old form/list. If found, that test now fails because the behavior moved to `keywords/index.vue` (Task 4) — verify Task 4's test already covers the same behavior, then delete or update the stale old-settings test (it's testing behavior that no longer lives there, not a regression).

- [ ] **Step 6: Typecheck + full suite**

Run: `pnpm typecheck` — only the 2 pre-existing errors.
Run: `pnpm test` — compare failure count/names against the 8 pre-existing DB-connectivity baseline. No new failures.

- [ ] **Step 7: Commit**

```bash
git add app/pages/project/\[project\]/serp-tracking/settings.vue app/pages/project-serp-settings-placeholder.test.ts
git commit -m "refactor(serp): reduce settings.vue to a placeholder now that keywords/index.vue owns add+manage"
```
