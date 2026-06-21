# Performance Chart Scale Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist the Performance chart scale selection in the existing user settings store.

**Architecture:** Add a chart-scale user property key and normalization helper to the shared chart utility. The project overview page owns persistence and passes a controlled scale value into the reusable chart component.

**Tech Stack:** Nuxt/Vue, TypeScript, Vitest, existing `/api/user/properties/:key` endpoints.

---

### Task 1: User Property Normalization

**Files:**

- Modify: `shared/utils/project-performance-chart.ts`
- Modify: `server/utils/user-properties.ts`
- Test: `server/utils/__tests__/user-properties.test.ts`

- [ ] **Step 1: Write the failing test**

Add assertions that `PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY` is accepted, defaults to `null` when no setting exists, preserves valid values, and normalizes invalid saved values to `"day"`.

- [ ] **Step 2: Run the targeted test to verify it fails**

Run: `pnpm -C app exec vitest run ../server/utils/__tests__/user-properties.test.ts`
Expected: FAIL because the new export/key does not exist yet.

- [ ] **Step 3: Implement the minimal shared/server normalization**

Add `PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY`, `DEFAULT_PERFORMANCE_CHART_SCALE`, `isPerformanceChartScale`, and `normalizePerformanceChartScale`. Include the new key in `server/utils/user-properties.ts` allow-list, type union, default, and normalization branch.

- [ ] **Step 4: Run the targeted test to verify it passes**

Run: `pnpm -C app exec vitest run ../server/utils/__tests__/user-properties.test.ts`
Expected: PASS.

### Task 2: Vue Wiring

**Files:**

- Modify: `app/components/app/PrototypeTrendChart.vue`
- Modify: `app/pages/project/[project]/index.vue`
- Test: `app/pages/project-performance-actions.test.ts`

- [ ] **Step 1: Write the failing file-contract test**

Assert that the overview page references `PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY`, passes `:model-value` to `AppPrototypeTrendChart`, handles `@update:model-value`, and that the chart emits `update:modelValue`.

- [ ] **Step 2: Run the targeted test to verify it fails**

Run: `pnpm -C app exec vitest run pages/project-performance-actions.test.ts`
Expected: FAIL because chart scale is still local-only.

- [ ] **Step 3: Implement controlled chart scale and persistence**

`PrototypeTrendChart.vue` receives optional `modelValue?: PerformanceChartScale`, emits `update:modelValue`, uses a local scale initialized from `modelValue` or the date-range default, emits changes from the select, and only recomputes the default when uncontrolled.

`index.vue` fetches the scale property, stores `selectedPerformanceChartScale`, persists changes with PUT, and wires `:model-value`/`@update:model-value` into `AppPrototypeTrendChart`.

- [ ] **Step 4: Run the targeted test to verify it passes**

Run: `pnpm -C app exec vitest run pages/project-performance-actions.test.ts`
Expected: PASS.

### Task 3: Final Verification

**Files:**

- Verify only.

- [ ] **Step 1: Run focused tests**

Run:
`pnpm -C app exec vitest run ../server/utils/__tests__/user-properties.test.ts pages/project-performance-actions.test.ts`

Expected: PASS.

- [ ] **Step 2: Inspect diff**

Run: `git diff -- shared/utils/project-performance-chart.ts server/utils/user-properties.ts server/utils/__tests__/user-properties.test.ts app/components/app/PrototypeTrendChart.vue app/pages/project/[project]/index.vue app/pages/project-performance-actions.test.ts`

Expected: Diff only includes scale-setting persistence and tests.
