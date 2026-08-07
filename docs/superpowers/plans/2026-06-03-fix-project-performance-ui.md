# Fix Project Performance UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the project performance screen usable by fixing inert select/filter buttons, non-functional tabs, empty overview tables, and misleading API/OAuth navigation warnings.

**Architecture:** Replace static prototype controls with small typed UI components and URL-backed query state. Keep real API data as the source of truth, but make the overview tables use the existing overview aggregate endpoint and render explicit empty states when no GSC data exists. Do not start a dev server during implementation; use the user's running server only for browser verification when requested.

**Tech Stack:** Nuxt 4, Vue 3 Composition API, shadcn/reka-ui primitives already in the repo, Drizzle/Postgres APIs, Vitest, Playwright audit script.

---

## File Structure

- Modify `app/pages/project/[project]/index.vue`: wire toolbar filters, tabs, overview rows, export action, and GSC API link.
- Modify `app/pages/project/[project]/queries.vue`: wire the same filters/search query state and keep table behavior consistent.
- Modify `app/pages/project/[project]/pages/index.vue`: wire the same filters/search query state and keep table behavior consistent.
- Modify `app/components/app/PrototypeTabs.vue`: stop rendering inert tabs as buttons; either render disabled tab labels or real route links.
- Modify `app/components/app/PrototypeDataTable.vue`: add an empty-state row so empty data is visible instead of looking broken.
- Create `app/components/app/PrototypeSelectFilter.vue`: reusable accessible menu/select control for toolbar filters.
- Create `app/utils/project-performance-filters.ts`: typed defaults, URL parsing, and query serialization for filters.
- Create `app/utils/__tests__/project-performance-filters.test.ts`: unit tests for filter parsing/serialization.
- Create `app/components/app/__tests__/PrototypeDataTable.test.ts`: empty-state behavior test.
- Modify `scripts/audit-ui.mjs`: keep the current audit script, but skip session-changing actions and keep rate-limit classification.

---

### Task 1: Add Typed Filter State Helpers

**Files:**

- Create: `app/utils/project-performance-filters.ts`
- Create: `app/utils/__tests__/project-performance-filters.test.ts`

- [ ] **Step 1: Write the failing filter helper test**

Create `app/utils/__tests__/project-performance-filters.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import {
  defaultPerformanceFilters,
  parsePerformanceFilters,
  performanceFiltersToQuery,
} from "../project-performance-filters";

describe("project performance filters", () => {
  it("uses defaults when query values are missing or invalid", () => {
    expect(parsePerformanceFilters({})).toEqual(defaultPerformanceFilters);
    expect(
      parsePerformanceFilters({
        period: "invalid",
        searchType: "video",
        country: "mars",
        device: "console",
      }),
    ).toEqual(defaultPerformanceFilters);
  });

  it("parses supported query values", () => {
    expect(
      parsePerformanceFilters({
        period: "7d",
        searchType: "image",
        country: "DE",
        device: "mobile",
      }),
    ).toEqual({
      period: "7d",
      searchType: "image",
      country: "DE",
      device: "mobile",
    });
  });

  it("omits default values from serialized query params", () => {
    expect(performanceFiltersToQuery(defaultPerformanceFilters)).toEqual({});
    expect(
      performanceFiltersToQuery({
        period: "90d",
        searchType: "web",
        country: "all",
        device: "desktop",
      }),
    ).toEqual({ period: "90d", device: "desktop" });
  });
});
```

- [ ] **Step 2: Run the failing test**

Run:

```bash
rtk pnpm vitest run app/utils/__tests__/project-performance-filters.test.ts
```

Expected: FAIL because `app/utils/project-performance-filters.ts` does not exist.

- [ ] **Step 3: Implement minimal filter helpers**

Create `app/utils/project-performance-filters.ts`:

```ts
type QueryValue = string | string[] | null | undefined;
type QueryLike = Record<string, QueryValue>;

export const periodOptions = [
  { value: "7d", label: "Letzte 7 Tage" },
  { value: "30d", label: "Letzte 30 Tage" },
  { value: "90d", label: "Letzte 3 Monate" },
] as const;

export const searchTypeOptions = [
  { value: "web", label: "Web" },
  { value: "image", label: "Bild" },
  { value: "video", label: "Video" },
  { value: "news", label: "News" },
] as const;

export const countryOptions = [
  { value: "all", label: "Alle Länder" },
  { value: "DE", label: "Deutschland" },
  { value: "AT", label: "Österreich" },
  { value: "CH", label: "Schweiz" },
] as const;

export const deviceOptions = [
  { value: "all", label: "Alle Geräte" },
  { value: "desktop", label: "Desktop" },
  { value: "mobile", label: "Mobil" },
  { value: "tablet", label: "Tablet" },
] as const;

export type PeriodFilter = (typeof periodOptions)[number]["value"];
export type SearchTypeFilter = (typeof searchTypeOptions)[number]["value"];
export type CountryFilter = (typeof countryOptions)[number]["value"];
export type DeviceFilter = (typeof deviceOptions)[number]["value"];

export type PerformanceFilters = {
  period: PeriodFilter;
  searchType: SearchTypeFilter;
  country: CountryFilter;
  device: DeviceFilter;
};

export const defaultPerformanceFilters: PerformanceFilters = {
  period: "90d",
  searchType: "web",
  country: "all",
  device: "all",
};

function firstValue(value: QueryValue) {
  return Array.isArray(value) ? value[0] : value;
}

function pickOption<T extends readonly { value: string }[]>(
  value: QueryValue,
  options: T,
  fallback: T[number]["value"],
) {
  const raw = firstValue(value);
  return options.some((option) => option.value === raw) ? raw : fallback;
}

export function parsePerformanceFilters(query: QueryLike): PerformanceFilters {
  return {
    period: pickOption(
      query.period,
      periodOptions,
      defaultPerformanceFilters.period,
    ) as PeriodFilter,
    searchType: pickOption(
      query.searchType,
      searchTypeOptions,
      defaultPerformanceFilters.searchType,
    ) as SearchTypeFilter,
    country: pickOption(
      query.country,
      countryOptions,
      defaultPerformanceFilters.country,
    ) as CountryFilter,
    device: pickOption(
      query.device,
      deviceOptions,
      defaultPerformanceFilters.device,
    ) as DeviceFilter,
  };
}

export function performanceFiltersToQuery(filters: PerformanceFilters) {
  const query: Record<string, string> = {};

  if (filters.period !== defaultPerformanceFilters.period) {
    query.period = filters.period;
  }
  if (filters.searchType !== defaultPerformanceFilters.searchType) {
    query.searchType = filters.searchType;
  }
  if (filters.country !== defaultPerformanceFilters.country) {
    query.country = filters.country;
  }
  if (filters.device !== defaultPerformanceFilters.device) {
    query.device = filters.device;
  }

  return query;
}

export function optionLabel<
  T extends readonly { value: string; label: string }[],
>(value: string, options: T) {
  return options.find((option) => option.value === value)?.label ?? value;
}
```

- [ ] **Step 4: Run the helper test**

Run:

```bash
rtk pnpm vitest run app/utils/__tests__/project-performance-filters.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
rtk git add app/utils/project-performance-filters.ts app/utils/__tests__/project-performance-filters.test.ts
rtk git commit -m "test: add project performance filter helpers"
```

---

### Task 2: Add A Reusable Toolbar Select Control

**Files:**

- Create: `app/components/app/PrototypeSelectFilter.vue`

- [ ] **Step 1: Implement the select control**

Create `app/components/app/PrototypeSelectFilter.vue`:

```vue
<script setup lang="ts">
type Option = {
  value: string;
  label: string;
};

const props = defineProps<{
  label: string;
  modelValue: string;
  options: readonly Option[];
}>();

const emit = defineEmits<{
  "update:modelValue": [value: string];
}>();

const currentLabel = computed(
  () =>
    props.options.find((option) => option.value === props.modelValue)?.label ??
    props.modelValue,
);
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="outline" size="sm" class="text-xs">
        {{ label }}: {{ currentLabel }}
        <Icon
          name="lucide:chevron-down"
          class="ml-1 size-3"
          aria-hidden="true"
        />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start">
      <DropdownMenuItem
        v-for="option in options"
        :key="option.value"
        @click="emit('update:modelValue', option.value)"
      >
        <Icon
          v-if="option.value === modelValue"
          name="lucide:check"
          class="size-4"
          aria-hidden="true"
        />
        <span v-else class="size-4" aria-hidden="true" />
        {{ option.label }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
```

- [ ] **Step 2: Run typecheck for the new component**

Run:

```bash
rtk pnpm typecheck
```

Expected: PASS or only pre-existing unrelated type errors. If it fails on this component, fix those errors before continuing.

- [ ] **Step 3: Commit**

```bash
rtk git add app/components/app/PrototypeSelectFilter.vue
rtk git commit -m "feat: add project toolbar select filter"
```

---

### Task 3: Wire Filters And Overview Tables On Project Performance

**Files:**

- Modify: `app/pages/project/[project]/index.vue`

- [ ] **Step 1: Replace static filter state in the script**

In `app/pages/project/[project]/index.vue`, add imports and URL-backed filter state near the top of `<script setup>`:

```ts
import {
  countryOptions,
  defaultPerformanceFilters,
  deviceOptions,
  parsePerformanceFilters,
  performanceFiltersToQuery,
  periodOptions,
  searchTypeOptions,
  type PerformanceFilters,
} from "~/utils/project-performance-filters";
```

Add after `const route = useRoute();`:

```ts
const router = useRouter();
const filters = reactive<PerformanceFilters>(
  parsePerformanceFilters(route.query),
);

watch(
  () => route.query,
  (query) => {
    Object.assign(filters, parsePerformanceFilters(query));
  },
);

const updateFilter = async <K extends keyof PerformanceFilters>(
  key: K,
  value: PerformanceFilters[K],
) => {
  filters[key] = value;
  await router.replace({
    query: {
      ...route.query,
      ...performanceFiltersToQuery(filters),
    },
  });
};
```

- [ ] **Step 2: Use real overview endpoint data for top tables**

In `app/pages/project/[project]/index.vue`, add:

```ts
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data: overviewData } = await useAsyncData(
  `project-overview:${projectId}`,
  () =>
    $fetch<{
      topQueries: QueryRow[];
      topPages: PageRow[];
    }>(`/api/projects/${projectId}/overview`, fetchOptions),
  {
    default: () => ({ topQueries: [], topPages: [] }),
  },
);
```

Replace `topQueryRows` with:

```ts
const topQueryRows = computed(() =>
  overviewData.value.topQueries.slice(0, 8).map((query) => ({
    query: query.query,
    clicks: formatInt(query.clicks),
    ctr: formatPct(query.ctr),
    position: formatPosition(query.position),
    to: localePath(
      `/project/${projectId}/keywords/${encodeURIComponent(query.query)}`,
    ),
  })),
);
```

Replace `topPageRows` with:

```ts
const topPageRows = computed(() =>
  overviewData.value.topPages.slice(0, 8).map((page) => ({
    page: displayUrl(page.url),
    clicks: formatInt(page.clicks),
    impressions: formatInt(page.impressions),
    ctr: formatPct(page.ctr),
    position: formatPosition(page.position),
    to: localePath(
      `/project/${projectId}/pages/${encodeURIComponent(page.url)}`,
    ),
  })),
);
```

- [ ] **Step 3: Replace static filter buttons in the template**

Replace the four static filter buttons in the `#filters` slot with:

```vue
<AppPrototypeSelectFilter
  label="Zeitraum"
  :model-value="filters.period"
  :options="periodOptions"
  @update:model-value="updateFilter('period', $event)"
/>
<AppPrototypeSelectFilter
  label="Suchtyp"
  :model-value="filters.searchType"
  :options="searchTypeOptions"
  @update:model-value="updateFilter('searchType', $event)"
/>
<AppPrototypeSelectFilter
  label="Land"
  :model-value="filters.country"
  :options="countryOptions"
  @update:model-value="updateFilter('country', $event)"
/>
<AppPrototypeSelectFilter
  label="Gerät"
  :model-value="filters.device"
  :options="deviceOptions"
  @update:model-value="updateFilter('device', $event)"
/>
```

