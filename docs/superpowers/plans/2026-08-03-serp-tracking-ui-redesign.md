# SERP Tracking UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the four SERP tracking surfaces along one axis — Rankings aggregates, Keywords lists, detail configures a single keyword, Gruppen aggregates groups — removing the duplicated keyword table and the inline settings cells.

**Architecture:** Overwhelmingly frontend. Four small server-side additions supply data the UI needs but does not yet receive (`bestPositionDate`/`worstPositionDate`, `groupId`/`groupName` on the keyword detail DTO, rules on the group list DTO, and three bulk-update endpoints mirroring the existing `bulk-frequency.post.ts`). Everything else — `lastMeasuredAt`, `change`, `rankedCount`, `measuredAt`, `previousMeasuredAt`, `featureItems`, `rankAbsolute` — is already returned by the API and merely unused by the current UI.

**Tech Stack:** Nuxt 4, Vue 3 `<script setup>`, TypeScript, Tailwind, vitest, Drizzle, h3.

## Global Constraints

- **Spec:** `docs/superpowers/specs/2026-08-03-serp-tracking-ui-redesign-design.md`. Read it before starting.
- **Branch:** `feat/serp-ui-overhaul`. Do not merge to `main`; `dev` is the integration branch.
- **Test style:** This repo's page/component tests are **source-text assertions** (`readFileSync` + `expect(source).toContain(...)`), not mounted-component tests. Follow that existing style — do not introduce `@vue/test-utils` mounting for these pages.
- **Several existing tests assert the design being removed.** They are characterization tests locking in current behaviour. Each task below names the exact assertions to rewrite. Rewriting them is part of the task, not a workaround.
- **Unit test command:** `pnpm vitest run --project unit <path>`
- **i18n:** German is primary. Every new key goes in **both** `i18n/locales/de.ts` and `i18n/locales/en.ts`. Existing SERP keys live under `serp:` — `keywordsPage` (de.ts:494), `detail` (de.ts:523), `detail.snapshot` (de.ts:547), `groups` (de.ts:567). No hardcoded German in `.vue` files.
- **No DB-level enums.** Not relevant here (no schema changes), but holds if one arises.
- **Commit after every task.** Conventional Commits.

---

### Task 1: Rankings — remove the duplicated keyword table

Pure deletion. The page renders the tracked-keyword list twice: as three trend cards and again as a full table at the bottom. The bottom table goes.

**Files:**
- Modify: `app/pages/project/[project]/serp-tracking/rankings/index.vue`
- Test: `app/pages/project-serp-rankings-list.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: nothing later tasks rely on.

- [ ] **Step 1: Rewrite the guard test**

In `app/pages/project-serp-rankings-list.test.ts`, **delete** this test entirely — `rankingUrl` and `cannibalizationUrls` appear on this page only inside the bottom table, so the assertion cannot survive its removal. That signal is already covered on the Keywords page by `project-serp-keywords-management.test.ts`.

```ts
  it("surfaces the ranking URL and a cannibalization signal per keyword", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("rankingUrl");
    expect(source).toContain("cannibalizationUrls");
  });
```

Then add, in the same `describe` block:

```ts
  it("aggregates rather than repeating the keyword list — no bottom table, no second search", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).not.toContain("AppPrototypeToolbar");
    expect(source).not.toContain("rankingColumns");
    expect(source).not.toContain("rankingRows");
    expect(source).not.toContain("ranking-search");
  });

  it("keeps the KPI strip, trend chart and the three aggregate cards", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("AppMetricCard");
    expect(source).toContain("AppPrototypeTrendChart");
    expect(source).toContain("trend.pagesTitle");
    expect(source).toContain("trend.keywordsTitle");
    expect(source).toContain("trend.groupsTitle");
  });
```

Leave every other test in the file untouched. In particular `"makes rows clickable to the keyword detail route"` still passes: `:row-to=` survives on the keyword trend card (`:row-to="rowDestination"`) and `/rankings/` survives in `keywordTrendRows`'s `localePath`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run --project unit app/pages/project-serp-rankings-list.test.ts`
Expected: FAIL — the two new tests fail because `AppPrototypeToolbar`, `rankingColumns`, `rankingRows` and `ranking-search` are all still present.

- [ ] **Step 3: Delete the template block**

In `rankings/index.vue`, delete from the `<AppPrototypeToolbar>` opening tag through the closing `</div>` of the table card — the whole region currently at lines 586-649, i.e. everything between the groups trend card's closing `</div>` and the `</template>` that closes the `v-else`.

That removes: the toolbar with `ranking-search`, and the `prototype-card` wrapping `AppPrototypeDataTable` with `:columns="rankingColumns"`, including its `#cell-change`, `#cell-volume`, `#cell-rankingUrl` and `#cell-features` slots.

- [ ] **Step 4: Delete the now-unreachable script members**

In the same file's `<script setup>`, delete:

- `const search = ref("");` (line 87)
- the `filtered` computed (lines 89-95)
- the `rankingColumns` computed (lines 419-428)
- the `rowFor` function (lines 430-443)
- `const rankingRows = computed(() => filtered.value.map(rowFor));` (line 445)
- the `rowTo` function (lines 447-449)

Then remove the imports that become unused. `TrackedKeywordDto` is still used by `pageTrendAggregates`, so **keep** it. `SerpFeatureFlag` was used only by the deleted `#cell-features` slot — remove it from the import on line 7, leaving:

```ts
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
```

`DataRow` (line 25) is still used by `rowDestination` — keep it, and keep the `TableCellValue` import it depends on.

- [ ] **Step 5: Run the test to verify it passes**

Run: `pnpm vitest run --project unit app/pages/project-serp-rankings-list.test.ts`
Expected: PASS, all tests.

- [ ] **Step 6: Typecheck**

Run: `pnpm nuxi typecheck`
Expected: no errors referencing `rankings/index.vue`. If it reports an unused import, delete that import.

- [ ] **Step 7: Commit**

```bash
git add app/pages/project/\[project\]/serp-tracking/rankings/index.vue app/pages/project-serp-rankings-list.test.ts
git commit -m "refactor(serp): drop duplicated keyword table from rankings overview

Rankings rendered the tracked-keyword list twice — as three trend cards
and again as a full table below. The page is the aggregation surface;
the listing is the Keywords page's job."
```

---

### Task 2: Detail service — best/worst position dates

`aggregateRankHistory` returns `bestPosition`/`worstPosition` with no indication of when they occurred, so the detail page shows "Bestposition 3" against no window.

**Files:**
- Modify: `server/services/serp/ranking-shapes.ts:205-229`
- Modify: `server/services/serp/detail.ts:161-162`
- Modify: `shared/types/serp-rankings.ts` (`KeywordRankingDetail`)
- Test: `server/utils/__tests__/serp-keywords-detail.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `aggregateRankHistory(rows)` gains `bestPositionDate: string | null` and `worstPositionDate: string | null` in its return object. `KeywordRankingDetail` gains the same two fields. Task 9 consumes them.

- [ ] **Step 1: Write the failing test**

Append to `server/utils/__tests__/serp-keywords-detail.test.ts`, inside the existing top-level `describe`:

```ts
  describe("aggregateRankHistory best/worst dates", () => {
    it("reports the date each extreme occurred", () => {
      const result = aggregateRankHistory([
        { date: "2026-07-01", rank: 12 },
        { date: "2026-07-02", rank: 3 },
        { date: "2026-07-03", rank: 41 },
        { date: "2026-07-04", rank: 9 },
      ]);

      expect(result.bestPosition).toBe(3);
      expect(result.bestPositionDate).toBe("2026-07-02");
      expect(result.worstPosition).toBe(41);
      expect(result.worstPositionDate).toBe("2026-07-03");
    });

    it("returns the earliest date when an extreme repeats", () => {
      const result = aggregateRankHistory([
        { date: "2026-07-02", rank: 5 },
        { date: "2026-07-01", rank: 5 },
        { date: "2026-07-03", rank: 20 },
      ]);

      expect(result.bestPositionDate).toBe("2026-07-01");
    });

    it("returns null dates when nothing ranked", () => {
      const result = aggregateRankHistory([
        { date: "2026-07-01", rank: null },
      ]);

      expect(result.bestPositionDate).toBeNull();
      expect(result.worstPositionDate).toBeNull();
    });
  });
```

If `aggregateRankHistory` is not already imported in that file, add it to the existing import from `#server/services/serp/ranking-shapes`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run --project unit server/utils/__tests__/serp-keywords-detail.test.ts`
Expected: FAIL — `bestPositionDate` is `undefined`, not `"2026-07-02"`.

- [ ] **Step 3: Implement**

In `server/services/serp/ranking-shapes.ts`, replace the body of `aggregateRankHistory` after the `ranked.length === 0` guard. Add the two null fields to the early-return object:

```ts
  if (ranked.length === 0) {
    return {
      bestPosition: null,
      bestPositionDate: null,
      worstPosition: null,
      worstPositionDate: null,
      avgPosition: null,
      current: null,
      change: null,
    };
  }
```

Then replace the final `return`:

```ts
  const sorted = [...ranked].sort((a, b) => a.date.localeCompare(b.date));
  const current = sorted[sorted.length - 1]!.rank;
  const previous = sorted.length > 1 ? sorted[sorted.length - 2]!.rank : null;

  // Scan the date-sorted list so a repeated extreme reports the first day it
  // was reached, not an arbitrary one.
  let best = sorted[0]!;
  let worst = sorted[0]!;
  for (const row of sorted) {
    if (row.rank < best.rank) best = row;
    if (row.rank > worst.rank) worst = row;
  }

  return {
    bestPosition: best.rank,
    bestPositionDate: best.date,
    worstPosition: worst.rank,
    worstPositionDate: worst.date,
    avgPosition: avgPosition(ranked.map((r) => r.rank)).value,
    current,
    change: previous !== null ? previous - current : null,
  };
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm vitest run --project unit server/utils/__tests__/serp-keywords-detail.test.ts`
Expected: PASS.

