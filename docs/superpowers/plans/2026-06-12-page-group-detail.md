# Page Group Detail Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the page group detail route into a dedicated analytics detail page that mirrors keyword group detail with page-specific metrics.

**Architecture:** Extend page-group shared types and server aggregation to return trend, deltas, coverage, pages, best page, and last date. Then update the Vue route to reuse the keyword-group detail layout patterns with `AppMetricCard`, `AppPrototypeTrendChart`, `AppPageGroupForm`, and `AppPrototypeDataTable`.

**Tech Stack:** Nuxt/Vue 3, TypeScript, Vitest, Drizzle SQL utilities already present in the project.

---

### Task 1: Extend Page Group Data Shape

**Files:**

- Modify: `shared/types/page-groups.ts`
- Modify: `server/utils/page-groups.ts`
- Test: `server/utils/__tests__/page-groups.test.ts`

- [ ] **Step 1: Add failing test for full detail output**

Add a test in `server/utils/__tests__/page-groups.test.ts` that calls `buildPageGroupDetail` with current and comparison rows and expects:

```ts
expect(detail.trend).toEqual([
  {
    date: "2026-04-01",
    clicks: 2,
    impressions: 74,
    position: 6.7,
  },
]);
expect(detail.deltas).toMatchObject({
  clicks: 100,
  impressions: 100,
  ctr: 0,
  position: -1.1,
});
expect(detail.coverage).toMatchObject({
  pageCount: 2,
  bestPosition: 6.7,
  top3Count: 0,
  top10Count: 2,
});
expect(detail.bestPage?.id).toBe("page-1");
expect(detail.lastDate).toBe("2026-04-01");
```

- [ ] **Step 2: Run failing test**

Run: `pnpm vitest run server/utils/__tests__/page-groups.test.ts`

Expected: FAIL because `trend`, `deltas`, `coverage`, and `lastDate` are missing from page group detail.

- [ ] **Step 3: Extend shared types**

Add `PageGroupTrendPoint`, `PageGroupDeltas`, and `PageGroupCoverage` to `shared/types/page-groups.ts`, then extend `PageGroupDetailResponse`.

- [ ] **Step 4: Implement detail aggregation**

Update `buildPageGroupDetail` in `server/utils/page-groups.ts` to accept optional comparison rows and return:

- `trend` from matched page rows.
- `deltas` from current vs comparison totals.
- `coverage` from matched pages.
- `bestPage` from best numeric position.
- `lastDate` from trend.

- [ ] **Step 5: Run test**

Run: `pnpm vitest run server/utils/__tests__/page-groups.test.ts`

Expected: PASS.

### Task 2: Wire Page Group API

**Files:**

- Modify: `server/api/projects/[cuid]/page-groups/[groupId].get.ts`
- Modify: `server/api/projects/[cuid]/page-groups/index.post.ts`
- Modify: `server/api/projects/[cuid]/page-groups/[groupId].put.ts`

- [ ] **Step 1: Fetch comparison page rows in detail endpoint**

In `server/api/projects/[cuid]/page-groups/[groupId].get.ts`, use `getProjectPerformanceComparisonDateRange(filters)` and call `fetchCanonicalPageGroupMetricRows` for both current and comparison filters.

- [ ] **Step 2: Pass comparison rows into `buildPageGroupDetail`**

Call:

```ts
const comparisonPages = await fetchCanonicalPageGroupMetricRows({
  projectId: project.id,
  filters: comparisonFilters,
});
const { matched: comparisonMatched } = findMatchingPageGroupPages(
  group,
  comparisonPages,
);
```

Then pass `comparisonMatched` to `buildPageGroupDetail`.

- [ ] **Step 3: Keep mutation responses compatible**

Update create and update endpoints to pass `comparisonMatched: []` when returning immediate mutation responses.

- [ ] **Step 4: Run page-group tests and typecheck**

Run:

```bash
pnpm vitest run server/utils/__tests__/page-groups.test.ts
pnpm typecheck
```

Expected: both pass.

### Task 3: Rebuild Page Group Detail Vue Page

**Files:**

- Modify: `app/pages/project/[project]/pages/groups/[groupId].vue`

- [ ] **Step 1: Add computed metrics like keyword group detail**

Add `groupMetricCards`, `coverageMetricCards`, `selectedMetrics`, `chartTrend`, `trendDateRangeLabel`, `ruleText`, and modal edit/delete state mirroring `app/pages/project/[project]/groups/[groupId].vue`.

- [ ] **Step 2: Replace tabbed compact layout**

Remove `AppPrototypeTabs` from this detail route and use the standalone detail structure:

- Back row.
- KPI grid.
- Chart + side panel.
- Pages table.

- [ ] **Step 3: Use page-specific labels and annotation context**

Use `Seiten in dieser Gruppe`, page URLs in table rows, and annotation context with page URLs.

- [ ] **Step 4: Run focused tests and typecheck**

Run:

```bash
pnpm vitest run server/utils/__tests__/page-groups.test.ts
pnpm typecheck
```

Expected: both pass.

### Task 4: Final Verification

**Files:**

- No edits unless verification reveals issues.

- [ ] **Step 1: Run affected tests**

Run:

```bash
pnpm vitest run server/utils/__tests__/project-pages.test.ts server/utils/__tests__/project-page-detail.test.ts server/utils/__tests__/page-groups.test.ts
```

Expected: all pass.

- [ ] **Step 2: Run typecheck**

Run: `pnpm typecheck`

Expected: no TypeScript errors.
