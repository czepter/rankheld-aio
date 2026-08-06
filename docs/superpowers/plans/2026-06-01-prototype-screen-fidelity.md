# Prototype Screen Fidelity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework the Nuxt app screens so their layout, hierarchy, copy, navigation, and visual density match the `Web-Prototype` screens instead of the current simplified app shell.

**Architecture:** Keep the existing Nuxt routes and live data composable, but treat `Web-Prototype/*.html` as the source of truth for page composition. Build shared app-screen primitives for the prototype chrome, KPI strips, tabs, filter bars, cards, charts, tables, and status badges, then port each prototype screen to its mapped route. Add a visual comparison script that renders the prototype and Nuxt screens at the same viewport before any task can be called complete.

**Tech Stack:** Nuxt 4, Vue 3, Tailwind v4 CSS variables, @nuxt/icon lucide icons, Vitest, headless Google Chrome or `CHROME_BIN`, `sharp` for screenshot comparison.

---

## Source Of Truth

- Read before implementing: `Web-Prototype/DESIGN-HANDOFF.md`
- Machine map: `Web-Prototype/DESIGN-MANIFEST.json`
- Current mismatch evidence: `.tmp/visual-analysis/comparison-sheet.png`
- Prototype renders from prior analysis: `.tmp/prototype-renders/*.png`

The plan intentionally keeps production routes stable while mapping each route to the closest prototype screen:

| Nuxt route                            | Current file                                       | Prototype source                    | Required visible screen        |
| ------------------------------------- | -------------------------------------------------- | ----------------------------------- | ------------------------------ |
| `/dashboard`                          | `app/pages/dashboard.vue`                          | `Web-Prototype/projects.html`       | Properties table screen        |
| `/project/[project]`                  | `app/pages/project/[project]/index.vue`            | `Web-Prototype/dashboard.html`      | Performance overview           |
| `/project/[project]/queries`          | `app/pages/project/[project]/queries.vue`          | `Web-Prototype/queries.html`        | Suchanfragen table             |
| `/project/[project]/pages`            | `app/pages/project/[project]/pages/index.vue`      | `Web-Prototype/pages.html`          | Seiten table                   |
| `/project/[project]/sitemaps`         | `app/pages/project/[project]/sitemaps.vue`         | `Web-Prototype/sitemaps.html`       | Sitemaps list and submit panel |
| `/project/[project]/cwv`              | `app/pages/project/[project]/cwv.vue`              | `Web-Prototype/cwv.html`            | Core Web Vitals overview       |
| `/project/[project]/keywords/[query]` | `app/pages/project/[project]/keywords/[query].vue` | `Web-Prototype/keyword-detail.html` | Query detail                   |
| `/project/[project]/pages/[slug]`     | `app/pages/project/[project]/pages/[slug].vue`     | `Web-Prototype/page-detail.html`    | Page detail                    |
| `/login`                              | `app/pages/login.vue`                              | `Web-Prototype/login.html`          | Login card                     |
| `/register`                           | `app/pages/register.vue`                           | `Web-Prototype/register.html`       | Register card                  |

## Acceptance Criteria

- At `1280x720`, each implemented route visually matches its mapped prototype screen in composition: same topbar/sidebar geometry, content width, headings, tab placement, KPI strip placement, table density, card borders, and primary actions.
- All six existing screenshot targets are regenerated from the Nuxt app and have corresponding prototype comparisons: `dashboard`, `project-overview`, `project-queries`, `project-pages`, `project-sitemaps`, `project-cwv`.
- The app no longer uses the current simplified replacements: card-only projects grid, two-card project overview, query/page bare tables, CWV bare cards/table, and sitemap bare table.
- Existing data flow through `useProjectData()` remains intact. Static prototype-like values may be used only for UI features not yet represented by backend data, such as chart sparkline points, comparison labels, device/country tab placeholders, and CWV distribution counts.
- `rtk pnpm run typecheck` and the visual comparison script run successfully before final handoff.

## File Map