- [ ] **Step 5: Thread the fields through the DTO**

In `shared/types/serp-rankings.ts`, in `KeywordRankingDetail`, immediately after `bestPosition` and `worstPosition`:

```ts
  bestPosition: number | null;
  /** ISO date (YYYY-MM-DD) the best position was first reached within the selected range. */
  bestPositionDate: string | null;
  worstPosition: number | null;
  /** ISO date (YYYY-MM-DD) the worst position was first reached within the selected range. */
  worstPositionDate: string | null;
```

In `server/services/serp/detail.ts`, in the returned object (around line 161):

```ts
    bestPosition: agg.bestPosition,
    bestPositionDate: agg.bestPositionDate,
    worstPosition: agg.worstPosition,
    worstPositionDate: agg.worstPositionDate,
```

- [ ] **Step 6: Run the full serp unit suite**

Run: `pnpm vitest run --project unit server/services/serp server/utils/__tests__/serp-keywords-detail.test.ts`
Expected: PASS. If a snapshot/characterization test asserts the exact shape of `aggregateRankHistory`'s return, update it to include the two new keys.

- [ ] **Step 7: Commit**

```bash
git add server/services/serp/ranking-shapes.ts server/services/serp/detail.ts shared/types/serp-rankings.ts server/utils/__tests__/serp-keywords-detail.test.ts
git commit -m "feat(serp): report the date each best/worst position occurred

'Bestposition 3' means nothing without a window. Scans date-sorted so a
repeated extreme reports the first day it was reached."
```

---

### Task 3: Detail service — group on the keyword detail DTO

`KeywordRankingDetail` carries `targetPageUrl`, `active`, `fetchFrequency`, `device`, `locationCode` and `languageCode` — but no group. The detail page's tracking panel (Task 8) needs it.

> **Spec addendum:** the spec lists three backend changes; this is a fourth, found while writing the plan. `TrackedKeywordDto` (the listing DTO) already has `groupId`/`groupName`/`groupIsManual`; `KeywordRankingDetail` does not.

**Files:**
- Modify: `shared/types/serp-rankings.ts` (`KeywordRankingDetail`)
- Modify: `server/services/serp/detail.ts`
- Test: `server/services/serp/__tests__/` — add to the existing detail test file, or create `detail-group.test.ts` if none covers `getTrackedKeywordDetail`.

**Interfaces:**
- Consumes: nothing.
- Produces: `KeywordRankingDetail.groupId: string | null`, `.groupName: string | null`, `.groupIsManual: boolean`. Task 8 consumes them.

- [ ] **Step 1: Write the failing test**

`getTrackedKeywordDetail(projectId, domain, cuid, filters)` hits the database, so this belongs with the existing service tests. Find the file covering it (`grep -rln "getTrackedKeywordDetail" server/services/serp/__tests__ server/utils/__tests__`) and add:

```ts
  it("resolves the keyword's group the same way the listing does", async () => {
    // Arrange a tracked keyword pinned to a group via the existing factories
    // used elsewhere in this file, then:
    const detail = await getTrackedKeywordDetail(projectId, domain, keywordCuid, filters);

    expect(detail?.groupId).toBe(groupCuid);
    expect(detail?.groupName).toBe("Schuhe");
    expect(detail?.groupIsManual).toBe(true);
  });
```

Use the same factory helpers the surrounding tests in that file already use to create a project, tracked keyword and group — do not invent new ones.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run --project unit <that test file>`
Expected: FAIL — `detail.groupId` is `undefined`.

- [ ] **Step 3: Implement**

In `server/services/serp/detail.ts`, import the resolver — it is deliberately in its own module to avoid a cycle with `./list.ts` (see `group-resolve.ts`'s docstring):

```ts
import {
  loadTrackedKeywordGroupsWithRules,
  resolveTrackedKeywordGroup,
} from "./group-resolve";
```

Inside `getTrackedKeywordDetail`, after `tracked` is loaded, resolve the group:

```ts
  const groups = await loadTrackedKeywordGroupsWithRules(projectId);
  const resolvedGroup = resolveTrackedKeywordGroup(
    tracked.normalizedKeyword,
    tracked.groupId,
    groups,
  );
```

Add to the returned object:

```ts
    groupId: resolvedGroup?.cuid ?? null,
    groupName: resolvedGroup?.name ?? null,
    groupIsManual: tracked.groupId !== null,
```

If the local variable holding the tracked row is not named `tracked`, or exposes the normalized keyword under a different property, match what the surrounding code already reads — `listTrackedKeywordDtos` in `./list.ts` does exactly this resolution and is the reference implementation.

- [ ] **Step 4: Add the fields to the DTO**

In `shared/types/serp-rankings.ts`, in `KeywordRankingDetail`, after `active`:

```ts
  /** resolved group cuid (manual pin OR rule match), null if ungrouped. */
  groupId: string | null;
  /** resolved group name, mirrors groupId; null if ungrouped. */
  groupName: string | null;
  /** true if groupId comes from a manual pin rather than a rule match. */
  groupIsManual: boolean;
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `pnpm vitest run --project unit <that test file>`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add shared/types/serp-rankings.ts server/services/serp/detail.ts server/services/serp/__tests__
git commit -m "feat(serp): resolve group on the keyword detail DTO

The listing DTO has had groupId/groupName/groupIsManual all along; the
detail DTO never did. The detail page becomes the single-keyword config
home and needs it."
```

---

### Task 4: Group list service — rules on the group DTO

`listTrackedKeywordGroupDtos` already loads groups **with their rules** via `loadTrackedKeywordGroupsWithRules`, then throws the rules away. Exposing them costs no extra query.

**Files:**
- Modify: `server/services/serp/groups.ts`
- Test: `server/services/serp/__tests__/` — the file covering `listTrackedKeywordGroupDtos` (find with `grep -rln "listTrackedKeywordGroupDtos" server/services/serp/__tests__`)

**Interfaces:**
- Consumes: `TrackedKeywordGroupWithRules.rules: TrackedKeywordGroupRuleRow[]` where `TrackedKeywordGroupRuleRow = { mode: string; term: string; normalizedTerm: string }` (`group-resolve.ts:20-24`).
- Produces: `TrackedKeywordGroupDto.rules: { mode: string; term: string }[]`. Task 11 consumes it.

- [ ] **Step 1: Write the failing test**

```ts
  it("exposes each group's rules so a rule-driven group is distinguishable from a hand-curated one", async () => {
    // Create a group with two rules using this file's existing factories.
    const dtos = await listTrackedKeywordGroupDtos(projectId, "example.com");

    const group = dtos.find((g) => g.name === "Schuhe");
    expect(group?.rules).toEqual([
      { mode: "contains", term: "schuhe" },
      { mode: "contains", term: "sneaker" },
    ]);
  });

  it("returns an empty rules array for a group with no rules", async () => {
    const dtos = await listTrackedKeywordGroupDtos(projectId, "example.com");

    const group = dtos.find((g) => g.name === "Manuell");
    expect(group?.rules).toEqual([]);
  });
```

Match `mode` values to whatever the existing factories/schema actually use — read a neighbouring test in the same file for the real values rather than assuming `"contains"`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run --project unit <that test file>`
Expected: FAIL — `group.rules` is `undefined`.

- [ ] **Step 3: Implement**

In `server/services/serp/groups.ts`, extend the DTO type:

```ts
export type TrackedKeywordGroupDto = {
  id: string;
  name: string;
  keywordCount: number;
  avgPosition: number | null;
  /** subset of keywordCount actually ranking — pairs with avgPosition for a coverage caption. */
  rankedCount: number;
  change: number | null;
  /** the group's matching rules; empty for a hand-curated group. `normalizedTerm` is deliberately not exposed — it's a matching detail, not display copy. */
  rules: { mode: string; term: string }[];
};
```

In the `groups.map(...)` return object, add:

```ts
      rules: group.rules.map((r) => ({ mode: r.mode, term: r.term })),
```

`group.rules` is already on `TrackedKeywordGroupWithRules` — no new query.

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm vitest run --project unit <that test file>`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/services/serp/groups.ts server/services/serp/__tests__
git commit -m "feat(serp): expose group rules on the group list DTO

loadTrackedKeywordGroupsWithRules already fetched them and groups.ts
discarded them. No extra query."
```

---

### Task 5: Bulk update endpoints

The Keywords listing's bulk bar (Task 7) needs to set group, target page and active state across a selection. `bulk-frequency.post.ts` is the established pattern; mirror it rather than fanning out N single PATCHes from the client.

**Files:**
- Create: `server/api/projects/[cuid]/tracked-keywords/bulk-group.post.ts`
- Create: `server/api/projects/[cuid]/tracked-keywords/bulk-target-page.post.ts`
- Create: `server/api/projects/[cuid]/tracked-keywords/bulk-active.post.ts`
- Modify: `server/services/serp/writes.ts`
- Test: `server/api/projects/[cuid]/tracked-keywords/__tests__/bulk-updates.test.ts`

**Interfaces:**
- Consumes: `updateTrackedKeyword(projectId, cuid, patch)` from `writes.ts:18`, returning `{ ok: true } | { ok: false; reason: ... }`.
- Produces: three POST routes, each taking `{ ids: string[], ... }` and returning `{ ok: true, updated: number }`:
  - `bulk-group` — body `{ ids, groupId: string | null }`
  - `bulk-target-page` — body `{ ids, targetPageId: string | null }`
  - `bulk-active` — body `{ ids, active: boolean }`
- Produces: `bulkUpdateTrackedKeywords(projectId, cuids, patch): Promise<{ updated: number }>` in `writes.ts`.

- [ ] **Step 1: Write the failing test**

Create `server/api/projects/[cuid]/tracked-keywords/__tests__/bulk-updates.test.ts`, following the setup style of the neighbouring tests in that `__tests__` directory:

```ts
import { describe, expect, it } from "vitest";

import { bulkUpdateTrackedKeywords } from "#server/services/serp/writes";

describe("bulkUpdateTrackedKeywords", () => {
  it("assigns a group to every listed keyword and reports the count", async () => {
    const result = await bulkUpdateTrackedKeywords(
      projectId,
      [keywordA, keywordB],
      { groupId: groupCuid },
    );

    expect(result.updated).toBe(2);
  });

  it("counts only keywords the project actually owns", async () => {
    const result = await bulkUpdateTrackedKeywords(
      projectId,
      [keywordA, "not-a-real-cuid"],
      { active: false },
    );

    expect(result.updated).toBe(1);
  });

  it("clears the group when groupId is null", async () => {
    await bulkUpdateTrackedKeywords(projectId, [keywordA], { groupId: null });

    const dtos = await listTrackedKeywordDtos(projectId, "example.com");
    expect(dtos.find((d) => d.id === keywordA)?.groupId).toBeNull();
  });
});
```

Use the same project/keyword/group factories the sibling tests in that directory use.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run --project unit "server/api/projects/[cuid]/tracked-keywords/__tests__/bulk-updates.test.ts"`
Expected: FAIL — `bulkUpdateTrackedKeywords` is not exported from `writes.ts`.

- [ ] **Step 3: Implement the service function**

In `server/services/serp/writes.ts`, add below `updateTrackedKeyword`:

```ts
/**
 * Applies one patch across many tracked keywords. Delegates per-keyword to
 * updateTrackedKeyword so ownership checks, group-pin semantics and any
 * re-enqueue side effects stay in exactly one place — bulk is a loop with a
 * count, not a second write path. Keywords the project doesn't own are
 * skipped, not fatal: a stale client selection must not fail the whole batch.
 */
export async function bulkUpdateTrackedKeywords(
  projectId: number,
  cuids: readonly string[],
  patch: {
    active?: boolean;
    targetPageId?: string | null;
    groupId?: string | null;
  },
): Promise<{ updated: number }> {
  let updated = 0;
  for (const cuid of cuids) {
    const result = await updateTrackedKeyword(projectId, cuid, patch);
    if (result.ok) updated += 1;
  }
  return { updated };
}
```

Sequential, not `Promise.all`: these writes touch shared group-resolution state and the batch is at most a few hundred rows.

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm vitest run --project unit "server/api/projects/[cuid]/tracked-keywords/__tests__/bulk-updates.test.ts"`
Expected: PASS.

- [ ] **Step 5: Create the three endpoints**

`server/api/projects/[cuid]/tracked-keywords/bulk-group.post.ts`:

```ts
import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { bulkUpdateTrackedKeywords } from "#server/services/serp/writes";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    const project = await requireOwnedProject(session.user.id, cuid as string);

    const body = await readBody<{ ids?: string[]; groupId?: string | null }>(event);
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((id): id is string => typeof id === "string")
      : [];
    if (ids.length === 0) {
      throw createError({ statusCode: 400, statusMessage: "No ids provided" });
    }
    const groupId = typeof body?.groupId === "string" ? body.groupId : null;

    const result = await bulkUpdateTrackedKeywords(project.id, ids, { groupId });

    return { ok: true, updated: result.updated };
  } catch (error) {
    handleServiceError(error);
  }
});
```

`bulk-target-page.post.ts` — identical, with `targetPageId` in place of `groupId`:

```ts
    const body = await readBody<{ ids?: string[]; targetPageId?: string | null }>(event);
    // ...same ids extraction and guard...
    const targetPageId = typeof body?.targetPageId === "string" ? body.targetPageId : null;

    const result = await bulkUpdateTrackedKeywords(project.id, ids, { targetPageId });
```

`bulk-active.post.ts` — same shape, but `active` is required and must be a boolean:

```ts
    const body = await readBody<{ ids?: string[]; active?: boolean }>(event);
    // ...same ids extraction and guard...
    if (typeof body?.active !== "boolean") {
      throw createError({ statusCode: 400, statusMessage: "Invalid active" });
    }

    const result = await bulkUpdateTrackedKeywords(project.id, ids, { active: body.active });
```

- [ ] **Step 6: Typecheck and commit**

Run: `pnpm nuxi typecheck`
Expected: no errors.

```bash
git add "server/api/projects/[cuid]/tracked-keywords/" server/services/serp/writes.ts
git commit -m "feat(serp): bulk group/target-page/active endpoints

Mirrors the existing bulk-frequency route. bulkUpdateTrackedKeywords
loops updateTrackedKeyword so ownership and group-pin semantics stay in
one place; unowned ids are skipped rather than failing the batch."
```

---

### Task 6: Keywords listing — columns, filters, row navigation

Strip the inline settings cells and make the page a listing. The `@click.stop` those cells needed is also why rows never opened the detail page.

**Files:**
- Modify: `app/pages/project/[project]/serp-tracking/keywords/index.vue`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`
- Test: `app/pages/project-serp-keywords-management.test.ts`

**Interfaces:**
- Consumes: `TrackedKeywordDto` (`shared/types/serp-rankings.ts:59`) — uses `lastMeasuredAt`, `groupId`, `groupName`, `active`, `pending`, `fetchFrequency`.
- Produces: the page's row shape and `selectedIds` ref, extended by Task 7.

- [ ] **Step 1: Rewrite the guard tests**

In `app/pages/project-serp-keywords-management.test.ts`, **delete** these four tests — each asserts an inline-settings cell the redesign removes:

```ts
  it("separates active and inactive keywords into distinct sections", ...)
  it("binds the group dropdown's value to the keyword's resolved group so it reflects state after refresh", ...)
  it("distinguishes rule-matched groups from manual pins in the dropdown", ...)
  it("offers a fetch-frequency selector per keyword", ...)
```

Also **edit** `"fetches available groups and offers a group-assignment column"` — the fetch stays (the group *filter* needs it), the column goes:

```ts
  it("fetches available groups for the group filter", () => {
    expect(source).toContain("/tracked-keyword-groups");
  });
```

Then add:

```ts
  it("is a listing, not a settings form — no in-cell editors", () => {
    // Scoped to cell slots on purpose: the toolbar keeps two filter <select>s,
    // which are not in-cell editing.
    expect(source).not.toContain("cell-targetPage");
    expect(source).not.toContain("cell-group");
    expect(source).not.toContain("cell-frequency");
    expect(source).not.toContain("cell-actions");
    expect(source).not.toContain("setFrequency");
    expect(source).not.toContain("setTargetPage");
    expect(source).not.toContain("inactiveSectionTitle");
  });

  it("makes rows clickable through to the keyword detail route", () => {
    expect(source).toContain(":row-to=");
    expect(source).toContain("/serp-tracking/rankings/");
  });

  it("shows when each keyword was last measured", () => {
    expect(source).toContain("lastMeasuredAt");
    expect(source).toContain("columns.lastMeasured");
  });

  it("filters by tracking status instead of a separate dimmed inactive list", () => {
    expect(source).toContain("statusFilter");
    expect(source).toContain("statusFilterActive");
    expect(source).toContain("statusFilterPaused");
    expect(source).toContain("statusFilterAll");
  });

  it("offers a group filter even though group is not a column", () => {
    expect(source).toContain("groupFilter");
  });
```

Keep `"reuses TrackKeywordDialog"`, `"fetches the tracked-keywords list and pages options"`, `"supports search filtering"`, `"supports sorting by position"`, `"wires deactivate/reactivate via the PATCH endpoint"`, `"uses i18n for all page copy"` and `"surfaces the ranking URL and a cannibalization signal per keyword"` — all still hold.

> `"fetches the tracked-keywords list and pages options"` asserts `/pages/options`. Keep that fetch: Task 7's bulk target-page action needs the page list.
> `"wires deactivate/reactivate via the PATCH endpoint"` asserts `PATCH` and `active`. Task 7's bulk bar satisfies it via `bulk-active`; if it fails after Task 7, change the assertion to `expect(source).toContain("bulk-active")`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm vitest run --project unit app/pages/project-serp-keywords-management.test.ts`
Expected: FAIL — the new tests fail; `<select>`, `setFrequency`, `setTargetPage` and `inactiveSectionTitle` are all still present.

- [ ] **Step 3: Add the i18n keys**

In `i18n/locales/de.ts`, under `serp.keywordsPage` (around line 494), add to the existing `columns` object and the page level:

```ts
      columns: {
        // ...existing keys...
        lastMeasured: "Zuletzt gemessen",
      },
      statusFilterLabel: "Status",
      statusFilterActive: "Aktiv",
      statusFilterPaused: "Pausiert",
      statusFilterAll: "Alle",
      groupFilterLabel: "Gruppe",
      groupFilterAll: "Alle Gruppen",
      groupFilterUngrouped: "Ohne Gruppe",
      neverMeasured: "Noch nie",
```

Mirror in `i18n/locales/en.ts`: `"Last measured"`, `"Status"`, `"Active"`, `"Paused"`, `"All"`, `"Group"`, `"All groups"`, `"Ungrouped"`, `"Never"`.

- [ ] **Step 4: Rewrite the script block**

In `keywords/index.vue`, delete `setTargetPage`, `setGroup`, `setFrequency` and the `SERP_FETCH_FREQUENCIES` import. **Keep** `setActive` (Task 7 reuses it for the single-row case) and `keywordById`.

Replace the `activeKeywords`/`inactiveKeywords` pair with filter state:

```ts
type StatusFilter = "active" | "paused" | "all";

const statusFilter = ref<StatusFilter>("active");
const groupFilter = ref<string>("all");

const statusFilterOptions = computed(() => [
  { value: "active" as const, label: t("serp.keywordsPage.statusFilterActive") },
  { value: "paused" as const, label: t("serp.keywordsPage.statusFilterPaused") },
  { value: "all" as const, label: t("serp.keywordsPage.statusFilterAll") },
]);

const visibleKeywords = computed(() => {
  let rows = filtered.value;
  if (statusFilter.value === "active") rows = rows.filter((k) => k.active);
  if (statusFilter.value === "paused") rows = rows.filter((k) => !k.active);
  if (groupFilter.value === "ungrouped") {
    rows = rows.filter((k) => k.groupId === null);
  } else if (groupFilter.value !== "all") {
    rows = rows.filter((k) => k.groupId === groupFilter.value);
  }
  return sortedByPosition(rows);
});
```