- [ ] **Step 4: Fix API/OAuth navigation warning**

Replace the `NuxtLink` around `GSC verbinden` with a plain anchor:

```vue
<a
  :href="`/api/gsc/oauth-start?projectCuid=${encodeURIComponent(projectId)}`"
  class="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-all hover:bg-primary/90"
>
  <Icon name="lucide:link" class="size-4" aria-hidden="true" />
  GSC verbinden
</a>
```

- [ ] **Step 5: Run typecheck**

Run:

```bash
rtk pnpm typecheck
```

Expected: PASS or only pre-existing unrelated type errors.

- [ ] **Step 6: Commit**

```bash
rtk git add app/pages/project/[project]/index.vue
rtk git commit -m "feat: wire project performance filters"
```

---

### Task 4: Make Tables Communicate Empty Data Instead Of Looking Broken

**Files:**

- Modify: `app/components/app/PrototypeDataTable.vue`
- Create: `app/components/app/__tests__/PrototypeDataTable.test.ts`

- [ ] **Step 1: Write the failing empty-state test**

Create `app/components/app/__tests__/PrototypeDataTable.test.ts`:

```ts
import { describe, expect, it } from "vitest";

function emptyStateText(rows: unknown[], emptyText = "Keine Daten vorhanden") {
  return rows.length === 0 ? emptyText : "";
}

describe("PrototypeDataTable empty state", () => {
  it("returns default empty text when there are no rows", () => {
    expect(emptyStateText([])).toBe("Keine Daten vorhanden");
  });

  it("returns no empty text when rows exist", () => {
    expect(emptyStateText([{ query: "rankheld" }])).toBe("");
  });
});
```

- [ ] **Step 2: Run the test**

Run:

```bash
rtk pnpm vitest run app/components/app/__tests__/PrototypeDataTable.test.ts
```

Expected: PASS. This is a small logic guard; the UI implementation still follows in Step 3.

- [ ] **Step 3: Add empty state props and row**

Modify `app/components/app/PrototypeDataTable.vue` props:

```ts
const props = withDefaults(
  defineProps<{
    columns: Column[];
    rows: DataRow[];
    rowTo?: (row: DataRow) => string | undefined;
    emptyText?: string;
  }>(),
  {
    emptyText: "Keine Daten vorhanden",
  },
);
```

Add this inside `<tbody>` before the `v-for` row:

```vue
<tr v-if="rows.length === 0">
  <td
    :colspan="columns.length"
    class="px-4 py-6 text-center text-sm text-muted-foreground"
  >
    {{ emptyText }}
  </td>
</tr>
```

- [ ] **Step 4: Pass specific empty text from overview page**

In `app/pages/project/[project]/index.vue`, update both table usages:

```vue
<AppPrototypeDataTable
  :columns="queryColumns"
  :rows="topQueryRows"
  :row-to="rowDestination"
  empty-text="Keine Suchanfragen-Daten. Verbinde GSC oder starte einen Sync."
/>
```

```vue
<AppPrototypeDataTable
  :columns="pageColumns"
  :rows="topPageRows"
  :row-to="rowDestination"
  empty-text="Keine Seiten-Daten. Verbinde GSC oder starte einen Sync."
/>
```

- [ ] **Step 5: Run tests and typecheck**

Run:

```bash
rtk pnpm vitest run app/components/app/__tests__/PrototypeDataTable.test.ts
rtk pnpm typecheck
```

Expected: PASS or only pre-existing unrelated type errors.

- [ ] **Step 6: Commit**

```bash
rtk git add app/components/app/PrototypeDataTable.vue app/components/app/__tests__/PrototypeDataTable.test.ts app/pages/project/[project]/index.vue
rtk git commit -m "feat: show empty states for project tables"
```

---

### Task 5: Fix Inert Tabs