| Action | Path                                               | Responsibility                                                                  |
| ------ | -------------------------------------------------- | ------------------------------------------------------------------------------- |
| Modify | `package.json`                                     | Add visual comparison script and direct `sharp` dev dependency if absent        |
| Modify | `pnpm-lock.yaml`                                   | Lock dependency changes                                                         |
| Create | `scripts/visual/prototype-route-map.json`          | Route/prototype/screenshot map used by visual checks                            |
| Create | `scripts/visual/render-visual-comparison.mjs`      | Render prototype and Nuxt routes, compose side-by-side comparison, emit metrics |
| Modify | `app/assets/css/tailwind.css`                      | Add missing prototype utility classes and exact token aliases                   |
| Modify | `app/layouts/app.vue`                              | Keep 240px/56px app frame and ensure no extra padding is imposed globally       |
| Modify | `app/components/app/AppTopbar.vue`                 | Match prototype header logo, project selector/breadcrumb, action icons          |
| Modify | `app/components/app/AppSidebar.vue`                | Match prototype grouped navigation and German labels                            |
| Create | `app/components/app/PrototypePageHeader.vue`       | Breadcrumb, title, subtitle, right actions                                      |
| Create | `app/components/app/PrototypeTabs.vue`             | Compact tab row used by Performance, Queries, Pages, CWV                        |
| Create | `app/components/app/PrototypeToolbar.vue`          | Filters, search, export/save buttons                                            |
| Modify | `app/components/app/MetricCard.vue`                | Match prototype KPI geometry and delta treatment                                |
| Modify | `app/components/app/CwvBadge.vue`                  | Match prototype CWV status badges                                               |
| Create | `app/components/app/PrototypeDataTable.vue`        | Dense bordered table shell matching prototype spacing                           |
| Create | `app/components/app/PrototypeTrendChart.vue`       | Dashboard line chart visual matching static prototype                           |
| Create | `app/components/app/PrototypeDistributionBar.vue`  | CWV colored distribution bars                                                   |
| Modify | `app/composables/useProjectData.ts`                | Preserve API data and expose derived UI values needed by the screens            |
| Create | `app/utils/prototype-format.ts`                    | Formatting helpers for numbers, percent, position, dates, URLs                  |
| Modify | `app/pages/dashboard.vue`                          | Port `projects.html` properties table                                           |
| Modify | `app/pages/project/[project]/index.vue`            | Port `dashboard.html` performance overview                                      |
| Modify | `app/pages/project/[project]/queries.vue`          | Port `queries.html`                                                             |
| Modify | `app/pages/project/[project]/pages/index.vue`      | Port `pages.html`                                                               |
| Modify | `app/pages/project/[project]/sitemaps.vue`         | Port `sitemaps.html`                                                            |
| Modify | `app/pages/project/[project]/cwv.vue`              | Port `cwv.html`                                                                 |
| Modify | `app/pages/project/[project]/keywords/[query].vue` | Port `keyword-detail.html`                                                      |
| Modify | `app/pages/project/[project]/pages/[slug].vue`     | Port `page-detail.html`                                                         |
| Modify | `app/pages/login.vue`                              | Check against `login.html` and align if needed                                  |
| Modify | `app/pages/register.vue`                           | Check against `register.html` and align if needed                               |

---

### Task 1: Add Visual Guardrails

**Files:**

- Modify: `package.json`
- Modify: `pnpm-lock.yaml`
- Create: `scripts/visual/prototype-route-map.json`
- Create: `scripts/visual/render-visual-comparison.mjs`

- [ ] **Step 1: Add direct screenshot tooling dependency**

Run:

```bash
rtk pnpm add -D sharp
```

Expected: `package.json` contains `sharp` under `devDependencies`, and `pnpm-lock.yaml` changes.

- [ ] **Step 2: Add the route map**

Create `scripts/visual/prototype-route-map.json`:

```json
[
  {
    "name": "dashboard",
    "prototype": "Web-Prototype/projects.html",
    "route": "/dashboard",
    "width": 1280,
    "height": 720
  },
  {
    "name": "project-overview",
    "prototype": "Web-Prototype/dashboard.html",
    "route": "/project/rankheld-com",
    "width": 1280,
    "height": 720
  },
  {
    "name": "project-queries",
    "prototype": "Web-Prototype/queries.html",
    "route": "/project/rankheld-com/queries",
    "width": 1280,
    "height": 720
  },
  {
    "name": "project-pages",
    "prototype": "Web-Prototype/pages.html",
    "route": "/project/rankheld-com/pages",
    "width": 1280,
    "height": 720
  },
  {
    "name": "project-sitemaps",
    "prototype": "Web-Prototype/sitemaps.html",
    "route": "/project/rankheld-com/sitemaps",
    "width": 1280,
    "height": 720
  },
  {
    "name": "project-cwv",
    "prototype": "Web-Prototype/cwv.html",
    "route": "/project/rankheld-com/cwv",
    "width": 1280,
    "height": 739
  }
]
```

- [ ] **Step 3: Create the visual comparison script**

Create `scripts/visual/render-visual-comparison.mjs` with this behavior:

The script must fail before screenshot capture if the app base URL is unreachable or a mapped route redirects to `/login`; otherwise Chrome can capture a browser error/login page and produce misleading metrics.

```js
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import sharp from "sharp";

const root = process.cwd();
const map = JSON.parse(
  await readFile(
    path.join(root, "scripts/visual/prototype-route-map.json"),
    "utf8",
  ),
);
const baseUrl = process.env.NUXT_BASE_URL ?? "http://localhost:9999";
const chrome =
  process.env.CHROME_BIN ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const outDir = path.join(root, ".tmp/visual-regression");

await mkdir(outDir, { recursive: true });

function runChrome(url, outfile, width, height) {
  return new Promise((resolve, reject) => {
    const args = [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--allow-file-access-from-files",
      `--window-size=${width},${height}`,
      "--virtual-time-budget=5000",
      `--screenshot=${outfile}`,
      url,
    ];
    const child = spawn(chrome, args, { stdio: "inherit" });
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`Chrome exited with ${code}`)),
    );
  });
}

async function pixelMetrics(reference, actual) {
  const ref = await sharp(reference)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const act = await sharp(actual)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let sse = 0;
  let changed = 0;
  const pixels = ref.info.width * ref.info.height;
  for (let i = 0; i < ref.data.length; i += 3) {
    const dr = ref.data[i] - act.data[i];
    const dg = ref.data[i + 1] - act.data[i + 1];
    const db = ref.data[i + 2] - act.data[i + 2];
    sse += dr * dr + dg * dg + db * db;
    if (Math.abs(dr) > 24 || Math.abs(dg) > 24 || Math.abs(db) > 24)
      changed += 1;
  }
  return {
    rmse: Math.sqrt(sse / (pixels * 3)),
    changedPct: Number(((changed / pixels) * 100).toFixed(2)),
  };
}

for (const item of map) {
  const prototypeUrl = `file://${path.join(root, item.prototype)}`;
  const appUrl = `${baseUrl}${item.route}`;
  const reference = path.join(outDir, `${item.name}-prototype.png`);
  const actual = path.join(outDir, `${item.name}-app.png`);
  await runChrome(prototypeUrl, reference, item.width, item.height);
  await runChrome(appUrl, actual, item.width, item.height);
  const metrics = await pixelMetrics(reference, actual);
  const payload = Object.assign({}, item, metrics);
  await writeFile(
    path.join(outDir, `${item.name}-metrics.json`),
    `${JSON.stringify(payload, null, 2)}\n`,
  );
}