`sortedByPosition` stays as-is — it keeps pending rows last regardless of the table's own sort state.

Add relative-time formatting for the new column:

```ts
const relativeTime = new Intl.RelativeTimeFormat("de", { numeric: "auto" });

function formatLastMeasured(iso: string | null): string {
  if (!iso) return t("serp.keywordsPage.neverMeasured");
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return t("serp.keywordsPage.neverMeasured");
  const days = Math.round((then - Date.now()) / 86_400_000);
  return relativeTime.format(days, "day");
}
```

Replace `rowFor` — no `targetPage`, no `group`, no `actions`; `frequency` and `status` become display strings:

```ts
function rowFor(k: TrackedKeywordDto) {
  return {
    id: k.id,
    keyword: k.keyword,
    position: k.pending ? "—" : (k.position ?? "—"),
    change: k.change,
    volume: k.searchVolume,
    rankingUrl: k.rankingUrl,
    cannibalizationUrls: k.cannibalizationUrls,
    features: k.features,
    device: k.device === "mobile" ? t("serp.device.mobile") : t("serp.device.desktop"),
    frequency: t(`serp.keywordsPage.frequencyLabels.${k.fetchFrequency}`),
    status: k.pending
      ? t("serp.rankings.pendingStatus")
      : k.active
        ? t("serp.rankings.activeStatus")
        : t("serp.keywordsPage.statusFilterPaused"),
    lastMeasured: formatLastMeasured(k.lastMeasuredAt),
  };
}

const keywordRows = computed(() => visibleKeywords.value.map(rowFor));
```

Update the columns to match exactly:

```ts
const keywordColumns = computed(() => [
  { key: "keyword", label: t("serp.keywordsPage.columns.keyword") },
  { key: "position", label: t("serp.keywordsPage.columns.position"), align: "right" as const },
  { key: "change", label: t("serp.keywordsPage.columns.change"), align: "right" as const },
  { key: "volume", label: t("serp.keywordsPage.columns.volume"), align: "right" as const },
  { key: "rankingUrl", label: t("serp.keywordsPage.columns.rankingUrl") },
  { key: "features", label: t("serp.keywordsPage.columns.features") },
  { key: "device", label: t("serp.keywordsPage.columns.device") },
  { key: "frequency", label: t("serp.keywordsPage.columns.frequency") },
  { key: "status", label: t("serp.keywordsPage.columns.status") },
  { key: "lastMeasured", label: t("serp.keywordsPage.columns.lastMeasured") },
]);
```

Add row navigation:

```ts
function rowTo(row: Record<string, unknown>) {
  return localePath(`/project/${projectId}/serp-tracking/rankings/${row.id as string}`);
}
```

- [ ] **Step 5: Rewrite the template**

Add the two filters into the existing `AppPrototypeToolbar`'s `#filters` slot, after the search input:

```vue
          <select
            v-model="statusFilter"
            :aria-label="$t('serp.keywordsPage.statusFilterLabel')"
            class="h-8 rounded-sm border border-border bg-secondary px-2 text-sm"
          >
            <option v-for="option in statusFilterOptions" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>

          <select
            v-model="groupFilter"
            :aria-label="$t('serp.keywordsPage.groupFilterLabel')"
            class="h-8 rounded-sm border border-border bg-secondary px-2 text-sm"
          >
            <option value="all">{{ $t("serp.keywordsPage.groupFilterAll") }}</option>
            <option value="ungrouped">{{ $t("serp.keywordsPage.groupFilterUngrouped") }}</option>
            <option v-for="g in groupsData.groups" :key="g.id" :value="g.id">{{ g.name }}</option>
          </select>
```

These two `<select>`s are toolbar filters, not in-cell editors — Step 1's assertions are scoped to `cell-*` slot names precisely so they survive here.

On `AppPrototypeDataTable`, add `:row-to="rowTo"`. Delete the `#cell-targetPage`, `#cell-group`, `#cell-frequency` and `#cell-actions` slots. Keep `#cell-change`, `#cell-volume`, `#cell-rankingUrl` and `#cell-features`.

Delete the entire inactive-keywords `prototype-card` block at the bottom (lines 279-297) — the status filter replaces it.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm vitest run --project unit app/pages/project-serp-keywords-management.test.ts`
Expected: PASS.

- [ ] **Step 7: Typecheck and commit**

Run: `pnpm nuxi typecheck`

```bash
git add app/pages/project/\[project\]/serp-tracking/keywords/index.vue app/pages/project-serp-keywords-management.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "refactor(serp): make the keywords page a listing, not a settings form

Drops the four in-cell settings columns, adds a last-measured column and
status/group filters. Removing the cells' @click.stop is also what lets
rows finally open the detail page."
```

---

### Task 7: Keywords listing — bulk action bar

**Files:**
- Create: `app/components/app/KeywordBulkActionBar.vue`
- Modify: `app/pages/project/[project]/serp-tracking/keywords/index.vue`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`
- Test: `app/components/app/KeywordBulkActionBar.test.ts`, `app/pages/project-serp-keywords-management.test.ts`

**Interfaces:**
- Consumes: the endpoints from Task 5 (`bulk-group`, `bulk-target-page`, `bulk-active`) and the existing `bulk-frequency`.
- Produces: `<AppKeywordBulkActionBar>` with props `{ count: number; groups: { id: string; name: string }[]; pages: { id: string; url: string }[] }` and emits `assign-group` (`string | null`), `assign-target-page` (`string | null`), `set-frequency` (`SerpFetchFrequency`), `set-active` (`boolean`), `clear`.

- [ ] **Step 1: Write the failing component test**

Create `app/components/app/KeywordBulkActionBar.test.ts`, matching the source-assertion style of `SerpSnapshotList.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "KeywordBulkActionBar.vue");
const source = readFileSync(componentPath, "utf8");

describe("KeywordBulkActionBar", () => {
  it("reports how many rows are selected", () => {
    expect(source).toContain("bulkBar.selectedCount");
  });

  it("offers group, target page, frequency and pause actions", () => {
    expect(source).toContain("assign-group");
    expect(source).toContain("assign-target-page");
    expect(source).toContain("set-frequency");
    expect(source).toContain("set-active");
  });

  it("offers a way out of the selection", () => {
    expect(source).toContain("clear");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
    expect(source).not.toContain("Gruppe zuweisen\"");
  });
});
```

Add to `app/pages/project-serp-keywords-management.test.ts`:

```ts
  it("supports bulk selection and wires the bulk endpoints", () => {
    expect(source).toContain("AppKeywordBulkActionBar");
    expect(source).toContain("selectedIds");
    expect(source).toContain("bulk-group");
    expect(source).toContain("bulk-target-page");
    expect(source).toContain("bulk-active");
    expect(source).toContain("bulk-frequency");
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm vitest run --project unit app/components/app/KeywordBulkActionBar.test.ts app/pages/project-serp-keywords-management.test.ts`
Expected: FAIL — the component file does not exist.

- [ ] **Step 3: Add the i18n keys**

In `i18n/locales/de.ts`, under `serp.keywordsPage`:

```ts
      bulkBar: {
        selectedCount: "{count} ausgewählt",
        assignGroup: "Gruppe zuweisen",
        assignTargetPage: "Zielseite zuweisen",
        setFrequency: "Frequenz setzen",
        pause: "Pausieren",
        reactivate: "Reaktivieren",
        clear: "Auswahl aufheben",
        removeGroup: "Gruppe entfernen",
        removeTargetPage: "Zielseite entfernen",
      },
```

Mirror in `en.ts`: `"{count} selected"`, `"Assign group"`, `"Assign target page"`, `"Set frequency"`, `"Pause"`, `"Reactivate"`, `"Clear selection"`, `"Remove group"`, `"Remove target page"`.

- [ ] **Step 4: Create the component**

`app/components/app/KeywordBulkActionBar.vue`:

```vue
<script setup lang="ts">
import { SERP_FETCH_FREQUENCIES, type SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

defineProps<{
  count: number;
  groups: { id: string; name: string }[];
  pages: { id: string; url: string }[];
}>();

const emit = defineEmits<{
  "assign-group": [groupId: string | null];
  "assign-target-page": [targetPageId: string | null];
  "set-frequency": [frequency: SerpFetchFrequency];
  "set-active": [active: boolean];
  clear: [];
}>();

// Each select is a fire-and-reset command, not bound state: the bar acts on a
// selection, so there is no single "current value" to display afterwards.
function onGroup(event: Event) {
  const target = event.target as HTMLSelectElement;
  if (target.value === "") return;
  emit("assign-group", target.value === "__none__" ? null : target.value);
  target.value = "";
}

function onTargetPage(event: Event) {
  const target = event.target as HTMLSelectElement;
  if (target.value === "") return;
  emit("assign-target-page", target.value === "__none__" ? null : target.value);
  target.value = "";
}

function onFrequency(event: Event) {
  const target = event.target as HTMLSelectElement;
  if (target.value === "") return;
  emit("set-frequency", target.value as SerpFetchFrequency);
  target.value = "";
}
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2"
    role="region"
    :aria-label="$t('serp.keywordsPage.bulkBar.selectedCount', { count })"
  >
    <span class="text-sm font-medium">
      {{ $t("serp.keywordsPage.bulkBar.selectedCount", { count }) }}
    </span>

    <select
      class="h-8 rounded-sm border border-border bg-secondary px-2 text-xs"
      :aria-label="$t('serp.keywordsPage.bulkBar.assignGroup')"
      @change="onGroup"
    >
      <option value="">{{ $t("serp.keywordsPage.bulkBar.assignGroup") }}</option>
      <option value="__none__">{{ $t("serp.keywordsPage.bulkBar.removeGroup") }}</option>
      <option v-for="g in groups" :key="g.id" :value="g.id">{{ g.name }}</option>
    </select>

    <select
      class="h-8 max-w-64 rounded-sm border border-border bg-secondary px-2 text-xs"
      :aria-label="$t('serp.keywordsPage.bulkBar.assignTargetPage')"
      @change="onTargetPage"
    >
      <option value="">{{ $t("serp.keywordsPage.bulkBar.assignTargetPage") }}</option>
      <option value="__none__">{{ $t("serp.keywordsPage.bulkBar.removeTargetPage") }}</option>
      <option v-for="p in pages" :key="p.id" :value="p.id">{{ p.url }}</option>
    </select>

    <select
      class="h-8 rounded-sm border border-border bg-secondary px-2 text-xs"
      :aria-label="$t('serp.keywordsPage.bulkBar.setFrequency')"
      @change="onFrequency"
    >
      <option value="">{{ $t("serp.keywordsPage.bulkBar.setFrequency") }}</option>
      <option v-for="tier in SERP_FETCH_FREQUENCIES" :key="tier" :value="tier">
        {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
      </option>
    </select>

    <Button variant="outline" size="sm" @click="emit('set-active', false)">
      {{ $t("serp.keywordsPage.bulkBar.pause") }}
    </Button>
    <Button variant="outline" size="sm" @click="emit('set-active', true)">
      {{ $t("serp.keywordsPage.bulkBar.reactivate") }}
    </Button>

    <Button variant="ghost" size="sm" class="ml-auto" @click="emit('clear')">
      {{ $t("serp.keywordsPage.bulkBar.clear") }}
    </Button>
  </div>
</template>
```