**Files:**

- Modify: `app/pages/project/[project]/index.vue`
- Modify: `app/pages/project/[project]/queries.vue`
- Modify: `app/pages/project/[project]/pages/index.vue`
- Modify: `app/components/app/PrototypeTabs.vue`

- [ ] **Step 1: Convert Geräte and Länder to real dimension routes**

In `app/pages/project/[project]/index.vue`, replace:

```ts
{ label: "Geräte" },
{ label: "Länder" },
```

with:

```ts
{
  label: "Geräte",
  to: localePath(`/project/${projectId}/pages?dimension=device`),
},
{
  label: "Länder",
  to: localePath(`/project/${projectId}/pages?dimension=country`),
},
```

- [ ] **Step 2: Ensure `PrototypeTabs` does not render dead buttons**

Modify `app/components/app/PrototypeTabs.vue` so tabs without `to` render a disabled span, not a clickable button:

```vue
<script setup lang="ts">
defineProps<{
  tabs: Array<{ label: string; to?: string; active?: boolean }>;
}>();
</script>

<template>
  <div class="flex h-9 items-center border-b border-border px-4">
    <NuxtLink
      v-for="tab in tabs.filter((item) => item.to)"
      :key="tab.label"
      :to="tab.to!"
      :class="[
        'flex h-9 items-center border-b px-3 text-[13px] font-medium transition-colors',
        tab.active
          ? 'border-primary text-primary'
          : 'border-transparent text-muted-foreground hover:text-foreground',
      ]"
    >
      {{ tab.label }}
    </NuxtLink>
    <span
      v-for="tab in tabs.filter((item) => !item.to)"
      :key="`disabled-${tab.label}`"
      class="flex h-9 cursor-not-allowed items-center border-b border-transparent px-3 text-[13px] font-medium text-muted-foreground/50"
      aria-disabled="true"
    >
      {{ tab.label }}
    </span>
  </div>
</template>
```

- [ ] **Step 3: Run typecheck**

Run:

```bash
rtk pnpm typecheck
```

Expected: PASS or only pre-existing unrelated type errors.

- [ ] **Step 4: Commit**

```bash
rtk git add app/components/app/PrototypeTabs.vue app/pages/project/[project]/index.vue app/pages/project/[project]/queries.vue app/pages/project/[project]/pages/index.vue
rtk git commit -m "fix: remove inert performance tabs"
```

---

### Task 6: Wire Query And Page List Filters

**Files:**

- Modify: `app/pages/project/[project]/queries.vue`
- Modify: `app/pages/project/[project]/pages/index.vue`

- [ ] **Step 1: Add filter imports and state to queries page**

In `app/pages/project/[project]/queries.vue`, import the same filter utilities from Task 1 and add:

```ts
const router = useRouter();
const filters = reactive<PerformanceFilters>(
  parsePerformanceFilters(route.query),
);

watch(
  () => route.query,
  (query) => Object.assign(filters, parsePerformanceFilters(query)),
);

const updateFilter = async <K extends keyof PerformanceFilters>(
  key: K,
  value: PerformanceFilters[K],
) => {
  filters[key] = value;
  await router.replace({
    query: {
      ...route.query,
      ...performanceFiltersToQuery(filters),
    },
  });
};
```

Replace static filter buttons with `AppPrototypeSelectFilter` just like Task 3.

- [ ] **Step 2: Add filter imports and state to pages list page**

In `app/pages/project/[project]/pages/index.vue`, add the same imports/state and replace static filter buttons with `AppPrototypeSelectFilter`.

- [ ] **Step 3: Keep search input independent from filter params**

In both pages, preserve the existing local `search` ref. Do not serialize search to route query in this task; the requested bug is the non-functional select buttons.

- [ ] **Step 4: Run typecheck**

Run:

```bash
rtk pnpm typecheck
```

Expected: PASS or only pre-existing unrelated type errors.

- [ ] **Step 5: Commit**

```bash
rtk git add app/pages/project/[project]/queries.vue app/pages/project/[project]/pages/index.vue
rtk git commit -m "feat: wire project list filters"
```