console.log(`Visual comparison written to ${outDir}`);
```

- [ ] **Step 4: Add package script**

In `package.json`, add:

```json
"visual:prototype": "node scripts/visual/render-visual-comparison.mjs"
```

- [ ] **Step 5: Verify the guardrail fails on current UI**

Run Nuxt in one terminal:

```bash
rtk pnpm dev --host 127.0.0.1 --port 9999
```

Run the visual script in another terminal:

```bash
rtk pnpm run visual:prototype
```

Expected: the script renders images into `.tmp/visual-regression/`. The metrics show large differences for at least `project-overview`, `project-queries`, `project-pages`, and `project-cwv`.

- [ ] **Step 6: Commit**

```bash
rtk git add package.json pnpm-lock.yaml scripts/visual/prototype-route-map.json scripts/visual/render-visual-comparison.mjs
rtk git commit -m "test: add prototype visual comparison guardrail"
```

---

### Task 2: Align App Shell And Navigation

**Files:**

- Modify: `app/assets/css/tailwind.css`
- Modify: `app/layouts/app.vue`
- Modify: `app/components/app/AppTopbar.vue`
- Modify: `app/components/app/AppSidebar.vue`

- [ ] **Step 1: Confirm shell geometry against prototype**

Open `Web-Prototype/dashboard.html` and copy these constants into implementation notes while editing:

```txt
topbar height: 56px
sidebar width: 240px
body background: #000000
surface: #141414
border: rgba(65, 65, 65, 0.8)
accent: #faff69
sidebar nav active: accent left border + rgba(250,255,105,0.08)
```

- [ ] **Step 2: Update global utility classes**

Extend `app/assets/css/tailwind.css` with prototype-specific reusable classes:

```css
@layer components {
  .prototype-screen {
    @apply min-h-[calc(100vh-56px)] bg-background text-foreground;
  }

  .prototype-content {
    @apply px-6 py-5;
  }

  .prototype-card {
    @apply rounded-md border border-border bg-card;
  }

  .prototype-table th {
    @apply border-b border-border px-4 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground;
  }

  .prototype-table td {
    @apply border-b border-border px-4 py-2 text-[13px];
  }
}
```

- [ ] **Step 3: Keep `app/layouts/app.vue` frame minimal**

Ensure `app/layouts/app.vue` contains no content padding on `<main>`. The page files own the spacing:

```vue
<main
  style="grid-area: main"
  class="min-h-[calc(100vh-56px)] overflow-y-auto bg-background"
>
  <slot />
</main>
```

- [ ] **Step 4: Update sidebar labels and hierarchy**

In `AppSidebar.vue`, replace the project nav with grouped prototype nav:

```ts
const projectNav = computed(() => [
  {
    group: "ÜBERBLICK",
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
    group: "ANALYSE",
    items: [
      {
        to: localePath(`${projectBase.value}/queries`),
        label: "Suchanfragen",
        icon: "lucide:search",
      },
      {
        to: localePath(`${projectBase.value}/pages`),
        label: "Seiten",
        icon: "lucide:file-text",
      },
      {
        to: localePath(`${projectBase.value}/sitemaps`),
        label: "Sitemaps",
        icon: "lucide:map",
      },
      {
        to: localePath(`${projectBase.value}/cwv`),
        label: "Core Web Vitals",
        icon: "lucide:gauge",
      },
    ],
  },
]);
```

For non-project pages, show `Properties` instead of `Dashboard`:

```ts
const globalNav = computed(() => [
  {
    to: localePath("/dashboard"),
    label: "Properties",
    icon: "lucide:panel-left",
    exact: true,
  },
]);
```

- [ ] **Step 5: Update topbar copy**

In `AppTopbar.vue`, change the logo text to `Search Console` for prototype fidelity and keep the project selector/breadcrumb compact:

```vue
<span
  class="text-sm font-bold tracking-tight text-foreground"
>Search Console</span>
```

For project pages, render the current project name in a compact bordered selector:

```vue
<span
  class="rounded-sm border border-border bg-card px-2 py-1 font-mono text-xs text-foreground"
>
  {{ currentProject?.name ?? currentProject?.domain }}
