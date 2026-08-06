# Project Nav Area Split Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the project sidebar into four dedicated sections (Dashboard / Search Console / SERP Tracking / Annotationen) and namespace page URLs into `search-console/` and `serp-tracking/` folders.

**Architecture:** Nuxt 3/4 file-based routing — pages physically move into area folders (old URLs die, no redirects). All internal links are inline ``localePath(`/project/${projectId}/...`)`` template literals plus two shared path-builder utils. The sidebar (`AppSidebar.vue`) is a hardcoded computed array of groups rewritten to four sections. Three new SERP stub pages (no data logic).

**Tech Stack:** Nuxt 3/4, Vue 3 `<script setup>`, vitest, `@nuxtjs/i18n` `useLocalePath` (route prefixing only; labels stay hardcoded German).

**Spec:** `docs/superpowers/specs/2026-07-19-project-nav-area-split-design.md`

## Global Constraints

- Labels stay **hardcoded German** string literals in `AppSidebar.vue`. Section labels exactly: `DASHBOARD`, `SEARCH CONSOLE`, `SERP TRACKING`, `ANNOTATIONEN`.
- **No redirects** for old URLs; no leftover references to old route shapes.
- Stub pages: heading + empty-state card only, **no data fetching**.
- Baseline failures to ignore: 8 pre-existing DB-connectivity test failures, 2 pre-existing typecheck errors. No NEW failures allowed.
- `git mv` for moves (preserve history). Run tests with `pnpm vitest run <file>`; full suite `pnpm test`; typecheck `pnpm typecheck`.
- **CRITICAL correction vs. old assumptions:** `keywords/[query].vue` is the GSC query-detail page → moves to `search-console/keywords/[query].vue` (NOT serp-tracking).

---

### Task 1: Move Search Console pages + update all references

**Files:**

- Move (git mv, under `app/pages/project/[project]/`):
  - `queries.vue` → `search-console/queries.vue`
  - `groups/index.vue` → `search-console/groups/index.vue`
  - `groups/[groupId].vue` → `search-console/groups/[groupId].vue`
  - `pages/index.vue` → `search-console/pages/index.vue`
  - `pages/[slug].vue` → `search-console/pages/[slug].vue`
  - `pages/groups/index.vue` → `search-console/pages/groups/index.vue`
  - `pages/groups/[groupId].vue` → `search-console/pages/groups/[groupId].vue`
  - `sitemaps.vue` → `search-console/sitemaps.vue`
  - `sitemaps/[sitemapCuid].vue` → `search-console/sitemaps/[sitemapCuid].vue`
  - `cwv.vue` → `search-console/cwv.vue`
  - `keywords/[query].vue` → `search-console/keywords/[query].vue`
- Modify: `app/utils/project-page-paths.ts:11`, `shared/utils/project-keyword-query-paths.ts:68`, plus every inline route ref listed in Step 4
- Test: `app/utils/__tests__/project-page-paths.test.ts`, `app/utils/__tests__/project-keyword-query-paths.test.ts`, `app/pages/project-top-tabs.test.ts`, `app/pages/project-keyword-target-pages-ui.test.ts`

**Interfaces:**

- Produces: `projectPagePath(projectId, page)` → `` `/project/${projectId}/search-console/pages/${encodeURIComponent(page.id)}` ``; `projectKeywordQueryPath(projectId, kw)` → `` `/project/${projectId}/search-console/keywords/${encodeURIComponent(kw.id)}` ``. New URL prefix `/project/[id]/search-console/*` used by Task 4's sidebar.

- [ ] **Step 1: Update the two path-builder tests to expect the new prefix (RED)**

In `app/utils/__tests__/project-page-paths.test.ts` change the expected string:

```ts
// old: "/project/ixl917hwg11o0ap0a1ga3770/pages/page-cuid-home"
// new:
"/project/ixl917hwg11o0ap0a1ga3770/search-console/pages/page-cuid-home";
```

In `app/utils/__tests__/project-keyword-query-paths.test.ts` change the expected template:

```ts
// old: `/project/ixl917hwg11o0ap0a1ga3770/keywords/${id}`
// new:
`/project/ixl917hwg11o0ap0a1ga3770/search-console/keywords/${id}`;
```

- [ ] **Step 2: Run both test files to verify they fail**

Run: `pnpm vitest run app/utils/__tests__/project-page-paths.test.ts app/utils/__tests__/project-keyword-query-paths.test.ts`
Expected: FAIL — received paths lack `search-console/` prefix.

- [ ] **Step 3: Update the two path builders (GREEN for utils)**

`app/utils/project-page-paths.ts` line 11:

```ts
return `/project/${projectId}/search-console/pages/${encodeURIComponent(page.id)}`;
```

`shared/utils/project-keyword-query-paths.ts` line 68:

```ts
return `/project/${projectId}/search-console/keywords/${encodeURIComponent(keywordQuery.id)}`;
```

Re-run the Step 2 command. Expected: PASS.

- [ ] **Step 4: git mv the 11 page files**

```bash
cd app/pages/project/[project]
mkdir -p search-console/groups search-console/pages/groups search-console/sitemaps search-console/keywords
git mv queries.vue search-console/queries.vue
git mv groups/index.vue search-console/groups/index.vue
git mv "groups/[groupId].vue" "search-console/groups/[groupId].vue"
git mv pages/index.vue search-console/pages/index.vue
git mv "pages/[slug].vue" "search-console/pages/[slug].vue"
git mv pages/groups/index.vue search-console/pages/groups/index.vue
git mv "pages/groups/[groupId].vue" "search-console/pages/groups/[groupId].vue"
git mv sitemaps.vue search-console/sitemaps.vue
git mv "sitemaps/[sitemapCuid].vue" "search-console/sitemaps/[sitemapCuid].vue"
git mv cwv.vue search-console/cwv.vue
git mv "keywords/[query].vue" "search-console/keywords/[query].vue"
rmdir groups pages/groups pages sitemaps keywords 2>/dev/null; true
```

- [ ] **Step 5: Update every inline route ref to moved GSC routes**

Update these exact occurrences (old segment → new segment; all are inside ``localePath(`/project/${projectId}/...`)`` or `performancePath(...)` template literals). Line numbers are pre-move positions; content is unchanged by the move so search by string:

| File (post-move path)                                                    | Old → New                                                                                                                                     |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `.../index.vue` (project index, 3×: lines ~825, ~862, ~894)              | `/queries` → `/search-console/queries`; `/pages` → `/search-console/pages`; `/groups` → `/search-console/groups`                              |
| `search-console/groups/[groupId].vue` (2×, lines ~110, ~116)             | `/groups?` → `/search-console/groups?`                                                                                                        |
| `search-console/keywords/[query].vue` (2×, lines ~226, ~232)             | `/queries?` → `/search-console/queries?`                                                                                                      |
| `search-console/pages/index.vue` (line ~376)                             | `/pages/groups?` → `/search-console/pages/groups?`                                                                                            |
| `search-console/pages/groups/index.vue` (2×, lines ~76, ~98)             | `/pages` → `/search-console/pages`; `/pages/groups/${...}` → `/search-console/pages/groups/${...}`                                            |
| `search-console/pages/groups/[groupId].vue` (3×, lines ~113, ~118, ~125) | `/pages?` → `/search-console/pages?`; `/pages/groups?` → `/search-console/pages/groups?` (2×)                                                 |
| `search-console/pages/[slug].vue` (3×, lines ~57, ~231, ~237)            | `/pages/${encodeURIComponent(pageCuid)}` → `/search-console/pages/${encodeURIComponent(pageCuid)}`; `/pages?` → `/search-console/pages?` (2×) |
| `search-console/sitemaps/[sitemapCuid].vue` (line ~19)                   | `/sitemaps` → `/search-console/sitemaps`                                                                                                      |

Verify no stragglers:

```bash
grep -rnE '/project/\$\{[^}]+\}/(queries|groups|pages|sitemaps|cwv|keywords)([^-a-z]|$)' app server shared --include='*.vue' --include='*.ts' | grep -v search-console
```