- [ ] **Step 5: Add selection to the page**

In `keywords/index.vue`, add:

```ts
const selectedIds = ref<string[]>([]);

const allVisibleSelected = computed(
  () =>
    visibleKeywords.value.length > 0 &&
    selectedIds.value.length === visibleKeywords.value.length,
);

function toggleRow(id: string) {
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter((x) => x !== id)
    : [...selectedIds.value, id];
}

function toggleAllVisible() {
  selectedIds.value = allVisibleSelected.value
    ? []
    : visibleKeywords.value.map((k) => k.id);
}

// Rows can leave the visible set when a filter changes; a selection the user
// can no longer see must not silently receive a bulk write.
watch(visibleKeywords, (rows) => {
  const visible = new Set(rows.map((k) => k.id));
  selectedIds.value = selectedIds.value.filter((id) => visible.has(id));
});

async function bulkPost(path: string, body: Record<string, unknown>) {
  await $fetch(`/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${path}`, {
    method: "POST",
    body: { ids: selectedIds.value, ...body },
  });
  selectedIds.value = [];
  await refresh();
}

const onBulkGroup = (groupId: string | null) => bulkPost("bulk-group", { groupId });
const onBulkTargetPage = (targetPageId: string | null) =>
  bulkPost("bulk-target-page", { targetPageId });
const onBulkFrequency = (fetchFrequency: SerpFetchFrequency) =>
  bulkPost("bulk-frequency", { fetchFrequency });
const onBulkActive = (active: boolean) => bulkPost("bulk-active", { active });
```

Re-add the type-only import removed in Task 6:

```ts
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
```

Add a `select` column as the first entry in `keywordColumns`:

```ts
  { key: "select", label: "" },
```

and `select: ""` to `rowFor`'s returned object.

In the template, above the table card:

```vue
      <AppKeywordBulkActionBar
        v-if="selectedIds.length > 0"
        :count="selectedIds.length"
        :groups="groupsData.groups"
        :pages="pageOptions.pages"
        @assign-group="onBulkGroup"
        @assign-target-page="onBulkTargetPage"
        @set-frequency="onBulkFrequency"
        @set-active="onBulkActive"
        @clear="selectedIds = []"
      />
```

And the checkbox cell on the table — `@click.stop` is required here so ticking a box does not navigate:

```vue
          <template #cell-select="{ row }">
            <input
              type="checkbox"
              :checked="selectedIds.includes(row.id as string)"
              :aria-label="row.keyword as string"
              class="size-4 rounded border-border"
              @click.stop
              @change="toggleRow(row.id as string)"
            />
          </template>
```

Add a select-all control in the toolbar's `#filters` slot:

```vue
          <label class="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              :checked="allVisibleSelected"
              class="size-4 rounded border-border"
              @change="toggleAllVisible"
            />
            {{ $t("serp.keywordsPage.statusFilterAll") }}
          </label>
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm vitest run --project unit app/components/app/KeywordBulkActionBar.test.ts app/pages/project-serp-keywords-management.test.ts`
Expected: PASS.

- [ ] **Step 7: Typecheck and commit**

Run: `pnpm nuxi typecheck`

```bash
git add app/components/app/KeywordBulkActionBar.vue app/components/app/KeywordBulkActionBar.test.ts app/pages/project/\[project\]/serp-tracking/keywords/index.vue app/pages/project-serp-keywords-management.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): bulk actions on the keywords listing

Replaces per-row dropdowns with row selection plus a bulk bar. Selection
is pruned when a filter hides rows, so an invisible selection can't
receive a write."
```

---

### Task 8: Keyword detail — tracking panel

The controls that left the listing land here. Detail becomes the single-keyword configuration home.

**Files:**
- Create: `app/components/app/KeywordTrackingPanel.vue`
- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`
- Test: `app/components/app/KeywordTrackingPanel.test.ts`

**Interfaces:**
- Consumes: `KeywordRankingDetail.groupId`/`.groupName` (Task 3), `.targetPageUrl`, `.fetchFrequency`, `.active`, `.device`, `.locationCode`, `.languageCode`.
- Produces: `<AppKeywordTrackingPanel>` with props `{ detail: KeywordRankingDetail; groups: { id: string; name: string }[]; pages: { id: string; url: string }[] }`, emitting `patch` with `{ groupId?: string | null; targetPageId?: string | null; fetchFrequency?: SerpFetchFrequency; active?: boolean }`.

- [ ] **Step 1: Write the failing test**

`app/components/app/KeywordTrackingPanel.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "KeywordTrackingPanel.vue"), "utf8");