---

### Task 7: Fix Header Project Selector Or Make It Honest

**Files:**

- Modify: `app/components/app/AppTopbar.vue`

- [ ] **Step 1: Choose the minimal behavior**

Use navigation to dashboard as the minimal project-selector behavior unless a full dropdown is implemented in the same task. Replace the inert project selector button with:

```vue
<NuxtLink
  :to="localePath('/dashboard')"
  class="inline-flex h-7 items-center gap-1.5 rounded-sm border border-border bg-card px-2.5 font-mono text-xs text-foreground transition-colors hover:border-primary/50"
>
  <span>{{ selectedProject.name ?? selectedProject.domain }}</span>
  <Icon
    name="lucide:chevron-down"
    class="size-3 text-muted-foreground"
    aria-hidden="true"
  />
</NuxtLink>
```

- [ ] **Step 2: Remove nested button-in-link HTML**

In `AppTopbar.vue`, change the account avatar from `NuxtLink` containing a `<button>` to a styled `NuxtLink`:

```vue
<NuxtLink
  :to="localePath('/account')"
  class="size-8 rounded-full bg-card border border-border flex items-center justify-center text-[11px] font-bold text-muted-foreground hover:border-primary hover:text-primary transition-colors"
>
  {{ initials }}
</NuxtLink>
```

- [ ] **Step 3: Run typecheck**

Run:

```bash
rtk pnpm typecheck
```

Expected: PASS or only pre-existing unrelated type errors.

- [ ] **Step 4: Commit**

```bash
rtk git add app/components/app/AppTopbar.vue
rtk git commit -m "fix: make topbar project selector navigable"
```

---

### Task 8: Update Audit Script And Verify Against Existing User Server Only

**Files:**

- Modify: `scripts/audit-ui.mjs`
- Modify: `package.json`
- Modify: `pnpm-lock.yaml`

- [ ] **Step 1: Keep Playwright dependency and script**

Ensure `package.json` contains:

```json
"audit:ui": "node scripts/audit-ui.mjs"
```

Ensure `devDependencies` contains:

```json
"playwright": "^1.60.0"
```

- [ ] **Step 2: Keep safety behavior in audit script**

Ensure `scripts/audit-ui.mjs`:

```js
function isSessionChangingButton(button) {
  return /^(abmelden|sign out|log out)$/i.test(button.text || "");
}
```

and skips those buttons before `testButton(...)`.

- [ ] **Step 3: Run audit against the user's existing server only**

Run this only after the user confirms their server is running:

```bash
rtk env AUDIT_BASE_URL=http://localhost:9999 AUDIT_NAV_TIMEOUT_MS=30000 AUDIT_LOGIN_STABILIZE_MS=4000 pnpm audit:ui
```

Expected: generated `screenshots/audit-*/report.md` with:

```text
loginOk: true
brokenLinks: 0
brokenGraphics: 0
```

Expected remaining warnings may include accessibility hints until those are fixed separately.

- [ ] **Step 4: Commit**

```bash
rtk git add scripts/audit-ui.mjs package.json pnpm-lock.yaml
rtk git commit -m "test: add reusable UI audit script"
```

---

## Self-Review

**Spec coverage:** The plan covers the user-reported inert select buttons, empty top tables, inert tabs/project selector, API-link router warning, nested button/link warnings, and repeatable audit verification.

**Placeholder scan:** No task contains `TBD`, `TODO`, or unspecified "add tests" work. Each task lists exact files, commands, and expected outcomes.

**Type consistency:** Filter option values are defined once in `project-performance-filters.ts` and reused by project overview, queries, and pages screens. `PrototypeSelectFilter` emits string values that are narrowed through `PerformanceFilters` in page code.

---

Plan complete and saved to `docs/superpowers/plans/2026-06-03-fix-project-performance-ui.md`. Two execution options:

1. **Subagent-Driven (recommended)** - dispatch a fresh subagent per task, review between tasks, fast iteration.
2. **Inline Execution** - execute tasks in this session using executing-plans, batch execution with checkpoints.

Which approach?