Expected: no output (rankings/serp-tracking refs are Task 2's job — pattern above excludes them).

- [ ] **Step 6: Update component-test file paths**

`app/pages/project-top-tabs.test.ts` (lines ~6-10) — imports reference page files by path; prefix all five with `search-console/`:

```ts
"/project/[project]/search-console/queries.vue";
"/project/[project]/search-console/groups/index.vue";
"/project/[project]/search-console/pages/index.vue";
"/project/[project]/search-console/pages/groups/index.vue";
"/project/[project]/search-console/cwv.vue";
```

`app/pages/project-keyword-target-pages-ui.test.ts` (lines ~13, ~21, ~37, ~52, ~66, ~82):

```ts
"/project/[project]/search-console/queries.vue"; // line ~13
"/project/[project]/search-console/keywords/[query].vue"; // 5 occurrences
```

- [ ] **Step 7: Run affected tests**

Run: `pnpm vitest run app/pages/project-top-tabs.test.ts app/pages/project-keyword-target-pages-ui.test.ts app/utils/__tests__/project-page-paths.test.ts app/utils/__tests__/project-keyword-query-paths.test.ts`
Expected: PASS.

- [ ] **Step 8: Typecheck + commit**

Run: `pnpm typecheck` — expected: only the 2 pre-existing errors.

```bash
git add -A
git commit -m "refactor(nav): move Search Console pages under search-console/ URL folder"
```

---

### Task 2: Move SERP Tracking pages + update all references

**Files:**

- Move (git mv, under `app/pages/project/[project]/`):
  - `rankings/index.vue` → `serp-tracking/rankings/index.vue`
  - `rankings/[keyword].vue` → `serp-tracking/rankings/[keyword].vue`
  - `settings/serp-tracking.vue` → `serp-tracking/settings.vue`
- Modify: inline refs listed in Step 2
- Test: `app/pages/project-serp-rankings-list.test.ts`, `app/pages/project-serp-rankings-detail.test.ts`, `app/pages/project-serp-tracking-sse.test.ts`

**Interfaces:**

- Produces: URL prefix `/project/[id]/serp-tracking/{rankings,settings}` used by Task 4's sidebar. Settings page route is now `/project/[id]/serp-tracking/settings` (was `/settings/serp-tracking`).

- [ ] **Step 1: git mv the 3 page files**

```bash
cd app/pages/project/[project]
mkdir -p serp-tracking/rankings
git mv rankings/index.vue serp-tracking/rankings/index.vue
git mv "rankings/[keyword].vue" "serp-tracking/rankings/[keyword].vue"
git mv settings/serp-tracking.vue serp-tracking/settings.vue
rmdir rankings 2>/dev/null; true
```

- [ ] **Step 2: Update inline route refs**

| File (post-move path)                                         | Old → New                                                                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `serp-tracking/settings.vue` (line ~100, `rankingsPath`)      | `` `/project/${projectId}/rankings` `` → `` `/project/${projectId}/serp-tracking/rankings` ``                                         |
| `serp-tracking/rankings/index.vue` (line ~82)                 | `` `/project/${projectId}/rankings/${row.id as string}` `` → `` `/project/${projectId}/serp-tracking/rankings/${row.id as string}` `` |
| `serp-tracking/rankings/[keyword].vue` (line ~22, breadcrumb) | `` `/project/${projectId}/rankings` `` → `` `/project/${projectId}/serp-tracking/rankings` ``                                         |

Verify no stragglers:

```bash
grep -rnE '/project/\$\{[^}]+\}/(rankings|settings/serp-tracking)' app server shared --include='*.vue' --include='*.ts' | grep -v serp-tracking/rankings
```

Expected: no output.

- [ ] **Step 3: Update test file paths**

```ts
// project-serp-rankings-list.test.ts line ~4
"/project/[project]/serp-tracking/rankings/index.vue";
// project-serp-rankings-detail.test.ts line ~4
"/project/[project]/serp-tracking/rankings/[keyword].vue";
// project-serp-tracking-sse.test.ts line ~4
"/project/[project]/serp-tracking/settings.vue";
```

- [ ] **Step 4: Run affected tests**

Run: `pnpm vitest run app/pages/project-serp-rankings-list.test.ts app/pages/project-serp-rankings-detail.test.ts app/pages/project-serp-tracking-sse.test.ts`
Expected: PASS.

- [ ] **Step 5: Typecheck + commit**

Run: `pnpm typecheck` — only the 2 pre-existing errors.

```bash
git add -A
git commit -m "refactor(nav): move SERP tracking pages under serp-tracking/ URL folder"
```

---

### Task 3: SERP Tracking stub pages (Keywords, Gruppen, Competitors)

**Files:**

- Create: `app/pages/project/[project]/serp-tracking/keywords/index.vue`
- Create: `app/pages/project/[project]/serp-tracking/keywords/groups/index.vue`
- Create: `app/pages/project/[project]/serp-tracking/competitors/index.vue`
- Test: `app/pages/project-serp-stub-pages.test.ts` (new)

**Interfaces:**

- Consumes: URL scheme from Task 2.
- Produces: routes `/project/[id]/serp-tracking/keywords`, `/project/[id]/serp-tracking/keywords/groups`, `/project/[id]/serp-tracking/competitors` for Task 4's sidebar.

- [ ] **Step 1: Write failing test (RED)**

Create `app/pages/project-serp-stub-pages.test.ts` — same source-scan style as `project-top-tabs.test.ts` (reads page-file source, asserts structure; no component mount, no DB):

```ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (rel: string) =>
  readFileSync(
    fileURLToPath(new URL(`./project/[project]/${rel}`, import.meta.url)),
    "utf8",
  );

describe("serp tracking stub pages", () => {
  const stubs = [
    {
      file: "serp-tracking/keywords/index.vue",
      title: "Keywords",
      empty: "Noch keine Keywords",
    },
    {
      file: "serp-tracking/keywords/groups/index.vue",
      title: "Keyword-Gruppen",
      empty: "Noch keine Gruppen",
    },
    {
      file: "serp-tracking/competitors/index.vue",
      title: "Competitors",
      empty: "Noch keine Competitors",
    },
  ];

  for (const stub of stubs) {
    it(`${stub.file} is an auth-guarded app-layout page with empty state`, () => {
      const source = read(stub.file);
      expect(source).toContain('middleware: "auth"');
      expect(source).toContain('layout: "app"');
      expect(source).toContain("AppPrototypePageHeader");
      expect(source).toContain(stub.title);
      expect(source).toContain(stub.empty);
      // stubs must not fetch data
      expect(source).not.toContain("useAsyncData");
      expect(source).not.toContain("$fetch");
    });
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run app/pages/project-serp-stub-pages.test.ts`
Expected: FAIL — `ENOENT` (files don't exist).

- [ ] **Step 3: Create the three stub pages**

`app/pages/project/[project]/serp-tracking/keywords/index.vue`:

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Keywords" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Keywords" },
]);