describe("KeywordTrackingPanel", () => {
  it("edits target page, group, frequency and active state", () => {
    expect(source).toContain("targetPageId");
    expect(source).toContain("groupId");
    expect(source).toContain("fetchFrequency");
    expect(source).toContain("active");
  });

  it("shows device and location as read-only context", () => {
    expect(source).toContain("detail.device");
    expect(source).toContain("detail.locationCode");
    expect(source).toContain("detail.languageCode");
  });

  it("emits a single patch event rather than fetching directly", () => {
    expect(source).toContain('emit("patch"');
    expect(source).not.toContain("$fetch");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/KeywordTrackingPanel.test.ts`
Expected: FAIL — file does not exist.

- [ ] **Step 3: Add the i18n keys**

Under `serp.detail` in `de.ts`:

```ts
      tracking: {
        title: "Tracking",
        targetPage: "Zielseite",
        targetPageNone: "Keine Zielseite",
        group: "Gruppe",
        groupNone: "Ohne Gruppe",
        frequency: "Abfrage-Frequenz",
        device: "Gerät",
        location: "Standort",
        active: "Aktiv",
        paused: "Pausiert",
        pause: "Pausieren",
        reactivate: "Reaktivieren",
      },
```

`en.ts`: `"Tracking"`, `"Target page"`, `"No target page"`, `"Group"`, `"Ungrouped"`, `"Fetch frequency"`, `"Device"`, `"Location"`, `"Active"`, `"Paused"`, `"Pause"`, `"Reactivate"`.

- [ ] **Step 4: Create the component**

`app/components/app/KeywordTrackingPanel.vue`:

```vue
<script setup lang="ts">
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";
import { SERP_FETCH_FREQUENCIES, type SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

const props = defineProps<{
  detail: KeywordRankingDetail;
  groups: { id: string; name: string }[];
  pages: { id: string; url: string }[];
}>();

const emit = defineEmits<{
  patch: [
    patch: {
      groupId?: string | null;
      targetPageId?: string | null;
      fetchFrequency?: SerpFetchFrequency;
      active?: boolean;
    },
  ];
}>();

// The DTO carries targetPageUrl, not targetPageId — map back through the
// options list, the same way the old in-cell select on the keywords page did.
const currentTargetPageId = computed(
  () => props.pages.find((p) => p.url === props.detail.targetPageUrl)?.id ?? "",
);

function onTargetPage(event: Event) {
  emit("patch", { targetPageId: (event.target as HTMLSelectElement).value || null });
}

function onGroup(event: Event) {
  emit("patch", { groupId: (event.target as HTMLSelectElement).value || null });
}

function onFrequency(event: Event) {
  emit("patch", {
    fetchFrequency: (event.target as HTMLSelectElement).value as SerpFetchFrequency,
  });
}
</script>

<template>
  <div class="prototype-card space-y-3 p-4">
    <h2 class="text-sm font-semibold">{{ $t("serp.detail.tracking.title") }}</h2>

    <div class="space-y-1">
      <label class="text-xs text-muted-foreground" for="tracking-target-page">
        {{ $t("serp.detail.tracking.targetPage") }}
      </label>
      <select
        id="tracking-target-page"
        class="h-8 w-full rounded-sm border border-border bg-secondary px-2 text-xs"
        :value="currentTargetPageId"
        @change="onTargetPage"
      >
        <option value="">{{ $t("serp.detail.tracking.targetPageNone") }}</option>
        <option v-for="p in pages" :key="p.id" :value="p.id">{{ p.url }}</option>
      </select>
    </div>

    <div class="space-y-1">
      <label class="text-xs text-muted-foreground" for="tracking-group">
        {{ $t("serp.detail.tracking.group") }}
      </label>
      <select
        id="tracking-group"
        class="h-8 w-full rounded-sm border border-border bg-secondary px-2 text-xs"
        :value="detail.groupId ?? ''"
        @change="onGroup"
      >
        <option value="">{{ $t("serp.detail.tracking.groupNone") }}</option>
        <option v-for="g in groups" :key="g.id" :value="g.id">{{ g.name }}</option>
      </select>
    </div>

    <div class="space-y-1">
      <label class="text-xs text-muted-foreground" for="tracking-frequency">
        {{ $t("serp.detail.tracking.frequency") }}
      </label>
      <select
        id="tracking-frequency"
        class="h-8 w-full rounded-sm border border-border bg-secondary px-2 text-xs"
        :value="detail.fetchFrequency"
        @change="onFrequency"
      >
        <option v-for="tier in SERP_FETCH_FREQUENCIES" :key="tier" :value="tier">
          {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
        </option>
      </select>
    </div>

    <dl class="space-y-1 border-t border-border pt-3 text-xs">
      <div class="flex justify-between">
        <dt class="text-muted-foreground">{{ $t("serp.detail.tracking.device") }}</dt>
        <dd>{{ detail.device === "mobile" ? $t("serp.device.mobile") : $t("serp.device.desktop") }}</dd>
      </div>
      <div class="flex justify-between">
        <dt class="text-muted-foreground">{{ $t("serp.detail.tracking.location") }}</dt>
        <dd class="font-mono tabular-nums">{{ detail.locationCode }} · {{ detail.languageCode }}</dd>
      </div>
    </dl>

    <Button
      variant="outline"
      size="sm"
      class="w-full"
      @click="emit('patch', { active: !detail.active })"
    >
      {{ detail.active ? $t("serp.detail.tracking.pause") : $t("serp.detail.tracking.reactivate") }}
    </Button>
  </div>
</template>
```

- [ ] **Step 5: Wire it into the detail page**

In `rankings/[keyword].vue`, add the options fetches and the patch handler:

```ts
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data: pageOptions } = await useAsyncData(
  `project-pages-options:${projectId}`,
  () =>
    $fetch<{ pages: { id: string; url: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/options`,
      fetchOptions,
    ),
  { default: () => ({ pages: [] }) },
);

const { data: groupsData } = await useAsyncData(
  `tracked-keyword-groups-options:${projectId}`,
  () =>
    $fetch<{ groups: { id: string; name: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }) },
);

async function onTrackingPatch(patch: Record<string, unknown>) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keywordId)}`,
    { method: "PATCH", body: patch },
  );
  await refreshDetail();
}
```

`useKeywordRankingDetail` must expose its refresh. Check `app/composables/useKeywordRankings.ts:109-160` — it defines `refreshDetail` internally. If it is not in the returned object, add it there and to the destructure:

```ts
const { detail, history, snapshot, refreshDetail } = useKeywordRankingDetail(
```

In the template, place the panel as the first cell of the existing `md:grid-cols-3` row, and change the snapshot card from `md:col-span-2` to standalone (Task 10 moves the snapshot out entirely, so this is transitional — put the panel and the GSC comparison card side by side):

```vue
      <div class="grid gap-4 md:grid-cols-3">
        <AppKeywordTrackingPanel
          v-if="detail"
          :detail="detail"
          :groups="groupsData.groups"
          :pages="pageOptions.pages"
          @patch="onTrackingPatch"
        />

        <!-- existing GSC comparison card, unchanged -->
      </div>
```

- [ ] **Step 6: Run the test to verify it passes**

Run: `pnpm vitest run --project unit app/components/app/KeywordTrackingPanel.test.ts`
Expected: PASS.

- [ ] **Step 7: Typecheck and commit**

Run: `pnpm nuxi typecheck`

```bash
git add app/components/app/KeywordTrackingPanel.vue app/components/app/KeywordTrackingPanel.test.ts app/pages/project/\[project\]/serp-tracking/rankings/\[keyword\].vue app/composables/useKeywordRankings.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): tracking panel on the keyword detail page

The per-keyword controls removed from the listing land here — detail is
now the single-keyword config home."
```

---

### Task 9: Keyword detail — dated extremes, clicks series, collapsed features

**Files:**
- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`
- Test: `app/pages/project-serp-keyword-detail.test.ts` (create if absent; check with `ls app/pages/ | grep serp-keyword-detail`)

**ADDED MID-EXECUTION (user directive, 2026-08-04): strip the Realitäts-Check prose.**

The GSC comparison card explains its own methodology twice, verbatim:
`gscComparisonSubtitle` says "GSC mittelt über Geräte, Standorte und Zeit — SERP-Tracking
misst den exakten Tagesrang", and `gscComparisonDeltaBetter`/`Worse` repeat
"GSC mittelt über 28 Tage, Geräte und Standorte, SERP-Tracking misst den exakten Tagesrang"
underneath it. Three lines of explanation for two numbers.

User verdict: the methodology explanation helps nobody. Remove it — **no tooltip, no
collapsed variant, no replacement copy.** Keep the data, delete the prose.

Concretely:
- Delete the `gscComparisonMessage` computed and the `<p>` that renders it.
- Delete the subtitle `<p>` and its key.
- Delete these i18n keys from BOTH locales: `gscComparisonSubtitle`,
  `gscComparisonDeltaBetter`, `gscComparisonDeltaWorse`, `gscComparisonDeltaSame`.
- Keep `gscAvgPosition` and `exactRankLabel` as row labels; keep
  `gscComparisonNoMatch` only if a no-GSC-match state still needs a dash.
- The card keeps its two numbers and gains the delta **as a number**, not a sentence.
- Do not add explanatory copy anywhere else on the page to compensate.

This is a copy deletion, not a redesign — the card's position and structure stay.

**Interfaces:**
- Consumes: `KeywordRankingDetail.bestPositionDate`/`.worstPositionDate` (Task 2); `RankHistoryPoint.gscClicks`.
- Produces: nothing later tasks rely on.

- [ ] **Step 1: Write the failing test**

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue";
const source = readFileSync(pagePath, "utf8");

describe("SERP keyword detail", () => {
  it("dates the best and worst positions instead of showing bare numbers", () => {
    expect(source).toContain("bestPositionDate");
    expect(source).toContain("worstPositionDate");
    expect(source).toContain("extremeCaption");
  });

  it("renders the GSC clicks series it already fetches", () => {
    expect(source).toContain('"clicks"');
    expect(source).toContain("gscClicks");
  });

  it("shows only the SERP features actually present, collapsing the rest", () => {
    expect(source).toContain("presentFeatures");
    expect(source).toContain("absentFeatureCount");
    expect(source).not.toContain("const serpFeatureFlags");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-detail.test.ts`
Expected: FAIL.

- [ ] **Step 3: Add the i18n keys**

Under `serp.detail` in `de.ts`:

```ts
      extremeOnDate: "am {date}",
      absentFeatures: "+{count} nicht vorhanden",
      showAbsentFeatures: "Alle Features anzeigen",
```

`en.ts`: `"on {date}"`, `"+{count} not present"`, `"Show all features"`.

- [ ] **Step 4: Date the extremes**

In `[keyword].vue`, add a formatter and extend `kpiCards`:

```ts
const extremeDateFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
});

function extremeCaption(isoDate: string | null): string | undefined {
  if (!isoDate) return undefined;
  const parsed = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return t("serp.detail.extremeOnDate", { date: extremeDateFormatter.format(parsed) });
}
```

In `kpiCards`, give the best and worst entries a `caption`:

```ts
    {
      key: "best",
      label: t("serp.detail.bestPosition"),
      value: d.bestPosition ?? "—",
      change: undefined,
      tone: undefined,
      caption: extremeCaption(d.bestPositionDate),
    },
    {
      key: "worst",
      label: t("serp.detail.worstPosition"),
      value: d.worstPosition ?? "—",
      change: undefined,
      tone: undefined,
      caption: extremeCaption(d.worstPositionDate),
    },
```

Add `caption: undefined` to the `current` and `avg` entries so the array stays one shape, and pass it through in the template:

```vue
        <AppMetricCard
          v-for="card in kpiCards"
          :key="card.key"
          :label="card.label"
          :value="String(card.value)"
          :change="card.change"
          :tone="card.tone"
          :caption="card.caption"
        />
```

`AppMetricCard` already accepts `caption` — the rankings page passes it.

- [ ] **Step 5: Render the clicks series**

`chartTrend` already maps `clicks: point.gscClicks ?? 0`. Change it to preserve nulls so the chart does not draw a false zero — `RankHistoryPoint.gscClicks` is documented as "never 0, so charts must not interpolate":

```ts
const chartTrend = computed<PerformanceTrendPoint[]>(() =>
  (history.value?.history ?? []).map((point) => ({
    date: point.date,
    clicks: point.gscClicks ?? undefined,
    exactRank: point.exactRank ?? undefined,
  })),
);
```

Then select both metrics:

```vue
          :selected-metrics="['exactRank', 'clicks']"
```

If `PerformanceTrendPoint.clicks` is typed as a required `number`, widen it to `number | undefined` in `app/utils/project-performance-chart.ts` and confirm `AppPrototypeTrendChart` skips undefined points rather than plotting them as zero. If it does not, leave `clicks` out of `selected-metrics` and instead **delete** the `clicks` mapping entirely — a wrong series is worse than no series. Record whichever you did in the commit message.

- [ ] **Step 6: Collapse absent features**

Delete the `serpFeatureFlags` constant (lines 120-132) and replace the feature computeds:

```ts
const SERP_FEATURE_FLAGS: SerpFeatureFlag[] = [
  "featured_snippet",
  "people_also_ask",
  "local_pack",
  "map",
  "knowledge_graph",
  "images",
  "video",
  "shopping",
  "top_stories",
  "ai_overview",
  "sitelinks",
];

const showAbsentFeatures = ref(false);

const presentFeatures = computed(() =>
  SERP_FEATURE_FLAGS.filter((flag) => detailFeatures.value.includes(flag)),
);

const absentFeatures = computed(() =>
  SERP_FEATURE_FLAGS.filter((flag) => !detailFeatures.value.includes(flag)),
);

const absentFeatureCount = computed(() => absentFeatures.value.length);
```

Keep `featureState` — it still resolves owned/present for the badges.

Template:

```vue
        <div class="flex flex-wrap gap-1">
          <AppSerpFeatureBadge
            v-for="flag in presentFeatures"
            :key="flag"
            :feature="flag"
            :ownership="featureState(flag)"
          />
          <button
            v-if="absentFeatureCount > 0 && !showAbsentFeatures"
            type="button"
            class="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            @click="showAbsentFeatures = true"
          >
            {{ $t("serp.detail.absentFeatures", { count: absentFeatureCount }) }}
          </button>
          <AppSerpFeatureBadge
            v-for="flag in (showAbsentFeatures ? absentFeatures : [])"
            :key="`absent-${flag}`"
            :feature="flag"
            ownership="absent"
          />
        </div>
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-detail.test.ts`
Expected: PASS.

- [ ] **Step 8: Typecheck and commit**

Run: `pnpm nuxi typecheck`

```bash
git add app/pages/project/\[project\]/serp-tracking/rankings/\[keyword\].vue app/pages/project-serp-keyword-detail.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): date the extremes, render clicks, collapse absent features

Best/worst carried no window. The clicks series was mapped into chart
data and never selected. Eleven feature badges rendered with eight
greyed out."
```

---

### Task 10: SERP snapshot — datestamp, interleaved features, windowing, own-domain fix

**Files:**
- Modify: `app/components/app/SerpSnapshotList.vue`
- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`
- Test: `app/components/app/SerpSnapshotList.test.ts`

**Interfaces:**
- Consumes: `SerpSnapshot` (`shared/types/serp-rankings.ts`) — `measuredAt`, `previousMeasuredAt`, `featureItems`, `items[].rankAbsolute`, `ownRank`, `ownDomain`.
- Produces: nothing later tasks rely on.

- [ ] **Step 1: Rewrite the guard test**

`app/components/app/SerpSnapshotList.test.ts` currently asserts the buggy exact-match comparison as source text:

```ts
    expect(source).toContain("item.domain === snapshot.ownDomain");
```

Replace the whole file:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "SerpSnapshotList.vue"), "utf8");

describe("SerpSnapshotList", () => {
  it("matches own results the same way the features card does — www and subdomains included", () => {
    expect(source).toContain("isOwnDomain");
    expect(source).toContain('replace(/^www\\./');
    expect(source).toContain("endsWith(");
    expect(source).not.toContain("item.domain === snapshot.ownDomain");
  });

  it("names the measurement date and the window each delta is against", () => {
    expect(source).toContain("measuredAt");
    expect(source).toContain("previousMeasuredAt");
    expect(source).toContain("snapshot.measuredHeading");
  });

  it("places SERP features at their real positions instead of showing a bare organic ladder", () => {
    expect(source).toContain("featureItems");
    expect(source).toContain("rankAbsolute");
    expect(source).toContain("mergedRows");
  });

  it("windows the list and offers a jump to the own result", () => {
    expect(source).toContain("VISIBLE_LIMIT");
    expect(source).toContain("showAll");
    expect(source).toContain("jumpToOwnResult");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run --project unit app/components/app/SerpSnapshotList.test.ts`
Expected: FAIL.

- [ ] **Step 3: Add the i18n keys**

Under `serp.detail.snapshot` in `de.ts`:

```ts
        measuredHeading: "SERP am {date}",
        comparedTo: "Veränderung ggü. {date}",
        noComparison: "Keine frühere Messung zum Vergleich",
        jumpToOwn: "Dein Ergebnis → Pos. {rank}",
        ownNotRanking: "Deine Domain rankt hier nicht in den Top 100",
        showAll: "Alle {count} Ergebnisse anzeigen",
        showLess: "Weniger anzeigen",
        featureBlock: "SERP-Feature",
```

`en.ts`: `"SERP on {date}"`, `"Change vs. {date}"`, `"No earlier measurement to compare against"`, `"Your result → pos. {rank}"`, `"Your domain doesn't rank in the top 100 here"`, `"Show all {count} results"`, `"Show less"`, `"SERP feature"`.

- [ ] **Step 4: Fix the own-domain comparison**

In `SerpSnapshotList.vue`, add — mirroring the normalization `[keyword].vue:151-157` already uses for `ownedFeatures`, so the two views stop disagreeing about the same domain:

```ts
// Matches [keyword].vue's ownedFeatures normalization. The exact-equality
// check this replaces called an own subdomain a competitor on the same page
// that counted it as owned in the features card.
const ownNeedle = computed(() =>
  props.snapshot.ownDomain.replace(/^www\./, "").toLowerCase(),
);

function isOwnDomain(domain: string | null | undefined): boolean {
  if (!domain) return false;
  const normalized = domain.replace(/^www\./, "").toLowerCase();
  return normalized === ownNeedle.value || normalized.endsWith(`.${ownNeedle.value}`);
}
```

Replace both uses of `item.domain === snapshot.ownDomain` (lines 64 and 73) with `isOwnDomain(item.domain)`.

- [ ] **Step 5: Add the datestamp header**

```ts
const snapshotDateFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
});

function formatSnapshotDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : snapshotDateFormatter.format(parsed);
}

const measuredHeading = computed(() => {
  const date = formatSnapshotDate(props.snapshot.measuredAt);
  return date ? t("serp.detail.snapshot.measuredHeading", { date }) : null;
});

const comparisonCaption = computed(() => {
  const date = formatSnapshotDate(props.snapshot.previousMeasuredAt);
  return date
    ? t("serp.detail.snapshot.comparedTo", { date })
    : t("serp.detail.snapshot.noComparison");
});
```

Template, above the domain-aggregate chips:

```vue
    <div class="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-3 py-2">
      <h3 v-if="measuredHeading" class="text-sm font-semibold">{{ measuredHeading }}</h3>
      <p class="text-xs text-muted-foreground">{{ comparisonCaption }}</p>
    </div>
```

- [ ] **Step 6: Interleave the SERP features**

```ts
type MergedRow =
  | { kind: "organic"; sort: number; item: SerpResultItem }
  | { kind: "feature"; sort: number; feature: SerpFeatureItem };

// featureItems carry a rank within their own block, not a page position, so
// organic rows sort by rankAbsolute where DataForSEO gave us one. Feature
// blocks sort just above the organic result they precede; ties break toward
// the feature so an AI overview lands above result 1 rather than below it.
const mergedRows = computed<MergedRow[]>(() => {
  const rows: MergedRow[] = props.snapshot.items.map((item) => ({
    kind: "organic",
    sort: (item.rankAbsolute ?? item.rank) * 2 + 1,
    item,
  }));

  for (const feature of props.snapshot.featureItems) {
    rows.push({
      kind: "feature",
      sort: (feature.rank ?? 0) * 2,
      feature,
    });
  }

  return rows.sort((a, b) => a.sort - b.sort);
});
```

Import the types at the top:

```ts
import type {
  SerpFeatureItem,
  SerpResultItem,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
```

- [ ] **Step 7: Window the list and add the jump**

```ts
const VISIBLE_LIMIT = 10;

const showAll = ref(false);

const visibleRows = computed(() =>
  showAll.value ? mergedRows.value : mergedRows.value.slice(0, VISIBLE_LIMIT),
);

const ownRowIsHidden = computed(
  () => props.snapshot.ownRank !== null && props.snapshot.ownRank > VISIBLE_LIMIT,
);

const ownRowId = "serp-snapshot-own-result";

function jumpToOwnResult() {
  showAll.value = true;
  nextTick(() => {
    document.getElementById(ownRowId)?.scrollIntoView({ block: "center" });
  });
}
```

In the `v-for`, iterate `visibleRows`, key by `kind` plus sort, give the own organic row `:id="isOwnDomain(row.item.domain) ? ownRowId : undefined"`, and render feature rows with a distinct treatment:

```vue
      <li
        v-for="row in visibleRows"
        :key="`${row.kind}-${row.sort}`"
        class="flex gap-3 px-3 py-2 text-sm"
        :class="
          row.kind === 'feature'
            ? 'bg-secondary/40'
            : isOwnDomain(row.item.domain)
              ? 'bg-primary/5'
              : ''
        "
        :id="row.kind === 'organic' && isOwnDomain(row.item.domain) ? ownRowId : undefined"
      >
```

Inside, branch on `row.kind`: feature rows show the `SERP-Feature` label, `row.feature.type`, `row.feature.title` and domain; organic rows keep the existing rank / title / URL / breadcrumb / description markup with `item` replaced by `row.item`.

Below the list:

```vue
    <div class="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
      <button
        v-if="ownRowIsHidden && !showAll"
        type="button"
        class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
        @click="jumpToOwnResult"
      >
        {{ $t("serp.detail.snapshot.jumpToOwn", { rank: snapshot.ownRank }) }}
      </button>
      <span v-else-if="snapshot.ownRank === null" class="text-xs text-muted-foreground">
        {{ $t("serp.detail.snapshot.ownNotRanking") }}
      </span>
      <button
        v-if="mergedRows.length > VISIBLE_LIMIT"
        type="button"
        class="ml-auto text-xs font-medium text-primary transition-colors hover:text-primary/80"
        @click="showAll = !showAll"
      >
        {{ showAll ? $t("serp.detail.snapshot.showLess") : $t("serp.detail.snapshot.showAll", { count: mergedRows.length }) }}
      </button>
    </div>
```

Update `domainAggregates` to count via `isOwnDomain` where it currently keys on the raw domain string only if that changes behaviour — it aggregates all domains, so leave it as-is.

- [ ] **Step 8: Promote the snapshot out of the grid**

In `rankings/[keyword].vue`, move the snapshot card out of the `md:grid-cols-3` row into its own full-width section below it:

```vue
      <div class="prototype-card space-y-2 p-4">
        <AppSerpSnapshotList v-if="snapshot" :snapshot="snapshot" />
        <p v-else class="text-xs text-muted-foreground">
          {{ $t("serp.detail.noSnapshot") }}
        </p>
      </div>
```

The card's own `<h2>{{ $t("serp.detail.snapshotTitle") }}</h2>` is now redundant with the component's datestamp header — delete it. The grid row above keeps the tracking panel and the GSC comparison card.

- [ ] **Step 9: Run the tests to verify they pass**

Run: `pnpm vitest run --project unit app/components/app/SerpSnapshotList.test.ts`
Expected: PASS.

- [ ] **Step 10: Typecheck and commit**

Run: `pnpm nuxi typecheck`

```bash
git add app/components/app/SerpSnapshotList.vue app/components/app/SerpSnapshotList.test.ts app/pages/project/\[project\]/serp-tracking/rankings/\[keyword\].vue i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): make the snapshot look like the SERP it snapshots

Names its own measurement date so the delta badges mean something,
interleaves featureItems at their real positions instead of showing a
bare organic ladder, windows to 10 with a jump to the own result.

Fixes an own-domain check that compared domains exactly while the
features card on the same page normalized www/subdomains — an own
subdomain rendered as a competitor and as owned simultaneously."
```

---

### Task 11: Gruppen — aggregate table

**Files:**
- Modify: `app/pages/project/[project]/serp-tracking/keywords/groups/index.vue`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`
- Test: `app/pages/project-serp-keyword-groups-index.test.ts`

**Interfaces:**
- Consumes: `TrackedKeywordGroupDto` including `rules` (Task 4), `change` and `rankedCount`.
- Produces: nothing later tasks rely on.

- [ ] **Step 1: Rewrite the guard test**

In `app/pages/project-serp-keyword-groups-index.test.ts`, **replace** this test — it asserts the card grid the redesign removes:

```ts
  it("renders a card grid, not a table", () => {
    expect(source).toContain("grid");
    expect(source).not.toContain("<table");
  });
```

with:

```ts
  it("renders a sortable aggregate table, not a card grid", () => {
    expect(source).toContain("AppPrototypeDataTable");
    expect(source).not.toContain("sm:grid-cols-2");
  });

  it("shows the trend and coverage the DTO already carried", () => {
    expect(source).toContain("AppRankDeltaCell");
    expect(source).toContain("rankedCount");
  });

  it("summarises each group's rules so rule-driven groups are distinguishable", () => {
    expect(source).toContain("ruleSummary");
    expect(source).toContain("rules");
  });

  it("offers edit and delete per row", () => {
    expect(source).toContain("onDelete");
    expect(source).toContain("DELETE");
  });
```

Keep the other tests. `"links each card to the group detail route"` still passes — `rowTo` builds `keywords/groups/`; rename its title to `"links each row to the group detail route"` for accuracy. `"shows an avg-position coverage caption per card"` asserts `kpiAvgPositionCoverage` and `rankedCount`; keep `rankedCount` via the new coverage column and drop the `kpiAvgPositionCoverage` assertion, since the table renders coverage as its own column rather than a caption.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-groups-index.test.ts`
Expected: FAIL.

- [ ] **Step 3: Add the i18n keys**

Under `serp.groups` in `de.ts`:

```ts
      columns: {
        name: "Gruppe",
        keywordCount: "Keywords",
        avgPosition: "Ø Position",
        change: "Δ",
        coverage: "Abdeckung",
        rules: "Regeln",
        actions: "",
      },
      ruleSummaryNone: "Manuell",
      ruleSummaryMore: "+{count} Regeln",
      deleteButton: "Löschen",
      deleteConfirm: "Gruppe „{name}\" wirklich löschen?",
      errorDelete: "Gruppe konnte nicht gelöscht werden.",
```

`en.ts`: `"Group"`, `"Keywords"`, `"Avg. position"`, `"Δ"`, `"Coverage"`, `"Rules"`, `""`, `"Manual"`, `"+{count} rules"`, `"Delete"`, `"Really delete group \"{name}\"?"`, `"Could not delete the group."`.

- [ ] **Step 4: Rewrite the page**

Extend the local DTO type to match the service (Task 4):

```ts
type TrackedKeywordGroupDto = {
  id: string;
  name: string;
  keywordCount: number;
  avgPosition: number | null;
  rankedCount: number;
  change: number | null;
  rules: { mode: string; term: string }[];
};
```

Add columns, rows and the delete handler:

```ts
const groupColumns = computed(() => [
  { key: "name", label: t("serp.groups.columns.name") },
  { key: "keywordCount", label: t("serp.groups.columns.keywordCount"), align: "right" as const },
  { key: "avgPosition", label: t("serp.groups.columns.avgPosition"), align: "right" as const },
  { key: "change", label: t("serp.groups.columns.change"), align: "right" as const },
  { key: "coverage", label: t("serp.groups.columns.coverage"), align: "right" as const },
  { key: "rules", label: t("serp.groups.columns.rules") },
  { key: "actions", label: t("serp.groups.columns.actions") },
]);

function ruleSummary(rules: { mode: string; term: string }[]): string {
  if (rules.length === 0) return t("serp.groups.ruleSummaryNone");
  const first = `„${rules[0]!.term}"`;
  return rules.length === 1
    ? first
    : `${first} ${t("serp.groups.ruleSummaryMore", { count: rules.length - 1 })}`;
}

const groupRows = computed(() =>
  data.value.groups.map((g) => ({
    id: g.id,
    name: g.name,
    keywordCount: g.keywordCount,
    avgPosition: g.avgPosition ?? "—",
    change: g.change,
    coverage: `${g.rankedCount}/${g.keywordCount}`,
    rules: ruleSummary(g.rules),
    actions: "",
  })),
);

function rowTo(row: Record<string, unknown>) {
  return localePath(`/project/${projectId}/serp-tracking/keywords/groups/${row.id as string}`);
}

async function onDelete(groupId: string, name: string) {
  if (!confirm(t("serp.groups.deleteConfirm", { name }))) return;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups/${encodeURIComponent(groupId)}`,
      { method: "DELETE" },
    );
    await refresh();
  } catch {
    errorMessage.value = t("serp.groups.errorDelete");
  }
}
```

Replace the card grid in the template — keep the `AppEmptyState` branch exactly as it is:

```vue
      <div v-else class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="groupColumns"
          :rows="groupRows"
          :row-to="rowTo"
          :empty-text="$t('serp.groups.empty')"
        >
          <template #cell-change="{ row }">
            <AppRankDeltaCell :change="(row.change as number | null)" />
          </template>
          <template #cell-actions="{ row }">
            <Button
              variant="outline"
              size="sm"
              @click.stop="onDelete(row.id as string, row.name as string)"
            >
              {{ $t("serp.groups.deleteButton") }}
            </Button>
          </template>
        </AppPrototypeDataTable>
      </div>
```

Editing a group routes to the group detail page, which already owns the edit form — the row link is the edit affordance, so no separate edit button.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `pnpm vitest run --project unit app/pages/project-serp-keyword-groups-index.test.ts`
Expected: PASS.

- [ ] **Step 6: Typecheck and commit**

Run: `pnpm nuxi typecheck`

```bash
git add app/pages/project/\[project\]/serp-tracking/keywords/groups/index.vue app/pages/project-serp-keyword-groups-index.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): groups become an aggregate table

The cards showed name, count and avg position while the DTO had carried
change and rankedCount all along. Adds the rule summary so a rule-driven
group is distinguishable from a hand-curated one."
```

---

### Task 12: Full-suite verification

**Files:** none modified unless a regression surfaces.

- [ ] **Step 1: Run the full unit suite**

Run: `pnpm test:unit`
Expected: PASS. Any failure is a real regression from Tasks 1-11 — fix it, do not skip the test.

Watch specifically for `app/pages/project-top-tabs.test.ts` and `app/components/app/app-sidebar-sections.test.ts`, both of which touch SERP routes and were already modified on this branch before the redesign started.

- [ ] **Step 2: Run the integration suite**

Run: `pnpm test:integration:batched`
Expected: PASS. The batched runner exists because unbounded chunk scans trigger `53200 Out of memory` — use it rather than `test:integration`.

- [ ] **Step 3: Typecheck**

Run: `pnpm nuxi typecheck`
Expected: no errors.

- [ ] **Step 4: Lint**

Run: `pnpm lint`
Expected: no errors. Fix anything reported in files this plan touched.

- [ ] **Step 5: Manual check against the running app**

With the dev server on port 9999, walk the four routes and confirm:
- Rankings shows KPIs, chart and three aggregate cards, and **no** keyword table at the bottom.
- Keywords shows the ten columns, the status and group filters work, a row click opens detail, and selecting rows reveals the bulk bar.
- Detail shows the tracking panel, dated best/worst, and a features row without a wall of greyed badges.
- The snapshot names its measurement date, shows features inline, and offers the jump when the own result is below 10.
- Gruppen shows a sortable table with Δ, coverage and rule summaries.

- [ ] **Step 6: Commit any fixes**

```bash
git add -A
git commit -m "fix(serp): resolve regressions surfaced by the full suite"
```

---

## Notes for the implementer

**The tests in this repo assert source text, not behaviour.** `expect(source).toContain("...")` breaks whenever a string moves, even when the behaviour is right. When a test fails after a change this plan asked for, read the assertion before assuming the code is wrong — several of them exist specifically to lock in the design being replaced, and each such case is named in the task that removes it.

**Four tests actively assert the old design** and are rewritten by the tasks that supersede them:
- `project-serp-rankings-list.test.ts` — "surfaces the ranking URL and a cannibalization signal per keyword" (Task 1)
- `project-serp-keywords-management.test.ts` — four inline-settings tests (Task 6)
- `project-serp-keyword-groups-index.test.ts` — "renders a card grid, not a table" (Task 11)
- `SerpSnapshotList.test.ts` — asserts the exact-match own-domain bug verbatim (Task 10)