</span>
```

- [ ] **Step 6: Run typecheck**

```bash
rtk pnpm run typecheck
```

Expected: command exits 0.

- [ ] **Step 7: Commit**

```bash
rtk git add app/assets/css/tailwind.css app/layouts/app.vue app/components/app/AppTopbar.vue app/components/app/AppSidebar.vue
rtk git commit -m "style: align app shell with prototype navigation"
```

---

### Task 3: Add Shared Prototype Components And Formatters

**Files:**

- Create: `app/utils/prototype-format.ts`
- Create: `app/components/app/PrototypePageHeader.vue`
- Create: `app/components/app/PrototypeTabs.vue`
- Create: `app/components/app/PrototypeToolbar.vue`
- Modify: `app/components/app/MetricCard.vue`
- Create: `app/components/app/PrototypeDataTable.vue`
- Create: `app/components/app/PrototypeTrendChart.vue`
- Create: `app/components/app/PrototypeDistributionBar.vue`
- Modify: `app/components/app/CwvBadge.vue`

- [ ] **Step 1: Create formatting helpers**

Create `app/utils/prototype-format.ts`:

```ts
export function formatInt(value: number) {
  return new Intl.NumberFormat("de-DE").format(value);
}

export function formatCompact(value: number) {
  return new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 }).format(
    value,
  );
}

export function formatPct(value: number) {
  return `${new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  }).format(value)} %`;
}

export function formatPosition(value: number) {
  return new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value);
}