const settingsPath = computed(() =>
  localePath(`/project/${projectId}/serp-tracking/settings`),
);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Keywords" :crumbs="crumbs" />
    <section class="prototype-content">
      <div class="prototype-card">
        <p class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Keywords. Füge Keywords in den
          <NuxtLink :to="settingsPath" class="text-primary hover:underline">
            SERP-Tracking-Einstellungen
          </NuxtLink>
          hinzu.
        </p>
      </div>
    </section>
  </div>
</template>
```

`app/pages/project/[project]/serp-tracking/keywords/groups/index.vue`:

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Gruppen" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Keyword-Gruppen" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Keyword-Gruppen" :crumbs="crumbs" />
    <section class="prototype-content">
      <div class="prototype-card">
        <p class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Gruppen. Keyword-Gruppen für getrackte Keywords folgen in
          Kürze.
        </p>
      </div>
    </section>
  </div>
</template>
```

`app/pages/project/[project]/serp-tracking/competitors/index.vue`:

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Competitors" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Competitors" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Competitors" :crumbs="crumbs" />
    <section class="prototype-content">
      <div class="prototype-card">
        <p class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Competitors. Wettbewerber-Tracking folgt in Kürze.
        </p>
      </div>
    </section>
  </div>
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run app/pages/project-serp-stub-pages.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(serp): add stub pages for keywords, keyword groups, competitors"
```

---

### Task 4: Rewrite sidebar into four sections

**Files:**

- Modify: `app/components/app/AppSidebar.vue:47-144` (replace `projectNavGroups`, extend `bottomNav`)
- Test: `app/components/app/app-sidebar-sections.test.ts` (new)

**Interfaces:**

- Consumes: all routes from Tasks 1-3.
- Produces: final nav structure per spec.

- [ ] **Step 1: Write failing test (RED)**

Create `app/components/app/app-sidebar-sections.test.ts` (source-scan style, consistent with `app/pages/project-top-tabs.test.ts`):

```ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  fileURLToPath(new URL("./AppSidebar.vue", import.meta.url)),
  "utf8",
);

describe("AppSidebar four-section nav", () => {
  it("has exactly the four area section labels", () => {
    for (const label of [
      '"DASHBOARD"',
      '"SEARCH CONSOLE"',
      '"SERP TRACKING"',
      '"ANNOTATIONEN"',
    ]) {
      expect(source).toContain(`label: ${label}`);
    }
    for (const old of ['"ÜBERBLICK"', '"ANALYSE"', '"PROJEKT"']) {
      expect(source).not.toContain(`label: ${old}`);
    }
  });

  it("links search console items under the search-console folder", () => {
    for (const path of [
      "/search-console/queries",
      "/search-console/groups",
      "/search-console/pages",
      "/search-console/pages/groups",
      "/search-console/sitemaps",
      "/search-console/cwv",
    ]) {
      expect(source).toContain(path);
    }
  });

  it("links serp tracking items under the serp-tracking folder", () => {
    for (const path of [
      "/serp-tracking/rankings",
      "/serp-tracking/keywords",
      "/serp-tracking/keywords/groups",
      "/serp-tracking/competitors",
      "/serp-tracking/settings",
    ]) {
      expect(source).toContain(path);
    }
    expect(source).not.toContain("/settings/serp-tracking");
  });

  it("keeps project settings in the bottom nav, not in a section", () => {
    expect(source).toContain("Projekt-Einstellungen");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run app/components/app/app-sidebar-sections.test.ts`
Expected: FAIL — old labels present, new paths absent.

- [ ] **Step 3: Rewrite `projectNavGroups` and `bottomNav`**

Replace `AppSidebar.vue` lines 47-121 (`projectNavGroups`) with:

```ts
const projectNavGroups = computed<{ label: string; items: NavItem[] }[]>(() => [
  {
    label: "DASHBOARD",
    items: [
      {
        to: localePath(projectBase.value),
        label: "Performance",
        icon: "lucide:chart-line",
        exact: true,
      },
    ],
  },
  {
    label: "SEARCH CONSOLE",
    items: [
      {
        to: localePath(`${projectBase.value}/search-console/queries`),
        label: "Suchanfragen",
        icon: "lucide:search",
      },
      {
        to: localePath(`${projectBase.value}/search-console/groups`),
        label: "Keyword-Gruppen",
        icon: "lucide:tags",
      },
      {
        to: localePath(`${projectBase.value}/search-console/pages`),
        label: "Seiten",
        icon: "lucide:file-text",
        excludePrefixes: [
          localePath(`${projectBase.value}/search-console/pages/groups`),
        ],
      },
      {
        to: localePath(`${projectBase.value}/search-console/pages/groups`),
        label: "Seitengruppen",
        icon: "lucide:folder-tree",
      },
      {
        to: localePath(`${projectBase.value}/search-console/sitemaps`),
        label: "Sitemaps",
        icon: "lucide:map",
      },
      {
        to: localePath(`${projectBase.value}/search-console/cwv`),
        label: "Core Web Vitals",
        icon: "lucide:gauge",
      },
    ],
  },
  {
    label: "SERP TRACKING",
    items: [
      {
        to: localePath(`${projectBase.value}/serp-tracking/rankings`),
        label: "Rankings",
        icon: "lucide:trending-up",
      },
      {
        to: localePath(`${projectBase.value}/serp-tracking/keywords`),
        label: "Keywords",
        icon: "lucide:key-round",
        excludePrefixes: [
          localePath(`${projectBase.value}/serp-tracking/keywords/groups`),
        ],
      },
      {
        to: localePath(`${projectBase.value}/serp-tracking/keywords/groups`),
        label: "Gruppen",
        icon: "lucide:folder-tree",
      },
      {
        to: localePath(`${projectBase.value}/serp-tracking/competitors`),
        label: "Competitors",
        icon: "lucide:swords",
      },
      {
        to: localePath(`${projectBase.value}/serp-tracking/settings`),
        label: "Einstellungen",
        icon: "lucide:settings-2",
      },
    ],
  },
  {
    label: "ANNOTATIONEN",
    items: [
      {
        to: localePath(`${projectBase.value}/annotations`),
        label: "Annotationen",
        icon: "lucide:message-square-text",
      },
    ],
  },
]);
```

Replace `bottomNav` (lines 132-144) with:

```ts
const bottomNav = computed(() => {
  const items: NavItem[] = [];
  if (inProject.value) {
    items.push({
      to: localePath(`${projectBase.value}/settings`),
      label: "Projekt-Einstellungen",
      icon: "lucide:sliders-horizontal",
      exact: true,
    });
  }
  items.push({
    to: localePath("/account"),
    label: "Settings",
    icon: "lucide:settings",
  });
  if (isAdmin.value) {
    items.push({
      to: localePath("/admin"),
      label: "Admin",
      icon: "lucide:shield",
    });
  }
  return items;
});
```

Note: bottom-nav render call is `isActive(item.to)` (template line ~239) — it ignores `exact`, and prefix-matching `/project/[id]/settings` would also match `/project/[id]/settings/syncs`, which is fine (still a settings page). No template change needed. `NavItem` type already covers the new fields.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run app/components/app/app-sidebar-sections.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(nav): split project sidebar into four dedicated area sections"
```

---

### Task 5: Full verification sweep

**Files:**

- Modify: none expected (fix-ups only if the sweep finds stragglers)

**Interfaces:**

- Consumes: everything from Tasks 1-4.

- [ ] **Step 1: Repo-wide grep for old route shapes**

```bash
grep -rnE '/project/(\$\{|\[)[^/]+(\}|\])/(queries|rankings|groups|sitemaps|cwv|keywords|settings/serp-tracking)' app server shared --include='*.vue' --include='*.ts' | grep -vE 'search-console|serp-tracking'
grep -rnE "/project/\\\$\{[^}]+\}/pages" app server shared --include='*.vue' --include='*.ts' | grep -v search-console
```

Expected: no output from either. Any hit = missed reference; fix it (new path per spec tables) and amend the relevant task's commit message convention with `git commit -m "fix(nav): update missed route reference"`.

- [ ] **Step 2: Typecheck**

Run: `pnpm typecheck`
Expected: only the 2 pre-existing errors.

- [ ] **Step 3: Full test suite**

Run: `pnpm test`
Expected: no new failures vs baseline (8 pre-existing DB-connectivity failures allowed). New totals: +7 tests (3 stub + 4 sidebar).

- [ ] **Step 4: Runtime smoke check**

Start dev server (`pnpm dev`), open a project, click every sidebar item in all four sections + bottom nav. Each must render (stubs show empty-state cards; moved detail routes reachable: a query detail from Suchanfragen, a page detail from Seiten, a keyword detail from Rankings, a sitemap detail). No 404s.

- [ ] **Step 5: Commit any fix-ups; final state clean**

```bash
git status   # expect clean tree (or commit fix-ups first)
```