export function displayUrl(url: string) {
  return url.replace(/^https?:\/\//, "");
}
```

- [ ] **Step 2: Create page header component**

Create `PrototypePageHeader.vue` with props:

```ts
defineProps<{
  title: string;
  eyebrow?: string;
  crumbs?: Array<{ label: string; to?: string }>;
}>();
```

The template must match prototype density:

```vue
<header class="border-b border-border px-6 py-4">
  <nav v-if="crumbs?.length" class="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
    <template v-for="(crumb, index) in crumbs" :key="`${crumb.label}-${index}`">
      <NuxtLink v-if="crumb.to" :to="crumb.to" class="hover:text-primary">{{ crumb.label }}</NuxtLink>
      <span v-else class="text-foreground">{{ crumb.label }}</span>
      <Icon v-if="index < crumbs.length - 1" name="lucide:chevron-right" class="size-3" />
    </template>
  </nav>
  <p v-if="eyebrow" class="font-mono text-[11px] text-muted-foreground">{{ eyebrow }}</p>
  <h1 class="text-lg font-bold tracking-tight text-foreground">{{ title }}</h1>
</header>
```

- [ ] **Step 3: Create compact tab component**

Create `PrototypeTabs.vue`:

```ts
defineProps<{
  tabs: Array<{ label: string; to?: string; active?: boolean }>;
}>();
```

Render a 36px high bordered tab row. Active tab uses `border-primary text-primary`.

- [ ] **Step 4: Create toolbar component**

Create `PrototypeToolbar.vue` with slots:

```vue
<div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
  <div class="flex flex-wrap items-center gap-2">
    <slot name="filters" />
  </div>
  <div class="flex items-center gap-2">
    <slot name="actions" />
  </div>
</div>
```

- [ ] **Step 5: Update `MetricCard.vue`**

Change `MetricCard.vue` to match the prototype KPI cards: compact label, large mono value, colored delta line, no oversized card padding.

Use this public prop shape:

```ts
defineProps<{
  label: string;
  value: string | number;
  change?: string;
  tone?: "default" | "success" | "danger" | "warning";
}>();
```

- [ ] **Step 6: Create `PrototypeDataTable.vue`**

Create a table shell that accepts column definitions and rows:

```ts
defineProps<{
  columns: Array<{
    key: string;
    label: string;
    align?: "left" | "right" | "center";
  }>;
  rows: Array<Record<string, string | number>>;
}>();
```

Render dense table cells with `font-mono` for numeric values and `text-primary/90` for URL-like values.

- [ ] **Step 7: Create chart and distribution components**

Create `PrototypeTrendChart.vue` with a simple SVG polyline using a fixed 12-point default series.

Create `PrototypeDistributionBar.vue` with props:

```ts
defineProps<{
  good: number;
  needsImprovement: number;
  poor: number;
}>();
```

Render green/yellow/red segments using exact prototype status colors.

- [ ] **Step 8: Update `CwvBadge.vue`**

Ensure labels and tones match prototype language:

```ts
const labels = {
  good: "Gut",
  "needs-improvement": "Verbesserung nötig",
  poor: "Schlecht",
};
```

- [ ] **Step 9: Run typecheck**

```bash
rtk pnpm run typecheck
```

Expected: command exits 0.

- [ ] **Step 10: Commit**

```bash
rtk git add app/utils/prototype-format.ts app/components/app
rtk git commit -m "feat: add prototype screen primitives"
```

---

### Task 4: Port Properties Screen To `/dashboard`

**Files:**

- Modify: `app/pages/dashboard.vue`
- Modify: `app/components/app/PropertyCard.vue` or stop using it from this page

- [ ] **Step 1: Replace card grid with prototype table layout**

`app/pages/dashboard.vue` must render the structure from `Web-Prototype/projects.html`:

```vue
<div class="prototype-screen">
  <PrototypePageHeader title="Properties" />
  <section class="prototype-content">
    <div class="mb-4 flex items-center justify-between">
      <input class="w-80 rounded-sm border border-border bg-secondary px-3 py-2 text-sm" placeholder="Domain suchen" />
      <Button class="bg-primary text-primary-foreground">Property hinzufügen</Button>
    </div>
    <div class="prototype-card overflow-hidden">
      <table class="prototype-table w-full">
        <thead>
          <tr>
            <th>Domain</th>
            <th>Typ</th>
            <th>Status</th>
            <th class="text-right">Klicks (30 Tage)</th>
            <th class="text-right">Impressionen (30 Tage)</th>
            <th>Zuletzt gecrawlt</th>
            <th class="text-right">Aktion</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="project in projects" :key="project.id">
            <td class="font-mono text-foreground">{{ project.domain }}</td>
            <td>Domain</td>
            <td><span class="rounded-sm border border-success/25 bg-success/10 px-2 py-0.5 text-xs text-success">Verifiziert</span></td>
            <td class="text-right font-mono">{{ formatInt(project.clicks) }}</td>
            <td class="text-right font-mono">{{ formatInt(project.impressions) }}</td>
            <td class="font-mono text-muted-foreground">{{ project.verifiedAt }}</td>
            <td class="text-right"><NuxtLink :to="`/project/${project.id}`" class="text-primary">Öffnen</NuxtLink></td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</div>
```

- [ ] **Step 2: Use project rows from `useProjectData()`**

For each project row, show:

```txt
Domain: project.domain
Typ: Domain
Status: Verifiziert
Klicks (30 Tage): project.clicks
Impressionen (30 Tage): project.impressions
Zuletzt gecrawlt: project.verifiedAt formatted as YYYY-MM-DD until real crawl date exists
Action: Öffnen
```

- [ ] **Step 3: Check current target visually**

Run:

```bash
rtk pnpm run visual:prototype
```

Expected: `dashboard-metrics.json` changes substantially toward the prototype. Remaining differences should be data text, not screen architecture.

- [ ] **Step 4: Commit**

```bash
rtk git add app/pages/dashboard.vue app/components/app/PropertyCard.vue
rtk git commit -m "feat: port properties screen from prototype"
```

---

### Task 5: Port Performance Overview To `/project/[project]`

**Files:**

- Modify: `app/composables/useProjectData.ts`
- Modify: `app/pages/project/[project]/index.vue`

- [ ] **Step 1: Add derived performance summary**

In `useProjectData.ts`, expose a computed `performanceSummary` for project routes:

```ts
const performanceSummary = computed(() => {
  const current = project.value;
  return {
    clicks: current?.clicks ?? 0,
    impressions: current?.impressions ?? 0,
    ctr: current?.avgCtr ?? 0,
    position: current?.avgPosition ?? 0,
    clicksDelta: "+8,4 %",
    impressionsDelta: "+12,1 %",
    ctrDelta: "+0,8 %",
    positionDelta: "-1,2",
  };
});
```

Return `performanceSummary` from `useProjectData(projectId)`.

- [ ] **Step 2: Replace overview page with prototype Performance page**

`app/pages/project/[project]/index.vue` must map to `dashboard.html`, not the invented Top Queries/Top Pages overview.

Required top-level structure:

```vue
<div class="prototype-screen">
  <PrototypePageHeader title="Performance" :crumbs="crumbs" />
  <PrototypeTabs :tabs="performanceTabs" />
  <section class="prototype-content space-y-4">
    <PrototypeToolbar>
      <template #filters>
        <button class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs">Zeitraum: Letzte 3 Monate</button>
        <button class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs">Suchtyp: Web</button>
        <button class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs">Land: Alle Länder</button>
        <button class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs">Gerät: Alle Geräte</button>
      </template>
      <template #actions>
        <Button variant="outline">Daten exportieren</Button>
      </template>
    </PrototypeToolbar>
    <div class="grid grid-cols-4 gap-0 overflow-hidden rounded-md border border-border">
      <MetricCard label="Klicks" :value="formatInt(performanceSummary.clicks)" :change="performanceSummary.clicksDelta" tone="success" />
      <MetricCard label="Impressionen" :value="formatInt(performanceSummary.impressions)" :change="performanceSummary.impressionsDelta" tone="success" />
      <MetricCard label="CTR" :value="formatPct(performanceSummary.ctr)" :change="performanceSummary.ctrDelta" tone="success" />
      <MetricCard label="Ø Position" :value="formatPosition(performanceSummary.position)" :change="performanceSummary.positionDelta" tone="success" />
    </div>
    <PrototypeTrendChart />
    <div class="grid grid-cols-2 gap-4">
      <section class="prototype-card overflow-hidden">
        <div class="border-b border-border px-4 py-3 text-sm font-semibold">Top Suchanfragen</div>
        <PrototypeDataTable :columns="queryColumns" :rows="topQueryRows" />
      </section>
      <section class="prototype-card overflow-hidden">
        <div class="border-b border-border px-4 py-3 text-sm font-semibold">Top Seiten</div>
        <PrototypeDataTable :columns="pageColumns" :rows="topPageRows" />
      </section>
    </div>
  </section>
</div>
```

- [ ] **Step 3: Restore prototype tabs**

Use labels from the prototype:

```ts
const performanceTabs = [
  { label: "Übersicht", to: `/project/${projectId}`, active: true },
  { label: "Suchanfragen", to: `/project/${projectId}/queries` },
  { label: "Seiten", to: `/project/${projectId}/pages` },
  { label: "Geräte" },
  { label: "Länder" },
];
```

- [ ] **Step 4: Run checks**

```bash
rtk pnpm run typecheck
rtk pnpm run visual:prototype
```

Expected: `project-overview` now has Performance heading, filters, tabs, KPI strip, chart, and lower content matching prototype composition.

- [ ] **Step 5: Commit**

```bash
rtk git add app/composables/useProjectData.ts app/pages/project/[project]/index.vue
rtk git commit -m "feat: port performance overview from prototype"
```

---

### Task 6: Port Queries Screen

**Files:**

- Modify: `app/pages/project/[project]/queries.vue`

- [ ] **Step 1: Add prototype header, tabs, KPI strip, and toolbar**

Replace the current bare header and table with the `queries.html` structure:

```vue
<div class="prototype-screen">
  <PrototypePageHeader title="Suchanfragen" :crumbs="crumbs" />
  <PrototypeTabs :tabs="performanceTabsWithQueriesActive" />
  <section class="prototype-content space-y-4">
    <div class="grid grid-cols-4 gap-0 overflow-hidden rounded-md border border-border">
      <MetricCard label="Klicks" :value="formatInt(performanceSummary.clicks)" :change="performanceSummary.clicksDelta" tone="success" />
      <MetricCard label="Impressionen" :value="formatInt(performanceSummary.impressions)" :change="performanceSummary.impressionsDelta" tone="success" />
      <MetricCard label="CTR" :value="formatPct(performanceSummary.ctr)" :change="performanceSummary.ctrDelta" tone="success" />
      <MetricCard label="Ø Position" :value="formatPosition(performanceSummary.position)" :change="performanceSummary.positionDelta" tone="success" />
    </div>
    <PrototypeToolbar>
      <template #filters>
        <button class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs">Zeitraum: Letzte 3 Monate</button>
        <button class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs">Gerät: Alle Geräte</button>
        <button class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs">Land: Alle Länder</button>
        <button class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs">Suchtyp: Web</button>
        <input v-model="search" class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs" placeholder="Suchanfrage filtern" />
      </template>
      <template #actions>
        <Button variant="outline">Export</Button>
        <Button variant="outline">Spalten</Button>
      </template>
    </PrototypeToolbar>
    <div class="prototype-card overflow-hidden">
      <table class="prototype-table w-full">
        <thead>
          <tr>
            <th>Suchanfrage</th>
            <th class="text-right">Klicks</th>
            <th class="text-right">Impressionen</th>
            <th class="text-right">CTR</th>
            <th class="text-right">Ø Position</th>
            <th class="text-right">Trend</th>
            <th class="text-right">Seiten</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="q in filtered" :key="q.query">
            <td class="font-mono">{{ q.query }}</td>
            <td class="text-right font-mono">{{ q.clicks }}</td>
            <td class="text-right font-mono text-muted-foreground">{{ formatInt(q.impressions) }}</td>
            <td class="text-right font-mono">{{ formatPct(q.ctr) }}</td>
            <td class="text-right font-mono">{{ formatPosition(q.position) }}</td>
            <td class="text-right font-mono text-success">{{ q.change >= 0 ? "+" : "" }}{{ q.change }}</td>
            <td class="text-right text-primary">Kontext</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</div>
```

- [ ] **Step 2: Match table columns**

Use these visible columns in this order:

```txt
Suchanfrage
Klicks
Impressionen
CTR
Ø Position
Trend
Seiten
```

Use `queries.value` for row data. Use existing `q.change` for the trend column.

- [ ] **Step 3: Preserve filter behavior**

Keep the current `search` ref and `filtered` computed, but style the input like the prototype toolbar search.

- [ ] **Step 4: Run checks**

```bash
rtk pnpm run typecheck
rtk pnpm run visual:prototype
```

Expected: `project-queries` matches the prototype composition: no bare top header, no single plain table without tabs/KPIs/toolbar.

- [ ] **Step 5: Commit**

```bash
rtk git add app/pages/project/[project]/queries.vue
rtk git commit -m "feat: port queries screen from prototype"
```

---

### Task 7: Port Pages Screen

**Files:**

- Modify: `app/pages/project/[project]/pages/index.vue`

- [ ] **Step 1: Add prototype screen structure**

Use the same header/tabs/KPI/toolbar shape as Task 6, with Pages active.

- [ ] **Step 2: Match table columns**

Use columns from `pages.html`:

```txt
Seite
Klicks
Impressionen
CTR
Ø Position
Core Web Vitals
Trend
Keywords
```

Use `pages.value` for rows. Generate CWV status with a deterministic helper until backend page-level CWV status exists:

```ts
function cwvStatusForIndex(index: number): CwvStatus {
  return index % 7 === 0
    ? "poor"
    : index % 3 === 0
      ? "needs-improvement"
      : "good";
}
```

- [ ] **Step 3: Preserve page click navigation**

Rows still navigate to:

```ts
`/project/${projectId}/pages/${encodeURIComponent(p.url)}`;
```

- [ ] **Step 4: Run checks**

```bash
rtk pnpm run typecheck
rtk pnpm run visual:prototype
```

Expected: `project-pages` shows the prototype KPI strip and rich table, not the current plain URL table.

- [ ] **Step 5: Commit**

```bash
rtk git add app/pages/project/[project]/pages/index.vue
rtk git commit -m "feat: port pages screen from prototype"
```

---

### Task 8: Port Sitemaps Screen

**Files:**

- Modify: `app/pages/project/[project]/sitemaps.vue`

- [ ] **Step 1: Add prototype submit panel**

At the top of the page content, add the `sitemaps.html` submit card:

```vue
<div class="prototype-card p-4">
  <div class="mb-3 flex items-center justify-between">
    <h2 class="text-sm font-semibold">Sitemap einreichen</h2>
    <Button size="sm" variant="outline">Schließen</Button>
  </div>
  <label class="mb-1 block text-[11px] uppercase tracking-wider text-muted-foreground">Sitemap-URL</label>
  <div class="flex gap-2">
    <input class="flex-1 rounded-sm border border-border bg-secondary px-3 py-2 font-mono text-sm" value="https://www.50mm-freunde.de/" />
    <Button class="bg-primary text-primary-foreground">Einreichen</Button>
  </div>
</div>
```

- [ ] **Step 2: Match table columns and actions**

Use columns:

```txt
Sitemap
Typ
Eingereicht
Zuletzt gelesen
Entdeckte URLs
Status
Aktion
```

Map existing sitemap rows to these values. Use `Typ: Sitemap`, `Aktion: Neu abrufen`.

- [ ] **Step 3: Run checks**

```bash
rtk pnpm run typecheck
rtk pnpm run visual:prototype
```

Expected: `project-sitemaps` has the submit panel and richer table from the prototype.

- [ ] **Step 4: Commit**

```bash
rtk git add app/pages/project/[project]/sitemaps.vue
rtk git commit -m "feat: port sitemaps screen from prototype"
```

---

### Task 9: Port Core Web Vitals Screen

**Files:**

- Modify: `app/pages/project/[project]/cwv.vue`

- [ ] **Step 1: Replace summary with prototype CWV layout**

Use this structure:

```vue
<div class="prototype-screen">
  <PrototypePageHeader title="Core Web Vitals" :crumbs="crumbs" />
  <PrototypeTabs :tabs="cwvTabs" />
  <section class="prototype-content space-y-4">
    <div class="rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-xs text-warning">
      Daten werden monatlich aktualisiert (eigenes CWV-Scraping) · Letzte Aktualisierung: 01. Mai 2026
    </div>
    <div class="grid grid-cols-3 gap-4">
      <section class="prototype-card p-4">
        <p class="text-[11px] uppercase tracking-wider text-muted-foreground">LCP</p>
        <p class="mt-2 font-mono text-3xl font-bold">{{ averageLcp }}s</p>
        <PrototypeDistributionBar v-bind="lcpDistribution" />
      </section>
      <section class="prototype-card p-4">
        <p class="text-[11px] uppercase tracking-wider text-muted-foreground">INP</p>
        <p class="mt-2 font-mono text-3xl font-bold">{{ averageInp }}ms</p>
        <PrototypeDistributionBar v-bind="inpDistribution" />
      </section>
      <section class="prototype-card p-4">
        <p class="text-[11px] uppercase tracking-wider text-muted-foreground">CLS</p>
        <p class="mt-2 font-mono text-3xl font-bold">{{ averageCls }}</p>
        <PrototypeDistributionBar v-bind="clsDistribution" />
      </section>
    </div>
    <div class="prototype-card">
      <div class="border-b border-border px-4 py-3 text-sm font-semibold">URL-Status nach Core Web Vitals</div>
      <PrototypeDataTable :columns="cwvColumns" :rows="cwvRows" />
    </div>
  </section>
</div>
```

- [ ] **Step 2: Compute CWV metric averages and distributions**

Keep the existing average logic, and add distribution counts:

```ts
function countStatus(metric: "lcpStatus" | "inpStatus" | "clsStatus") {
  return {
    good: cwvData.value.filter((row) => row[metric] === "good").length,
    needsImprovement: cwvData.value.filter(
      (row) => row[metric] === "needs-improvement",
    ).length,
    poor: cwvData.value.filter((row) => row[metric] === "poor").length,
  };
}
```

- [ ] **Step 3: Match table columns**

Use columns:

```txt
URL
LCP
Status
INP
Status
CLS
Status
Gerät
```

Use `Gerät: Mobil` for now, matching the visible prototype focus.

- [ ] **Step 4: Run checks**

```bash
rtk pnpm run typecheck
rtk pnpm run visual:prototype
```

Expected: `project-cwv` shows prototype warning banner, tabs, rich metric cards, distribution bars, and status table.

- [ ] **Step 5: Commit**

```bash
rtk git add app/pages/project/[project]/cwv.vue
rtk git commit -m "feat: port core web vitals screen from prototype"
```

---

### Task 10: Port Detail Screens

**Files:**

- Modify: `app/pages/project/[project]/keywords/[query].vue`
- Modify: `app/pages/project/[project]/pages/[slug].vue`

- [ ] **Step 1: Port keyword detail from `keyword-detail.html`**

Replace the current simplified keyword detail with:

```txt
breadcrumb: Performance > Suchanfragen > selected query
back button: Zurück
KPI grid: performance row plus page coverage row
main content: trend card, ranking pages table, related query context
```

Use existing `queries` and `pages` data. The selected query comes from `route.params.query`.

- [ ] **Step 2: Port page detail from `page-detail.html`**

Replace current simplified page detail with:

```txt
breadcrumb: Performance > Seiten > selected URL
back button: Zurück
KPI grid: performance row plus query coverage row
main content: trend card, Core Web Vitals card, top queries table
```

Use existing `pages`, `queries`, and `cwvData`.

- [ ] **Step 3: Run checks**

```bash
rtk pnpm run typecheck
```

Expected: command exits 0.

- [ ] **Step 4: Manually render detail routes**

Run Nuxt and open:

```txt
http://localhost:9999/project/rankheld-com/keywords/rankheld%20seo%20dashboard
http://localhost:9999/project/rankheld-com/pages/https%3A%2F%2Frankheld.com%2F
```

Expected: both detail pages use the same prototype chrome, KPI strips, dense cards, and table treatment.

- [ ] **Step 5: Commit**

```bash
rtk git add app/pages/project/[project]/keywords/[query].vue app/pages/project/[project]/pages/[slug].vue
rtk git commit -m "feat: port detail screens from prototype"
```

---

### Task 11: Check Login And Register Screens

**Files:**

- Modify: `app/pages/login.vue`
- Modify: `app/pages/register.vue`

- [ ] **Step 1: Compare against prototype auth screens**

Render:

```txt
Web-Prototype/login.html
Web-Prototype/register.html
```

Then compare with:

```txt
http://localhost:9999/login
http://localhost:9999/register
```

- [ ] **Step 2: Align auth card geometry if needed**

The Nuxt auth screens should preserve:

```txt
black full-page background
centered card
Search Console/rankheld logo mark
compact inputs
accent yellow primary button
4px to 8px radii
prototype copy and spacing
```

- [ ] **Step 3: Run checks**

```bash
rtk pnpm run typecheck
```

Expected: command exits 0.

- [ ] **Step 4: Commit**

```bash
rtk git add app/pages/login.vue app/pages/register.vue
rtk git commit -m "style: align auth screens with prototype"
```

---

### Task 12: Final Visual Verification And Cleanup

**Files:**

- Modify only files required by preceding fixes
- Generated, untracked: `.tmp/visual-regression/*`
- Generated, optional tracked only if requested: `screenshots/*.png`

- [ ] **Step 1: Run typecheck**

```bash
rtk pnpm run typecheck
```

Expected: command exits 0.

- [ ] **Step 2: Run production build**

```bash
rtk pnpm run build
```

Expected: command exits 0.

- [ ] **Step 3: Run visual comparison**

Start app:

```bash
rtk pnpm dev --host 127.0.0.1 --port 9999
```

Run:

```bash
rtk pnpm run visual:prototype
```

Expected:

```txt
.tmp/visual-regression/dashboard-prototype.png
.tmp/visual-regression/dashboard-app.png
.tmp/visual-regression/project-overview-prototype.png
.tmp/visual-regression/project-overview-app.png
.tmp/visual-regression/project-queries-prototype.png
.tmp/visual-regression/project-queries-app.png
.tmp/visual-regression/project-pages-prototype.png
.tmp/visual-regression/project-pages-app.png
.tmp/visual-regression/project-sitemaps-prototype.png
.tmp/visual-regression/project-sitemaps-app.png
.tmp/visual-regression/project-cwv-prototype.png
.tmp/visual-regression/project-cwv-app.png
```

Review the pairs visually. Accept only differences caused by live data values, authenticated-user initials, or URL/project naming. Reject differences in major screen structure, topbar/sidebar geometry, spacing, missing tabs, missing KPI strips, missing charts, missing submit panels, or table density.

- [ ] **Step 4: Regenerate user-facing screenshots**

If the repo expects `screenshots/*.png` as current outputs, regenerate them from the Nuxt app after visual approval:

```bash
rtk mkdir -p screenshots
```

Use the same viewport map from `scripts/visual/prototype-route-map.json`.

- [ ] **Step 5: Check git diff**

```bash
rtk git status --short
rtk git diff --stat
```

Expected: only files in this plan are modified, plus generated screenshots if intentionally refreshed.

- [ ] **Step 6: Final commit**

```bash
rtk git add app package.json pnpm-lock.yaml scripts/visual screenshots
rtk git commit -m "feat: match app screens to web prototype"
```

---

## Implementation Notes

- Do not paste the prototype HTML wholesale into Vue files. Port the screen structure and styling into Vue components so data stays reactive and routes remain maintainable.
- Do not rename routes unless the user explicitly approves a route migration. Route stability matters less than visual labels; `/dashboard` can display `Properties`.
- Do not remove backend/API work. Keep `useProjectData()` as the data boundary and derive missing UI-only values locally.
- Do not chase exact text content where live backend data differs. Chase geometry, hierarchy, density, and interaction affordances.
- When a prototype screen has an interactive control without backend support, render the control visibly and keep it inert or local-only. Examples: device/country tabs, date-range filter, export/spalten buttons.
- Keep unrelated admin/backend/auth changes out of the port unless a screen appears in `Web-Prototype`.

## Self-Review

- Spec coverage: every `Web-Prototype` product screen in the manifest is mapped to an existing Nuxt route or listed for auth/detail follow-up.
- Placeholder scan: no unresolved placeholder terms or incomplete task instructions remain.
- Type consistency: route names use existing Nuxt route files; shared component names are introduced before pages depend on them.
- Scope check: this is a visual fidelity recovery plan. It does not redesign backend APIs, auth, or admin surfaces beyond visible prototype needs.
