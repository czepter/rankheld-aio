# Rankheld — Nuxt + shadcn Web-Prototype Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the entire Nuxt app visually to match the Web-Prototype dark design and add all SEO-tool screens with dummy data.

**Architecture:** Dark-only theme via Tailwind v4 CSS variable overrides; new `app.vue` layout with 240px sidebar + 56px topbar grid; all SEO routes nested under `/project/[project]/`; static TypeScript dummy data in `app/data/`.

**Tech Stack:** Nuxt 4, Vue 3, Tailwind v4, shadcn-nuxt, Better Auth, @nuxt/icon (lucide), @nuxtjs/i18n, TanStack Table v8

---

## File Map

| Action | Path                                               | Responsibility                                 |
| ------ | -------------------------------------------------- | ---------------------------------------------- |
| Modify | `app/assets/css/tailwind.css`                      | Replace all color tokens with prototype values |
| Modify | `nuxt.config.ts`                                   | Add Inconsolata font, force dark colorMode     |
| Create | `app/layouts/app.vue`                              | 240px sidebar + 56px topbar shell              |
| Create | `app/components/app/AppTopbar.vue`                 | 56px topbar: logo, project breadcrumb, avatar  |
| Create | `app/components/app/AppSidebar.vue`                | 240px left nav with project-aware items        |
| Create | `app/components/app/MetricCard.vue`                | KPI card: value, label, change badge           |
| Create | `app/components/app/PropertyCard.vue`              | Project card for /dashboard list               |
| Create | `app/components/app/CwvBadge.vue`                  | Good/Needs Improvement/Poor badge              |
| Create | `app/data/projects.ts`                             | 4 dummy projects                               |
| Create | `app/data/queries.ts`                              | 25 dummy queries                               |
| Create | `app/data/pages.ts`                                | 25 dummy pages                                 |
| Create | `app/data/cwv.ts`                                  | CWV data per URL                               |
| Create | `app/data/sitemaps.ts`                             | 4 dummy sitemaps                               |
| Create | `app/composables/useProjectData.ts`                | Returns project-scoped data by id              |
| Create | `app/layouts/auth.vue`                             | Centered dark card auth shell                  |
| Modify | `app/pages/login.vue`                              | Use auth layout, restyle                       |
| Modify | `app/pages/register.vue`                           | Use auth layout, restyle                       |
| Modify | `app/pages/forgot-password.vue`                    | Use auth layout, restyle                       |
| Modify | `app/pages/reset-password.vue`                     | Use auth layout, restyle                       |
| Modify | `app/pages/verify-email.vue`                       | Use auth layout, restyle                       |
| Modify | `app/pages/account/index.vue`                      | Use app layout, restyle                        |
| Modify | `app/layouts/admin.vue`                            | Use new dark theme                             |
| Modify | `app/components/admin/AdminSidebar.vue`            | Restyle to prototype nav style                 |
| Modify | `app/pages/admin/index.vue`                        | Restyle KPI cards                              |
| Modify | `app/pages/index.vue`                              | Redirect authenticated → /dashboard            |
| Create | `app/pages/dashboard.vue`                          | Projects list (app layout)                     |
| Create | `app/pages/project/[project]/index.vue`            | KPI grid overview                              |
| Create | `app/pages/project/[project]/queries.vue`          | Queries data table                             |
| Create | `app/pages/project/[project]/pages/index.vue`      | Pages data table                               |
| Create | `app/pages/project/[project]/pages/[slug].vue`     | Page detail                                    |
| Create | `app/pages/project/[project]/keywords/[query].vue` | Keyword detail                                 |
| Create | `app/pages/project/[project]/cwv.vue`              | Core Web Vitals                                |
| Create | `app/pages/project/[project]/sitemaps.vue`         | Sitemaps management                            |

---

## Task 1: Design tokens + config

**Files:**

- Modify: `app/assets/css/tailwind.css`
- Modify: `nuxt.config.ts`

- [ ] **Step 1: Replace tailwind.css with prototype dark tokens**

Replace the entire content of `app/assets/css/tailwind.css`:

```css
@import "tw-animate-css";
@import "tailwindcss";

@theme inline {
  --font-heading: var(--font-sans);
  --color-sidebar-ring: var(--sidebar-ring);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar: var(--sidebar);
  --color-ring: var(--ring);
  --color-input: var(--input);
  --color-border: var(--border);
  --color-destructive: var(--destructive);
  --color-accent-foreground: var(--accent-foreground);
  --color-accent: var(--accent);
  --color-muted-foreground: var(--muted-foreground);
  --color-muted: var(--muted);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-secondary: var(--secondary);
  --color-primary-foreground: var(--primary-foreground);
  --color-primary: var(--primary);
  --color-popover-foreground: var(--popover-foreground);
  --color-popover: var(--popover);
  --color-card-foreground: var(--card-foreground);
  --color-card: var(--card);
  --color-foreground: var(--foreground);
  --color-background: var(--background);
  --radius-sm: calc(var(--radius) - 4px);
  --radius-md: calc(var(--radius) - 2px);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) + 4px);
  /* semantic status colors */
  --color-success: var(--success);
  --color-success-foreground: var(--success-foreground);
  --color-warning: var(--warning);
  --color-warning-foreground: var(--warning-foreground);
}

:root {
  --radius: 0.5rem;
  /* core */
  --background: #000000;
  --foreground: #ffffff;
  /* card / surface */
  --card: #141414;
  --card-foreground: #ffffff;
  /* popover */
  --popover: #141414;
  --popover-foreground: #ffffff;
  /* primary = accent yellow */
  --primary: #faff69;
  --primary-foreground: #151515;
  /* secondary = surface-2 */
  --secondary: #1e1e1e;
  --secondary-foreground: #ffffff;
  /* muted */
  --muted: #1e1e1e;
  --muted-foreground: #a0a0a0;
  /* accent (same as primary for shadcn components) */
  --accent: #faff69;
  --accent-foreground: #151515;
  /* destructive */
  --destructive: #f87171;
  /* borders & inputs */
  --border: rgb(65 65 65 / 0.8);
  --input: #414141;
  --ring: #faff69;
  /* semantic */
  --success: #4ade80;
  --success-foreground: #052e16;
  --warning: #fbbf24;
  --warning-foreground: #451a03;
  /* sidebar */
  --sidebar: #000000;
  --sidebar-foreground: #ffffff;
  --sidebar-primary: #faff69;
  --sidebar-primary-foreground: #151515;
  --sidebar-accent: rgb(250 255 105 / 0.08);
  --sidebar-accent-foreground: #faff69;
  --sidebar-border: rgb(65 65 65 / 0.8);
  --sidebar-ring: #faff69;
}

@layer base {
  * {
    @apply border-border outline-ring/50;
  }
  body {
    @apply bg-background text-foreground;
    font-family:
      "Inter",
      system-ui,
      -apple-system,
      sans-serif;
    font-size: 14px;
    -webkit-font-smoothing: antialiased;
  }
}
```

- [ ] **Step 2: Update nuxt.config.ts — add Inconsolata font + force dark mode**

Add `Inconsolata` to the fonts array and add a `colorMode` key. Find the fonts section in `nuxt.config.ts` and replace it, and add colorMode after it:

```ts
fonts: {
  families: [
    { weights: [400, 500, 600], name: "Inter", global: true },
    { weights: [400, 700], name: "Inconsolata", global: true },
  ],
},
colorMode: {
  preference: "dark",
  fallback: "dark",
  classSuffix: "",
},
```

- [ ] **Step 3: Commit**

```bash
git add app/assets/css/tailwind.css nuxt.config.ts
git commit -m "style: apply prototype dark design tokens"
```

---

## Task 2: App layout shell

**Files:**

- Create: `app/layouts/app.vue`

- [ ] **Step 1: Create `app/layouts/app.vue`**

```vue
<template>
  <div
    class="min-h-screen grid"
    style="grid-template-columns: 240px 1fr; grid-template-rows: 56px 1fr; grid-template-areas: 'topbar topbar' 'sidebar main';"
  >
    <AppTopbar style="grid-area: topbar;" />
    <AppSidebar style="grid-area: sidebar;" />
    <main
      style="grid-area: main;"
      class="overflow-y-auto min-h-[calc(100vh-56px)]"
    >
      <slot />
    </main>
  </div>
</template>
```

- [ ] **Step 2: Commit**

```bash
git add app/layouts/app.vue
git commit -m "feat: add app layout shell (sidebar + topbar grid)"
```

---

## Task 3: AppTopbar component

**Files:**

- Create: `app/components/app/AppTopbar.vue`

- [ ] **Step 1: Create `app/components/app/AppTopbar.vue`**

```vue
<script setup lang="ts">
import { projects } from "~/data/projects";

const route = useRoute();
const localePath = useLocalePath();
const { user, signOut } = useAuth();
const router = useRouter();

const projectId = computed(() => route.params.project as string | undefined);
const currentProject = computed(() =>
  projectId.value ? projects.find((p) => p.id === projectId.value) : null,
);

const onSignOut = async () => {
  await signOut();
  await router.push(localePath("/login"));
};

const initials = computed(() => {
  const name = user.value?.name ?? user.value?.email ?? "?";
  return name.slice(0, 2).toUpperCase();
});
</script>

<template>
  <header
    class="sticky top-0 z-50 flex items-center gap-3 px-5 border-b border-border bg-background"
    style="height: 56px;"
  >
    <!-- Logo -->
    <NuxtLink
      :to="localePath('/dashboard')"
      class="flex items-center gap-2 shrink-0 no-underline"
    >
      <span
        class="flex items-center justify-center rounded-sm bg-primary text-primary-foreground"
        style="width:28px;height:28px;"
      >
        <Icon name="lucide:bar-chart-2" class="size-4" />
      </span>
      <span class="text-sm font-bold tracking-tight text-foreground"
        >rankheld</span
      >
    </NuxtLink>

    <!-- Separator + project breadcrumb -->
    <template v-if="currentProject">
      <span class="w-px h-4.5 bg-border shrink-0" />
      <span class="flex items-center gap-1.5 text-sm text-muted-foreground">
        <NuxtLink
          :to="localePath('/dashboard')"
          class="hover:text-primary transition-colors"
        >
          Projects
        </NuxtLink>
        <Icon name="lucide:chevron-right" class="size-3.5" />
        <span class="flex items-center gap-1.5 text-foreground font-medium">
          <span class="size-1.5 rounded-full bg-primary inline-block" />
          {{ currentProject.name }}
        </span>
      </span>
    </template>

    <!-- Spacer -->
    <span class="flex-1" />

    <!-- Right section -->
    <div class="flex items-center gap-2">
      <NuxtLink :to="localePath('/account')">
        <button
          class="size-8 rounded-full bg-card border border-border flex items-center justify-center text-[11px] font-bold text-muted-foreground hover:border-primary hover:text-primary transition-colors"
        >
          {{ initials }}
        </button>
      </NuxtLink>
    </div>
  </header>
</template>
```

- [ ] **Step 2: Commit**

```bash
git add app/components/app/AppTopbar.vue
git commit -m "feat: add AppTopbar component"
```

---

## Task 4: AppSidebar component

**Files:**

- Create: `app/components/app/AppSidebar.vue`

- [ ] **Step 1: Create `app/components/app/AppSidebar.vue`**

```vue
<script setup lang="ts">
const route = useRoute();
const localePath = useLocalePath();
const { isAdmin } = useAuth();

const projectId = computed(() => route.params.project as string | undefined);

const inProject = computed(() => !!projectId.value);

const projectBase = computed(() => `/project/${projectId.value}`);

const projectNav = computed(() => [
  {
    to: localePath(projectBase.value),
    label: "Overview",
    icon: "lucide:layout-dashboard",
    exact: true,
  },
  {
    to: localePath(`${projectBase.value}/queries`),
    label: "Queries",
    icon: "lucide:search",
  },
  {
    to: localePath(`${projectBase.value}/pages`),
    label: "Pages",
    icon: "lucide:file-text",
  },
  {
    to: localePath(`${projectBase.value}/cwv`),
    label: "Core Web Vitals",
    icon: "lucide:gauge",
  },
  {
    to: localePath(`${projectBase.value}/sitemaps`),
    label: "Sitemaps",
    icon: "lucide:map",
  },
]);

const globalNav = computed(() => [
  {
    to: localePath("/dashboard"),
    label: "Dashboard",
    icon: "lucide:layout-grid",
    exact: true,
  },
]);

const bottomNav = computed(() => {
  const items = [
    { to: localePath("/account"), label: "Settings", icon: "lucide:settings" },
  ];
  if (isAdmin.value) {
    items.push({
      to: localePath("/admin"),
      label: "Admin",
      icon: "lucide:shield",
    });
  }
  return items;
});

const isActive = (to: string, exact?: boolean) =>
  exact ? route.path === to : route.path.startsWith(to);
</script>

<template>
  <aside
    class="border-r border-border bg-background flex flex-col py-3 overflow-y-auto"
    style="position: sticky; top: 56px; height: calc(100vh - 56px); width: 240px;"
  >
    <!-- Project nav or global nav -->
    <nav class="flex-1 flex flex-col">
      <template v-if="inProject">
        <p
          class="px-4 pt-2 pb-1 text-[10px] font-bold tracking-widest uppercase text-muted-foreground opacity-60"
        >
          Projekt
        </p>
        <NuxtLink
          v-for="item in projectNav"
          :key="item.to"
          :to="item.to"
          :class="[
            'flex items-center gap-2.5 px-4 py-2 text-[13px] font-medium transition-colors border-l-2',
            isActive(item.to, item.exact)
              ? 'border-primary text-primary bg-[rgb(250_255_105/0.08)]'
              : 'border-transparent text-muted-foreground hover:bg-card hover:text-foreground',
          ]"
        >
          <Icon
            :name="item.icon"
            class="size-4 shrink-0"
            :class="
              isActive(item.to, item.exact)
                ? 'opacity-100 text-primary'
                : 'opacity-60'
            "
          />
          {{ item.label }}
        </NuxtLink>
      </template>
      <template v-else>
        <NuxtLink
          v-for="item in globalNav"
          :key="item.to"
          :to="item.to"
          :class="[
            'flex items-center gap-2.5 px-4 py-2 text-[13px] font-medium transition-colors border-l-2',
            isActive(item.to, item.exact)
              ? 'border-primary text-primary bg-[rgb(250_255_105/0.08)]'
              : 'border-transparent text-muted-foreground hover:bg-card hover:text-foreground',
          ]"
        >
          <Icon
            :name="item.icon"
            class="size-4 shrink-0"
            :class="
              isActive(item.to, item.exact)
                ? 'opacity-100 text-primary'
                : 'opacity-60'
            "
          />
          {{ item.label }}
        </NuxtLink>
      </template>
    </nav>

    <!-- Divider + bottom nav -->
    <div class="border-t border-border pt-2 mt-2">
      <NuxtLink
        v-for="item in bottomNav"
        :key="item.to"
        :to="item.to"
        :class="[
          'flex items-center gap-2.5 px-4 py-2 text-[13px] font-medium transition-colors border-l-2',
          isActive(item.to)
            ? 'border-primary text-primary bg-[rgb(250_255_105/0.08)]'
            : 'border-transparent text-muted-foreground hover:bg-card hover:text-foreground',
        ]"
      >
        <Icon :name="item.icon" class="size-4 shrink-0 opacity-60" />
        {{ item.label }}
      </NuxtLink>
    </div>
  </aside>
</template>
```

- [ ] **Step 2: Commit**

```bash
git add app/components/app/AppSidebar.vue
git commit -m "feat: add AppSidebar component with project-aware navigation"
```

---

## Task 5: Shared SEO components

**Files:**

- Create: `app/components/app/MetricCard.vue`
- Create: `app/components/app/PropertyCard.vue`
- Create: `app/components/app/CwvBadge.vue`

- [ ] **Step 1: Create `app/components/app/MetricCard.vue`**

```vue
<script setup lang="ts">
defineProps<{
  label: string;
  value: string | number;
  change?: number;
  unit?: string;
}>();
</script>

<template>
  <div class="border border-border rounded-md bg-card p-5 flex flex-col gap-3">
    <p
      class="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground opacity-70"
    >
      {{ label }}
    </p>
    <p class="text-2xl font-bold tracking-tight text-foreground font-mono">
      {{ value
      }}<span
        v-if="unit"
        class="text-sm font-normal text-muted-foreground ml-1"
        >{{ unit }}</span
      >
    </p>
    <div v-if="change !== undefined" class="flex items-center gap-1 text-xs">
      <Icon
        :name="change >= 0 ? 'lucide:trending-up' : 'lucide:trending-down'"
        class="size-3.5"
        :class="change >= 0 ? 'text-success' : 'text-destructive'"
      />
      <span :class="change >= 0 ? 'text-success' : 'text-destructive'">
        {{ change >= 0 ? "+" : "" }}{{ change }}
      </span>
    </div>
  </div>
</template>
```

- [ ] **Step 2: Create `app/components/app/PropertyCard.vue`**

```vue
<script setup lang="ts">
import type { Project } from "~/data/projects";

defineProps<{ project: Project }>();
</script>

<template>
  <NuxtLink
    :to="`/project/${project.id}`"
    class="block border border-border rounded-md bg-card p-5 hover:border-primary transition-colors group"
  >
    <div class="flex items-start justify-between gap-3 mb-4">
      <div class="flex items-center gap-2">
        <span class="size-2 rounded-full bg-primary shrink-0" />
        <span
          class="text-sm font-semibold text-foreground font-mono group-hover:text-primary transition-colors"
        >
          {{ project.domain }}
        </span>
      </div>
      <Icon
        name="lucide:arrow-up-right"
        class="size-4 text-muted-foreground group-hover:text-primary transition-colors"
      />
    </div>
    <div class="grid grid-cols-2 gap-3">
      <div>
        <p
          class="text-[11px] text-muted-foreground uppercase tracking-wider mb-1"
        >
          Clicks
        </p>
        <p class="text-lg font-bold font-mono">
          {{ project.clicks.toLocaleString("de-DE") }}
        </p>
      </div>
      <div>
        <p
          class="text-[11px] text-muted-foreground uppercase tracking-wider mb-1"
        >
          Impressions
        </p>
        <p class="text-lg font-bold font-mono">
          {{ project.impressions.toLocaleString("de-DE") }}
        </p>
      </div>
      <div>
        <p
          class="text-[11px] text-muted-foreground uppercase tracking-wider mb-1"
        >
          Ø Position
        </p>
        <p class="text-lg font-bold font-mono">{{ project.avgPosition }}</p>
      </div>
      <div>
        <p
          class="text-[11px] text-muted-foreground uppercase tracking-wider mb-1"
        >
          CTR
        </p>
        <p class="text-lg font-bold font-mono">{{ project.avgCtr }}%</p>
      </div>
    </div>
  </NuxtLink>
</template>
```

- [ ] **Step 3: Create `app/components/app/CwvBadge.vue`**

```vue
<script setup lang="ts">
defineProps<{ status: "good" | "needs-improvement" | "poor" }>();

const config = {
  good: {
    label: "Good",
    classes:
      "text-success bg-[rgba(74,222,128,0.1)] border-[rgba(74,222,128,0.25)]",
  },
  "needs-improvement": {
    label: "Needs Improvement",
    classes:
      "text-warning bg-[rgba(251,191,36,0.1)] border-[rgba(251,191,36,0.25)]",
  },
  poor: {
    label: "Poor",
    classes:
      "text-destructive bg-[rgba(248,113,113,0.1)] border-[rgba(248,113,113,0.25)]",
  },
};
</script>

<template>
  <span
    :class="[
      'inline-flex items-center px-2 py-0.5 rounded-sm border text-xs font-medium',
      config[status].classes,
    ]"
  >
    {{ config[status].label }}
  </span>
</template>
```

- [ ] **Step 4: Commit**

```bash
git add app/components/app/
git commit -m "feat: add MetricCard, PropertyCard, CwvBadge components"
```

---

## Task 6: Dummy data + composable

**Files:**

- Create: `app/data/projects.ts`
- Create: `app/data/queries.ts`
- Create: `app/data/pages.ts`
- Create: `app/data/cwv.ts`
- Create: `app/data/sitemaps.ts`
- Create: `app/composables/useProjectData.ts`

- [ ] **Step 1: Create `app/data/projects.ts`**

```typescript
export interface Project {
  id: string;
  name: string;
  domain: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
  avgCtr: number;
  verifiedAt: string;
}

export const projects: Project[] = [
  {
    id: "rankheld-com",
    name: "rankheld.com",
    domain: "https://rankheld.com",
    clicks: 12430,
    impressions: 284000,
    avgPosition: 14.2,
    avgCtr: 4.37,
    verifiedAt: "2025-03-01",
  },
  {
    id: "blog-rankheld-com",
    name: "blog.rankheld.com",
    domain: "https://blog.rankheld.com",
    clicks: 3840,
    impressions: 98200,
    avgPosition: 22.7,
    avgCtr: 3.91,
    verifiedAt: "2025-04-15",
  },
  {
    id: "docs-rankheld-com",
    name: "docs.rankheld.com",
    domain: "https://docs.rankheld.com",
    clicks: 920,
    impressions: 31400,
    avgPosition: 9.4,
    avgCtr: 2.93,
    verifiedAt: "2025-05-02",
  },
  {
    id: "app-rankheld-com",
    name: "app.rankheld.com",
    domain: "https://app.rankheld.com",
    clicks: 540,
    impressions: 12600,
    avgPosition: 6.1,
    avgCtr: 4.28,
    verifiedAt: "2025-05-10",
  },
];
```

- [ ] **Step 2: Create `app/data/queries.ts`**

```typescript
export interface Query {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  change: number;
}

export const queries: Query[] = [
  {
    query: "nuxt seo tool",
    clicks: 342,
    impressions: 8400,
    ctr: 4.07,
    position: 8.3,
    change: 2.1,
  },
  {
    query: "search console alternative",
    clicks: 289,
    impressions: 12100,
    ctr: 2.39,
    position: 11.4,
    change: -0.8,
  },
  {
    query: "keyword rank tracker",
    clicks: 241,
    impressions: 9800,
    ctr: 2.46,
    position: 13.2,
    change: 3.4,
  },
  {
    query: "core web vitals monitor",
    clicks: 198,
    impressions: 7300,
    ctr: 2.71,
    position: 10.1,
    change: 1.2,
  },
  {
    query: "seo dashboard open source",
    clicks: 187,
    impressions: 6200,
    ctr: 3.02,
    position: 7.8,
    change: 4.1,
  },
  {
    query: "rankheld review",
    clicks: 164,
    impressions: 2100,
    ctr: 7.81,
    position: 4.2,
    change: 0.5,
  },
  {
    query: "google search console api nuxt",
    clicks: 143,
    impressions: 5400,
    ctr: 2.65,
    position: 14.7,
    change: -1.3,
  },
  {
    query: "vue seo analytics",
    clicks: 121,
    impressions: 4900,
    ctr: 2.47,
    position: 16.2,
    change: 2.8,
  },
  {
    query: "sitemap indexing tool",
    clicks: 118,
    impressions: 3800,
    ctr: 3.11,
    position: 9.6,
    change: -0.2,
  },
  {
    query: "impressions vs clicks seo",
    clicks: 109,
    impressions: 8700,
    ctr: 1.25,
    position: 19.4,
    change: 0.9,
  },
  {
    query: "nuxt server seo",
    clicks: 98,
    impressions: 3200,
    ctr: 3.06,
    position: 11.9,
    change: 1.7,
  },
  {
    query: "page speed seo impact",
    clicks: 87,
    impressions: 5600,
    ctr: 1.55,
    position: 18.3,
    change: -2.1,
  },
  {
    query: "backlink monitor free",
    clicks: 81,
    impressions: 11400,
    ctr: 0.71,
    position: 24.8,
    change: 0.4,
  },
  {
    query: "seo rank tracking api",
    clicks: 76,
    impressions: 2900,
    ctr: 2.62,
    position: 12.5,
    change: 3.1,
  },
  {
    query: "cwv lcp optimization",
    clicks: 71,
    impressions: 3100,
    ctr: 2.29,
    position: 15.7,
    change: -0.7,
  },
  {
    query: "keyword position history",
    clicks: 64,
    impressions: 2400,
    ctr: 2.67,
    position: 13.8,
    change: 1.4,
  },
  {
    query: "nuxt 4 seo module",
    clicks: 58,
    impressions: 1800,
    ctr: 3.22,
    position: 7.2,
    change: 5.6,
  },
  {
    query: "search visibility dashboard",
    clicks: 52,
    impressions: 4200,
    ctr: 1.24,
    position: 21.3,
    change: 0.1,
  },
  {
    query: "organic traffic drop analysis",
    clicks: 48,
    impressions: 3700,
    ctr: 1.3,
    position: 22.6,
    change: -3.4,
  },
  {
    query: "seo audit tool vue",
    clicks: 43,
    impressions: 2100,
    ctr: 2.05,
    position: 17.4,
    change: 0.8,
  },
  {
    query: "average position google",
    clicks: 38,
    impressions: 6900,
    ctr: 0.55,
    position: 28.1,
    change: -1.1,
  },
  {
    query: "ctr optimization tips",
    clicks: 34,
    impressions: 5200,
    ctr: 0.65,
    position: 25.4,
    change: 0.6,
  },
  {
    query: "rich results testing tool",
    clicks: 29,
    impressions: 1400,
    ctr: 2.07,
    position: 16.9,
    change: 2.2,
  },
  {
    query: "seo reporting dashboard",
    clicks: 24,
    impressions: 3600,
    ctr: 0.67,
    position: 23.7,
    change: -0.5,
  },
  {
    query: "impressions ctr calculator",
    clicks: 18,
    impressions: 2800,
    ctr: 0.64,
    position: 27.9,
    change: 1.0,
  },
];
```

- [ ] **Step 3: Create `app/data/pages.ts`**

```typescript
export interface Page {
  url: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export const pages: Page[] = [
  { url: "/", clicks: 3240, impressions: 71000, ctr: 4.56, position: 6.2 },
  {
    url: "/blog/nuxt-seo-guide",
    clicks: 1820,
    impressions: 38400,
    ctr: 4.74,
    position: 7.9,
  },
  {
    url: "/features",
    clicks: 1240,
    impressions: 29100,
    ctr: 4.26,
    position: 9.1,
  },
  {
    url: "/pricing",
    clicks: 980,
    impressions: 18700,
    ctr: 5.24,
    position: 5.4,
  },
  {
    url: "/blog/core-web-vitals-2025",
    clicks: 870,
    impressions: 24300,
    ctr: 3.58,
    position: 12.3,
  },
  {
    url: "/docs/getting-started",
    clicks: 740,
    impressions: 16200,
    ctr: 4.57,
    position: 8.7,
  },
  {
    url: "/blog/keyword-research-guide",
    clicks: 620,
    impressions: 21400,
    ctr: 2.9,
    position: 14.8,
  },
  {
    url: "/compare",
    clicks: 560,
    impressions: 13900,
    ctr: 4.03,
    position: 10.5,
  },
  {
    url: "/blog/search-console-api",
    clicks: 490,
    impressions: 17800,
    ctr: 2.75,
    position: 16.1,
  },
  {
    url: "/changelog",
    clicks: 420,
    impressions: 9400,
    ctr: 4.47,
    position: 7.3,
  },
  {
    url: "/blog/lcp-optimization",
    clicks: 380,
    impressions: 14200,
    ctr: 2.68,
    position: 18.4,
  },
  {
    url: "/docs/api-reference",
    clicks: 340,
    impressions: 8100,
    ctr: 4.2,
    position: 9.8,
  },
  {
    url: "/blog/seo-audit-checklist",
    clicks: 310,
    impressions: 12600,
    ctr: 2.46,
    position: 19.7,
  },
  {
    url: "/integrations",
    clicks: 280,
    impressions: 7200,
    ctr: 3.89,
    position: 11.2,
  },
  {
    url: "/blog/rank-tracking-guide",
    clicks: 250,
    impressions: 10800,
    ctr: 2.31,
    position: 21.5,
  },
  { url: "/about", clicks: 220, impressions: 5400, ctr: 4.07, position: 8.3 },
  {
    url: "/blog/google-algorithm-updates",
    clicks: 190,
    impressions: 9100,
    ctr: 2.09,
    position: 23.2,
  },
  {
    url: "/docs/webhooks",
    clicks: 160,
    impressions: 3800,
    ctr: 4.21,
    position: 10.9,
  },
  {
    url: "/blog/click-through-rate",
    clicks: 140,
    impressions: 7300,
    ctr: 1.92,
    position: 24.8,
  },
  {
    url: "/blog/sitemap-best-practices",
    clicks: 120,
    impressions: 5900,
    ctr: 2.03,
    position: 22.1,
  },
  { url: "/terms", clicks: 90, impressions: 2100, ctr: 4.29, position: 7.6 },
  { url: "/privacy", clicks: 80, impressions: 1900, ctr: 4.21, position: 8.1 },
  {
    url: "/blog/structured-data-guide",
    clicks: 70,
    impressions: 4200,
    ctr: 1.67,
    position: 26.4,
  },
  {
    url: "/blog/pagespeed-insights",
    clicks: 55,
    impressions: 3600,
    ctr: 1.53,
    position: 28.3,
  },
  { url: "/contact", clicks: 40, impressions: 1200, ctr: 3.33, position: 11.4 },
];
```

- [ ] **Step 4: Create `app/data/cwv.ts`**

```typescript
export type CwvStatus = "good" | "needs-improvement" | "poor";

export interface CwvEntry {
  url: string;
  lcp: number;
  lcpStatus: CwvStatus;
  inp: number;
  inpStatus: CwvStatus;
  cls: number;
  clsStatus: CwvStatus;
}

export const cwvData: CwvEntry[] = [
  {
    url: "/",
    lcp: 1.8,
    lcpStatus: "good",
    inp: 84,
    inpStatus: "good",
    cls: 0.04,
    clsStatus: "good",
  },
  {
    url: "/blog/nuxt-seo-guide",
    lcp: 2.4,
    lcpStatus: "good",
    inp: 148,
    inpStatus: "needs-improvement",
    cls: 0.07,
    clsStatus: "good",
  },
  {
    url: "/features",
    lcp: 2.9,
    lcpStatus: "needs-improvement",
    inp: 96,
    inpStatus: "good",
    cls: 0.12,
    clsStatus: "needs-improvement",
  },
  {
    url: "/pricing",
    lcp: 1.6,
    lcpStatus: "good",
    inp: 72,
    inpStatus: "good",
    cls: 0.02,
    clsStatus: "good",
  },
  {
    url: "/blog/core-web-vitals-2025",
    lcp: 3.8,
    lcpStatus: "poor",
    inp: 224,
    inpStatus: "needs-improvement",
    cls: 0.09,
    clsStatus: "good",
  },
  {
    url: "/docs/getting-started",
    lcp: 2.1,
    lcpStatus: "good",
    inp: 108,
    inpStatus: "good",
    cls: 0.06,
    clsStatus: "good",
  },
  {
    url: "/blog/keyword-research-guide",
    lcp: 4.2,
    lcpStatus: "poor",
    inp: 312,
    inpStatus: "poor",
    cls: 0.18,
    clsStatus: "needs-improvement",
  },
  {
    url: "/compare",
    lcp: 2.7,
    lcpStatus: "needs-improvement",
    inp: 136,
    inpStatus: "needs-improvement",
    cls: 0.03,
    clsStatus: "good",
  },
  {
    url: "/changelog",
    lcp: 1.9,
    lcpStatus: "good",
    inp: 88,
    inpStatus: "good",
    cls: 0.01,
    clsStatus: "good",
  },
  {
    url: "/docs/api-reference",
    lcp: 2.2,
    lcpStatus: "good",
    inp: 104,
    inpStatus: "good",
    cls: 0.05,
    clsStatus: "good",
  },
];
```

- [ ] **Step 5: Create `app/data/sitemaps.ts`**

```typescript
export type SitemapStatus = "ok" | "warn" | "error";

export interface Sitemap {
  url: string;
  submitted: string;
  discovered: number;
  indexed: number;
  status: SitemapStatus;
}

export const sitemaps: Sitemap[] = [
  {
    url: "/sitemap.xml",
    submitted: "2025-05-01",
    discovered: 142,
    indexed: 138,
    status: "ok",
  },
  {
    url: "/sitemap-blog.xml",
    submitted: "2025-05-01",
    discovered: 87,
    indexed: 71,
    status: "warn",
  },
  {
    url: "/sitemap-docs.xml",
    submitted: "2025-04-28",
    discovered: 34,
    indexed: 34,
    status: "ok",
  },
  {
    url: "/sitemap-products.xml",
    submitted: "2025-05-10",
    discovered: 23,
    indexed: 0,
    status: "error",
  },
];
```

- [ ] **Step 6: Create `app/composables/useProjectData.ts`**

```typescript
import { projects } from "~/data/projects";
import { queries } from "~/data/queries";
import { pages } from "~/data/pages";
import { cwvData } from "~/data/cwv";
import { sitemaps } from "~/data/sitemaps";

export function useProjectData(projectId?: string) {
  const project = computed(() =>
    projectId ? (projects.find((p) => p.id === projectId) ?? null) : null,
  );

  return {
    project,
    projects,
    queries,
    pages,
    cwvData,
    sitemaps,
  };
}
```

- [ ] **Step 7: Commit**

```bash
git add app/data/ app/composables/useProjectData.ts
git commit -m "feat: add dummy data files and useProjectData composable"
```

---

## Task 7: Auth layout + restyle auth pages

**Files:**

- Create: `app/layouts/auth.vue`
- Modify: `app/pages/login.vue`
- Modify: `app/pages/register.vue`
- Modify: `app/pages/forgot-password.vue`
- Modify: `app/pages/reset-password.vue`
- Modify: `app/pages/verify-email.vue`

- [ ] **Step 1: Create `app/layouts/auth.vue`**

```vue
<template>
  <div
    class="min-h-dvh flex flex-col items-center justify-center px-6 bg-background"
  >
    <slot />
  </div>
</template>
```

- [ ] **Step 2: Restyle `app/pages/login.vue`**

Replace the `<template>` section and add `layout: 'auth'` to `definePageMeta`. The script stays identical. Change `definePageMeta` to include `layout`:

```typescript
definePageMeta({
  layout: "auth",
  title: "auth.login.title",
  description: "auth.login.description",
});
```

Replace the template:

```vue
<template>
  <div class="w-full max-w-[380px]">
    <!-- Logo -->
    <div class="flex items-center justify-center gap-2 mb-7">
      <span
        class="flex items-center justify-center rounded-sm bg-primary text-primary-foreground"
        style="width:28px;height:28px;"
      >
        <Icon name="lucide:bar-chart-2" class="size-4" />
      </span>
      <span class="text-sm font-bold tracking-tight text-foreground"
        >rankheld</span
      >
    </div>

    <!-- Card -->
    <div class="border border-border rounded-md bg-card p-8">
      <h1 class="text-base font-semibold mb-1">
        {{ $t("auth.login.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground mb-6">
        {{ $t("auth.login.subheading") }}
      </p>

      <form id="login-form" @submit="onSubmit" class="flex flex-col gap-4">
        <VeeField v-slot="{ field, errors }" name="email">
          <Field :data-invalid="!!errors.length">
            <FieldLabel
              for="login-email"
              class="text-xs text-muted-foreground mb-1 block"
            >
              {{ $t("auth.fields.email") }}
            </FieldLabel>
            <Input
              id="login-email"
              type="email"
              autocomplete="email"
              :aria-invalid="!!errors.length"
              :placeholder="$t('auth.placeholders.email')"
              v-bind="field"
              class="bg-secondary border-border"
            />
            <FieldError
              v-if="errors.length"
              :errors
              class="text-xs text-destructive mt-1"
            />
          </Field>
        </VeeField>
        <VeeField v-slot="{ field, errors }" name="password">
          <Field :data-invalid="!!errors.length">
            <FieldLabel
              for="login-password"
              class="text-xs text-muted-foreground mb-1 block"
            >
              {{ $t("auth.fields.password") }}
            </FieldLabel>
            <Input
              id="login-password"
              type="password"
              autocomplete="current-password"
              :aria-invalid="!!errors.length"
              :placeholder="$t('auth.placeholders.password')"
              v-bind="field"
              class="bg-secondary border-border"
            />
            <FieldError
              v-if="errors.length"
              :errors
              class="text-xs text-destructive mt-1"
            />
          </Field>
        </VeeField>

        <Button
          type="submit"
          form="login-form"
          :loading
          class="w-full bg-primary text-primary-foreground hover:bg-primary/90 mt-1"
        >
          {{ $t("auth.login.submit") }}
        </Button>
      </form>
    </div>

    <div
      class="flex justify-between w-full max-w-[380px] mt-4 text-xs text-muted-foreground px-1"
    >
      <NuxtLink
        :to="localePath('/forgot-password')"
        class="hover:text-primary transition-colors"
      >
        {{ $t("auth.login.forgot") }}
      </NuxtLink>
      <NuxtLink
        :to="localePath('/register')"
        class="hover:text-primary transition-colors"
      >
        {{ $t("auth.login.noAccount") }}
      </NuxtLink>
    </div>
  </div>
</template>
```

Also update the redirect in the script: change `callbackURL: redirect.value` and the final `router.push(redirect.value)` — change the default redirect from `"/account"` to `"/dashboard"`:

```typescript
const redirect = computed(() =>
  typeof route.query.redirect === "string"
    ? route.query.redirect
    : "/dashboard",
);
```

- [ ] **Step 3: Restyle `app/pages/register.vue`**

Add `layout: 'auth'` to definePageMeta and change the redirect from `"/account"` to `"/dashboard"`. Replace the full template:

```typescript
definePageMeta({
  layout: "auth",
  title: "auth.register.title",
  description: "auth.register.description",
});
// in onSubmit callbackURL: localePath('/dashboard')
// in isAuthenticated redirect: await router.replace('/dashboard')
```

```vue
<template>
  <div class="w-full max-w-[380px]">
    <div class="flex items-center justify-center gap-2 mb-7">
      <span
        class="flex items-center justify-center rounded-sm bg-primary text-primary-foreground"
        style="width:28px;height:28px;"
      >
        <Icon name="lucide:bar-chart-2" class="size-4" />
      </span>
      <span class="text-sm font-bold tracking-tight text-foreground"
        >rankheld</span
      >
    </div>

    <div class="border border-border rounded-md bg-card p-8">
      <h1 class="text-base font-semibold mb-1">
        {{ $t("auth.register.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground mb-6">
        {{ $t("auth.register.subheading") }}
      </p>

      <div v-if="submitted" class="text-sm text-muted-foreground space-y-3">
        <p>{{ $t("auth.register.verifySent") }}</p>
        <p>{{ $t("auth.register.checkInbox") }}</p>
      </div>

      <form
        v-else
        id="register-form"
        @submit="onSubmit"
        class="flex flex-col gap-4"
      >
        <VeeField v-slot="{ field, errors }" name="name">
          <Field :data-invalid="!!errors.length">
            <FieldLabel
              for="register-name"
              class="text-xs text-muted-foreground mb-1 block"
              >{{ $t("auth.fields.name") }}</FieldLabel
            >
            <Input
              id="register-name"
              autocomplete="name"
              :aria-invalid="!!errors.length"
              :placeholder="$t('auth.placeholders.name')"
              v-bind="field"
              class="bg-secondary border-border"
            />
            <FieldError
              v-if="errors.length"
              :errors
              class="text-xs text-destructive mt-1"
            />
          </Field>
        </VeeField>
        <VeeField v-slot="{ field, errors }" name="email">
          <Field :data-invalid="!!errors.length">
            <FieldLabel
              for="register-email"
              class="text-xs text-muted-foreground mb-1 block"
              >{{ $t("auth.fields.email") }}</FieldLabel
            >
            <Input
              id="register-email"
              type="email"
              autocomplete="email"
              :aria-invalid="!!errors.length"
              :placeholder="$t('auth.placeholders.email')"
              v-bind="field"
              class="bg-secondary border-border"
            />
            <FieldError
              v-if="errors.length"
              :errors
              class="text-xs text-destructive mt-1"
            />
          </Field>
        </VeeField>
        <VeeField v-slot="{ field, errors }" name="password">
          <Field :data-invalid="!!errors.length">
            <FieldLabel
              for="register-password"
              class="text-xs text-muted-foreground mb-1 block"
              >{{ $t("auth.fields.password") }}</FieldLabel
            >
            <Input
              id="register-password"
              type="password"
              autocomplete="new-password"
              :aria-invalid="!!errors.length"
              :placeholder="$t('auth.placeholders.newPassword')"
              v-bind="field"
              class="bg-secondary border-border"
            />
            <FieldDescription class="text-xs text-muted-foreground">{{
              $t("auth.fields.passwordHint")
            }}</FieldDescription>
            <FieldError
              v-if="errors.length"
              :errors
              class="text-xs text-destructive mt-1"
            />
          </Field>
        </VeeField>
        <Button
          v-if="!submitted"
          type="submit"
          form="register-form"
          :loading
          class="w-full bg-primary text-primary-foreground hover:bg-primary/90 mt-1"
        >
          {{ $t("auth.register.submit") }}
        </Button>
      </form>
    </div>

    <div
      class="flex justify-between w-full max-w-[380px] mt-4 text-xs text-muted-foreground px-1"
    >
      <span>{{ $t("auth.register.haveAccount") }}</span>
      <NuxtLink
        :to="localePath('/login')"
        class="hover:text-primary transition-colors"
      >
        {{ $t("auth.register.signIn") }}
      </NuxtLink>
    </div>
  </div>
</template>
```

- [ ] **Step 4: Restyle `app/pages/forgot-password.vue`**

Add `layout: 'auth'` to definePageMeta. Replace the full template:

```typescript
definePageMeta({
  layout: "auth",
  title: "auth.forgotPassword.title",
  description: "auth.forgotPassword.description",
});
```

```vue
<template>
  <div class="w-full max-w-[380px]">
    <div class="flex items-center justify-center gap-2 mb-7">
      <span
        class="flex items-center justify-center rounded-sm bg-primary text-primary-foreground"
        style="width:28px;height:28px;"
      >
        <Icon name="lucide:bar-chart-2" class="size-4" />
      </span>
      <span class="text-sm font-bold tracking-tight text-foreground"
        >rankheld</span
      >
    </div>

    <div class="border border-border rounded-md bg-card p-8">
      <h1 class="text-base font-semibold mb-1">
        {{ $t("auth.forgotPassword.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground mb-6">
        {{ $t("auth.forgotPassword.subheading") }}
      </p>

      <p v-if="submitted" class="text-sm text-muted-foreground">
        {{ $t("auth.forgotPassword.sent") }}
      </p>
      <form
        v-else
        id="forgot-form"
        @submit="onSubmit"
        class="flex flex-col gap-4"
      >
        <VeeField v-slot="{ field, errors }" name="email">
          <Field :data-invalid="!!errors.length">
            <FieldLabel
              for="forgot-email"
              class="text-xs text-muted-foreground mb-1 block"
              >{{ $t("auth.fields.email") }}</FieldLabel
            >
            <Input
              id="forgot-email"
              type="email"
              autocomplete="email"
              :aria-invalid="!!errors.length"
              :placeholder="$t('auth.placeholders.email')"
              v-bind="field"
              class="bg-secondary border-border"
            />
            <FieldError
              v-if="errors.length"
              :errors
              class="text-xs text-destructive mt-1"
            />
          </Field>
        </VeeField>
        <Button
          v-if="!submitted"
          type="submit"
          form="forgot-form"
          :loading
          class="w-full bg-primary text-primary-foreground hover:bg-primary/90 mt-1"
        >
          {{ $t("auth.forgotPassword.submit") }}
        </Button>
      </form>
    </div>

    <div class="text-center mt-4">
      <NuxtLink
        :to="localePath('/login')"
        class="text-xs text-muted-foreground hover:text-primary transition-colors"
      >
        {{ $t("auth.forgotPassword.backToLogin") }}
      </NuxtLink>
    </div>
  </div>
</template>
```

- [ ] **Step 5: Restyle `app/pages/reset-password.vue`**

Add `layout: 'auth'` to definePageMeta. Replace the full template:

```typescript
definePageMeta({
  layout: "auth",
  title: "auth.resetPassword.title",
  description: "auth.resetPassword.description",
});
```

```vue
<template>
  <div class="w-full max-w-[380px]">
    <div class="flex items-center justify-center gap-2 mb-7">
      <span
        class="flex items-center justify-center rounded-sm bg-primary text-primary-foreground"
        style="width:28px;height:28px;"
      >
        <Icon name="lucide:bar-chart-2" class="size-4" />
      </span>
      <span class="text-sm font-bold tracking-tight text-foreground"
        >rankheld</span
      >
    </div>

    <div class="border border-border rounded-md bg-card p-8">
      <h1 class="text-base font-semibold mb-1">
        {{ $t("auth.resetPassword.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground mb-6">
        {{ $t("auth.resetPassword.subheading") }}
      </p>

      <form id="reset-form" @submit="onSubmit" class="flex flex-col gap-4">
        <VeeField v-slot="{ field, errors }" name="password">
          <Field :data-invalid="!!errors.length">
            <FieldLabel
              for="reset-password"
              class="text-xs text-muted-foreground mb-1 block"
              >{{ $t("auth.fields.newPassword") }}</FieldLabel
            >
            <Input
              id="reset-password"
              type="password"
              autocomplete="new-password"
              :aria-invalid="!!errors.length"
              v-bind="field"
              class="bg-secondary border-border"
            />
            <FieldError
              v-if="errors.length"
              :errors
              class="text-xs text-destructive mt-1"
            />
          </Field>
        </VeeField>
        <VeeField v-slot="{ field, errors }" name="confirm">
          <Field :data-invalid="!!errors.length">
            <FieldLabel
              for="reset-confirm"
              class="text-xs text-muted-foreground mb-1 block"
              >{{ $t("auth.fields.confirmPassword") }}</FieldLabel
            >
            <Input
              id="reset-confirm"
              type="password"
              autocomplete="new-password"
              :aria-invalid="!!errors.length"
              v-bind="field"
              class="bg-secondary border-border"
            />
            <FieldError
              v-if="errors.length"
              :errors
              class="text-xs text-destructive mt-1"
            />
          </Field>
        </VeeField>
        <Button
          type="submit"
          form="reset-form"
          :loading
          class="w-full bg-primary text-primary-foreground hover:bg-primary/90 mt-1"
        >
          {{ $t("auth.resetPassword.submit") }}
        </Button>
      </form>
    </div>
  </div>
</template>
```

- [ ] **Step 6: Restyle `app/pages/verify-email.vue`**

Add `layout: 'auth'` to definePageMeta. Replace the full template:

```typescript
definePageMeta({
  layout: "auth",
  title: "auth.verifyEmail.title",
  description: "auth.verifyEmail.description",
});
```

```vue
<template>
  <div class="w-full max-w-[380px]">
    <div class="flex items-center justify-center gap-2 mb-7">
      <span
        class="flex items-center justify-center rounded-sm bg-primary text-primary-foreground"
        style="width:28px;height:28px;"
      >
        <Icon name="lucide:bar-chart-2" class="size-4" />
      </span>
      <span class="text-sm font-bold tracking-tight text-foreground"
        >rankheld</span
      >
    </div>

    <div class="border border-border rounded-md bg-card p-8">
      <h1 class="text-base font-semibold mb-1">
        {{ $t("auth.verifyEmail.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground mb-6">
        {{ $t("auth.verifyEmail.subheading") }}
      </p>

      <div class="text-sm">
        <div
          v-if="state === 'verifying' || state === 'idle'"
          class="flex items-center gap-2 text-muted-foreground"
        >
          <Spinner class="size-4" />
          <span>{{ $t("auth.verifyEmail.verifying") }}</span>
        </div>
        <p v-else-if="state === 'ok'" class="text-success">
          {{ $t("auth.verifyEmail.success") }}
        </p>
        <p v-else class="text-destructive">
          {{ $t("auth.verifyEmail.failure") }}: {{ errorMsg }}
        </p>
      </div>
    </div>

    <div class="text-center mt-4">
      <NuxtLink
        :to="localePath('/login')"
        class="text-xs text-muted-foreground hover:text-primary transition-colors"
      >
        {{ $t("auth.verifyEmail.goLogin") }}
      </NuxtLink>
    </div>
  </div>
</template>
```

- [ ] **Step 6: Commit**

```bash
git add app/layouts/auth.vue app/pages/login.vue app/pages/register.vue app/pages/forgot-password.vue app/pages/reset-password.vue app/pages/verify-email.vue
git commit -m "feat: add auth layout + restyle all auth pages to prototype design"
```

---

## Task 8: Restyle account page

**Files:**

- Modify: `app/pages/account/index.vue`

- [ ] **Step 1: Update `app/pages/account/index.vue` layout and page chrome**

Change `definePageMeta` to use `app` layout:

```typescript
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "account.title",
  description: "account.description",
});
```

Replace the entire template (keep the script unchanged):

```vue
<template>
  <div class="p-6 max-w-2xl">
    <div
      class="flex items-center justify-between mb-8 pb-5 border-b border-border"
    >
      <div>
        <h1 class="text-lg font-bold tracking-tight">
          {{ $t("account.heading") }}
        </h1>
        <p class="text-sm text-muted-foreground mt-0.5">{{ user?.email }}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        class="border-border text-muted-foreground hover:text-destructive hover:border-destructive"
        @click="onSignOut"
      >
        <Icon name="lucide:log-out" class="size-4" />
        {{ $t("account.signOut") }}
      </Button>
    </div>

    <div class="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{{ $t("account.profile.heading") }}</CardTitle>
          <CardDescription>{{
            $t("account.profile.subheading")
          }}</CardDescription>
        </CardHeader>
        <CardContent>
          <form id="account-profile-form" @submit="submitProfile">
            <FieldGroup>
              <VeeField v-slot="{ field, errors }" name="name">
                <Field :data-invalid="!!errors.length">
                  <FieldLabel for="account-name">{{
                    $t("auth.fields.name")
                  }}</FieldLabel>
                  <Input
                    id="account-name"
                    :aria-invalid="!!errors.length"
                    v-bind="field"
                    class="bg-secondary border-border"
                  />
                  <FieldError v-if="errors.length" :errors />
                </Field>
              </VeeField>
            </FieldGroup>
          </form>
        </CardContent>
        <CardFooter>
          <Button
            type="submit"
            form="account-profile-form"
            :loading="profileLoading"
            >{{ $t("account.saveChanges") }}</Button
          >
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{{ $t("account.email.heading") }}</CardTitle>
          <CardDescription>{{
            $t("account.email.subheading")
          }}</CardDescription>
        </CardHeader>
        <CardContent>
          <form id="account-email-form" @submit="submitEmail">
            <FieldGroup>
              <VeeField v-slot="{ field, errors }" name="email">
                <Field :data-invalid="!!errors.length">
                  <FieldLabel for="account-new-email">{{
                    $t("account.email.newEmail")
                  }}</FieldLabel>
                  <Input
                    id="account-new-email"
                    type="email"
                    autocomplete="email"
                    :aria-invalid="!!errors.length"
                    v-bind="field"
                    class="bg-secondary border-border"
                  />
                  <FieldError v-if="errors.length" :errors />
                </Field>
              </VeeField>
            </FieldGroup>
          </form>
        </CardContent>
        <CardFooter>
          <Button
            type="submit"
            form="account-email-form"
            :loading="emailLoading"
            >{{ $t("account.email.submit") }}</Button
          >
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{{ $t("account.password.heading") }}</CardTitle>
          <CardDescription>{{
            $t("account.password.subheading")
          }}</CardDescription>
        </CardHeader>
        <CardContent>
          <form id="account-password-form" @submit="submitPw">
            <FieldGroup>
              <VeeField v-slot="{ field, errors }" name="currentPassword">
                <Field :data-invalid="!!errors.length">
                  <FieldLabel for="account-current-password">{{
                    $t("account.password.current")
                  }}</FieldLabel>
                  <Input
                    id="account-current-password"
                    type="password"
                    autocomplete="current-password"
                    :aria-invalid="!!errors.length"
                    v-bind="field"
                    class="bg-secondary border-border"
                  />
                  <FieldError v-if="errors.length" :errors />
                </Field>
              </VeeField>
              <VeeField v-slot="{ field, errors }" name="newPassword">
                <Field :data-invalid="!!errors.length">
                  <FieldLabel for="account-new-password">{{
                    $t("auth.fields.newPassword")
                  }}</FieldLabel>
                  <Input
                    id="account-new-password"
                    type="password"
                    autocomplete="new-password"
                    :aria-invalid="!!errors.length"
                    v-bind="field"
                    class="bg-secondary border-border"
                  />
                  <FieldError v-if="errors.length" :errors />
                </Field>
              </VeeField>
              <VeeField v-slot="{ field, errors }" name="confirm">
                <Field :data-invalid="!!errors.length">
                  <FieldLabel for="account-confirm-password">{{
                    $t("auth.fields.confirmPassword")
                  }}</FieldLabel>
                  <Input
                    id="account-confirm-password"
                    type="password"
                    autocomplete="new-password"
                    :aria-invalid="!!errors.length"
                    v-bind="field"
                    class="bg-secondary border-border"
                  />
                  <FieldError v-if="errors.length" :errors />
                </Field>
              </VeeField>
            </FieldGroup>
          </form>
        </CardContent>
        <CardFooter>
          <Button
            type="submit"
            form="account-password-form"
            :loading="pwLoading"
            >{{ $t("account.password.submit") }}</Button
          >
        </CardFooter>
      </Card>
    </div>
  </div>
</template>
```

- [ ] **Step 2: Commit**

```bash
git add app/pages/account/index.vue
git commit -m "feat: restyle account settings page with app layout"
```

---

## Task 9: Restyle admin layout + sidebar + dashboard

**Files:**

- Modify: `app/layouts/admin.vue`
- Modify: `app/components/admin/AdminSidebar.vue`
- Modify: `app/pages/admin/index.vue`

- [ ] **Step 1: Update `app/layouts/admin.vue`**

Replace entire file:

```vue
<template>
  <div
    class="min-h-screen grid"
    style="grid-template-columns: 240px 1fr; grid-template-rows: 56px 1fr; grid-template-areas: 'topbar topbar' 'sidebar main';"
  >
    <AppTopbar style="grid-area: topbar;" />
    <aside
      class="border-r border-border bg-background flex flex-col py-3"
      style="grid-area: sidebar; position: sticky; top: 56px; height: calc(100vh - 56px); overflow-y: auto;"
    >
      <p
        class="px-4 pt-2 pb-1 text-[10px] font-bold tracking-widest uppercase text-muted-foreground opacity-60"
      >
        Admin
      </p>
      <AdminSidebar />
    </aside>
    <main style="grid-area: main;" class="p-6">
      <slot />
    </main>
  </div>
</template>
```

- [ ] **Step 2: Update `app/components/admin/AdminSidebar.vue`**

Replace the `<aside>` wrapper with just a `<nav>` (the aside is now in the layout) and restyle items to match AppSidebar style:

```vue
<script setup lang="ts">
const localePath = useLocalePath();
const { t } = useI18n();

const items = computed(() => [
  {
    to: localePath("/admin"),
    label: t("admin.nav.dashboard"),
    icon: "lucide:layout-dashboard",
    exact: true,
  },
  {
    to: localePath("/admin/users"),
    label: t("admin.nav.users"),
    icon: "lucide:users",
  },
  {
    to: localePath("/admin/settings"),
    label: t("admin.nav.settings"),
    icon: "lucide:settings",
  },
]);

const route = useRoute();
const isActive = (to: string, exact?: boolean) =>
  exact ? route.path === to : route.path.startsWith(to);
</script>

<template>
  <nav class="flex flex-col">
    <NuxtLink
      v-for="item in items"
      :key="item.to"
      :to="item.to"
      :class="[
        'flex items-center gap-2.5 px-4 py-2 text-[13px] font-medium transition-colors border-l-2',
        isActive(item.to, item.exact)
          ? 'border-primary text-primary bg-[rgb(250_255_105/0.08)]'
          : 'border-transparent text-muted-foreground hover:bg-card hover:text-foreground',
      ]"
    >
      <Icon :name="item.icon" class="size-4 shrink-0 opacity-60" />
      {{ item.label }}
    </NuxtLink>
  </nav>
</template>
```

- [ ] **Step 3: Restyle `app/pages/admin/index.vue` KPI cards**

The current file uses `useFetch("/api/admin/stats")` and renders 3 `<Card>` blocks. Replace the full template (keep the script with `useFetch` unchanged):

```vue
<template>
  <div>
    <div class="mb-6 pb-5 border-b border-border">
      <h1 class="text-lg font-bold tracking-tight">
        {{ $t("admin.dashboard.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground mt-0.5">
        {{ $t("admin.dashboard.subheading") }}
      </p>
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
      <MetricCard
        :label="$t('admin.stats.totalUsers')"
        :value="stats?.totalUsers ?? '—'"
      />
      <MetricCard
        :label="$t('admin.stats.verifiedUsers')"
        :value="stats?.verifiedUsers ?? '—'"
      />
      <MetricCard
        :label="$t('admin.stats.signupsToday')"
        :value="stats?.signupsToday ?? '—'"
      />
    </div>
  </div>
</template>
```

Note: the existing script uses `const { data: stats } = await useFetch("/api/admin/stats")` — the template uses `stats` directly from that destructure.

- [ ] **Step 4: Commit**

```bash
git add app/layouts/admin.vue app/components/admin/AdminSidebar.vue app/pages/admin/index.vue
git commit -m "feat: restyle admin layout and dashboard to prototype design"
```

---

## Task 10: Index redirect + Dashboard page

**Files:**

- Modify: `app/pages/index.vue`
- Create: `app/pages/dashboard.vue`

- [ ] **Step 1: Update `app/pages/index.vue` to redirect**

Read the current `app/pages/index.vue` first, then replace the entire file:

```vue
<script setup lang="ts">
const { isAuthenticated } = useAuth();
const localePath = useLocalePath();

if (isAuthenticated.value) {
  await navigateTo(localePath("/dashboard"));
} else {
  await navigateTo(localePath("/login"));
}
</script>

<template>
  <div />
</template>
```

- [ ] **Step 2: Create `app/pages/dashboard.vue`**

```vue
<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
});

const { projects } = useProjectData();
</script>

<template>
  <div class="p-6">
    <!-- Page header -->
    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <div>
        <h1 class="text-lg font-bold tracking-tight">Projects</h1>
        <p class="text-sm text-muted-foreground mt-0.5">
          {{ projects.length }} properties
        </p>
      </div>
      <Button
        class="bg-primary text-primary-foreground hover:bg-primary/90 text-xs"
        size="sm"
      >
        <Icon name="lucide:plus" class="size-3.5 mr-1" />
        Add property
      </Button>
    </div>

    <!-- Properties grid -->
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
      <PropertyCard v-for="project in projects" :key="project.id" :project />
    </div>
  </div>
</template>
```

- [ ] **Step 3: Commit**

```bash
git add app/pages/index.vue app/pages/dashboard.vue
git commit -m "feat: add dashboard (projects list) page and index redirect"
```

---

## Task 11: Project overview page

**Files:**

- Create: `app/pages/project/[project]/index.vue`

- [ ] **Step 1: Create `app/pages/project/[project]/index.vue`**

```vue
<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
});

const route = useRoute();
const projectId = route.params.project as string;
const { project, queries, pages } = useProjectData(projectId);

if (!project.value) {
  throw createError({ statusCode: 404, message: "Project not found" });
}
</script>

<template>
  <div class="p-6">
    <!-- Page header -->
    <div class="mb-6 pb-5 border-b border-border">
      <div class="flex items-center gap-2 text-xs text-muted-foreground mb-1">
        <NuxtLink to="/dashboard" class="hover:text-primary transition-colors"
          >Projects</NuxtLink
        >
        <Icon name="lucide:chevron-right" class="size-3" />
        <span class="text-foreground">{{ project?.domain }}</span>
      </div>
      <h1 class="text-lg font-bold tracking-tight font-mono">
        {{ project?.domain }}
      </h1>
    </div>

    <!-- KPI grid -->
    <div class="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-8">
      <MetricCard
        label="Total Clicks"
        :value="project!.clicks.toLocaleString('de-DE')"
        :change="312"
      />
      <MetricCard
        label="Impressions"
        :value="project!.impressions.toLocaleString('de-DE')"
        :change="4200"
      />
      <MetricCard
        label="Ø Position"
        :value="project!.avgPosition"
        :change="-1.3"
      />
      <MetricCard
        label="CTR"
        :value="project!.avgCtr"
        unit="%"
        :change="0.24"
      />
    </div>

    <!-- Top queries -->
    <div class="grid grid-cols-1 xl:grid-cols-2 gap-6">
      <div class="border border-border rounded-md bg-card overflow-hidden">
        <div
          class="flex items-center justify-between px-5 py-3.5 border-b border-border"
        >
          <h2 class="text-sm font-semibold">Top Queries</h2>
          <NuxtLink
            :to="`/project/${projectId}/queries`"
            class="text-xs text-muted-foreground hover:text-primary transition-colors flex items-center gap-1"
          >
            View all <Icon name="lucide:arrow-right" class="size-3" />
          </NuxtLink>
        </div>
        <table class="w-full text-sm">
          <thead>
            <tr
              class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider"
            >
              <th class="text-left px-5 py-2 font-medium">Query</th>
              <th class="text-right px-5 py-2 font-medium">Clicks</th>
              <th class="text-right px-5 py-2 font-medium">Pos.</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="q in queries.slice(0, 8)"
              :key="q.query"
              class="border-b border-border last:border-0 hover:bg-secondary/50 transition-colors"
            >
              <td
                class="px-5 py-2.5 text-[13px] font-mono truncate max-w-[200px]"
              >
                {{ q.query }}
              </td>
              <td class="px-5 py-2.5 text-right font-mono text-[13px]">
                {{ q.clicks }}
              </td>
              <td
                class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
              >
                {{ q.position }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="border border-border rounded-md bg-card overflow-hidden">
        <div
          class="flex items-center justify-between px-5 py-3.5 border-b border-border"
        >
          <h2 class="text-sm font-semibold">Top Pages</h2>
          <NuxtLink
            :to="`/project/${projectId}/pages`"
            class="text-xs text-muted-foreground hover:text-primary transition-colors flex items-center gap-1"
          >
            View all <Icon name="lucide:arrow-right" class="size-3" />
          </NuxtLink>
        </div>
        <table class="w-full text-sm">
          <thead>
            <tr
              class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider"
            >
              <th class="text-left px-5 py-2 font-medium">Page</th>
              <th class="text-right px-5 py-2 font-medium">Clicks</th>
              <th class="text-right px-5 py-2 font-medium">CTR</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="p in pages.slice(0, 8)"
              :key="p.url"
              class="border-b border-border last:border-0 hover:bg-secondary/50 transition-colors"
            >
              <td
                class="px-5 py-2.5 text-[13px] font-mono truncate max-w-[200px]"
              >
                {{ p.url }}
              </td>
              <td class="px-5 py-2.5 text-right font-mono text-[13px]">
                {{ p.clicks }}
              </td>
              <td
                class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
              >
                {{ p.ctr }}%
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
```

- [ ] **Step 2: Commit**

```bash
git add app/pages/project/
git commit -m "feat: add project overview page with KPI grid and top tables"
```

---

## Task 12: Project sub-pages (queries, pages list, CWV, sitemaps)

**Files:**

- Create: `app/pages/project/[project]/queries.vue`
- Create: `app/pages/project/[project]/pages/index.vue`
- Create: `app/pages/project/[project]/cwv.vue`
- Create: `app/pages/project/[project]/sitemaps.vue`

- [ ] **Step 1: Create `app/pages/project/[project]/queries.vue`**

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const { queries } = useProjectData(projectId);

const search = ref("");

const filtered = computed(() =>
  search.value
    ? queries.filter((q) =>
        q.query.toLowerCase().includes(search.value.toLowerCase()),
      )
    : queries,
);
</script>

<template>
  <div class="p-6">
    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <h1 class="text-lg font-bold tracking-tight">Queries</h1>
      <div class="relative">
        <Icon
          name="lucide:search"
          class="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground"
        />
        <input
          v-model="search"
          type="text"
          placeholder="Filter queries…"
          class="pl-8 pr-3 py-1.5 text-sm bg-secondary border border-border rounded-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary w-60"
        />
      </div>
    </div>

    <div class="border border-border rounded-md bg-card overflow-hidden">
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">Query</th>
            <th class="text-right px-5 py-3 font-medium">Clicks</th>
            <th class="text-right px-5 py-3 font-medium">Impressions</th>
            <th class="text-right px-5 py-3 font-medium">CTR</th>
            <th class="text-right px-5 py-3 font-medium">Position</th>
            <th class="text-right px-5 py-3 font-medium">Change</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="q in filtered"
            :key="q.query"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors cursor-pointer"
            @click="
              navigateTo(
                `/project/${projectId}/keywords/${encodeURIComponent(q.query)}`,
              )
            "
          >
            <td class="px-5 py-2.5 font-mono text-[13px] max-w-xs">
              {{ q.query }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ q.clicks }}
            </td>
            <td
              class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
            >
              {{ q.impressions.toLocaleString("de-DE") }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ q.ctr }}%
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ q.position }}
            </td>
            <td
              class="px-5 py-2.5 text-right font-mono text-[13px]"
              :class="q.change >= 0 ? 'text-success' : 'text-destructive'"
            >
              {{ q.change >= 0 ? "+" : "" }}{{ q.change }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
```

- [ ] **Step 2: Create `app/pages/project/[project]/pages/index.vue`**

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const { pages } = useProjectData(projectId);

const search = ref("");
const filtered = computed(() =>
  search.value
    ? pages.filter((p) =>
        p.url.toLowerCase().includes(search.value.toLowerCase()),
      )
    : pages,
);
</script>

<template>
  <div class="p-6">
    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <h1 class="text-lg font-bold tracking-tight">Pages</h1>
      <div class="relative">
        <Icon
          name="lucide:search"
          class="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground"
        />
        <input
          v-model="search"
          type="text"
          placeholder="Filter pages…"
          class="pl-8 pr-3 py-1.5 text-sm bg-secondary border border-border rounded-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary w-60"
        />
      </div>
    </div>

    <div class="border border-border rounded-md bg-card overflow-hidden">
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">URL</th>
            <th class="text-right px-5 py-3 font-medium">Clicks</th>
            <th class="text-right px-5 py-3 font-medium">Impressions</th>
            <th class="text-right px-5 py-3 font-medium">CTR</th>
            <th class="text-right px-5 py-3 font-medium">Position</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="p in filtered"
            :key="p.url"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors cursor-pointer"
            @click="
              navigateTo(
                `/project/${projectId}/pages/${encodeURIComponent(p.url.replace(/^\//, ''))}`,
              )
            "
          >
            <td
              class="px-5 py-2.5 font-mono text-[13px] text-primary/80 hover:text-primary max-w-xs truncate"
            >
              {{ p.url }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.clicks }}
            </td>
            <td
              class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
            >
              {{ p.impressions.toLocaleString("de-DE") }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.ctr }}%
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.position }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
```

- [ ] **Step 3: Create `app/pages/project/[project]/cwv.vue`**

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const { cwvData } = useProjectData(projectId);

const overallStatus = computed(() => {
  const poor = cwvData.filter(
    (e) =>
      e.lcpStatus === "poor" ||
      e.inpStatus === "poor" ||
      e.clsStatus === "poor",
  ).length;
  const ni = cwvData.filter(
    (e) =>
      e.lcpStatus === "needs-improvement" ||
      e.inpStatus === "needs-improvement" ||
      e.clsStatus === "needs-improvement",
  ).length;
  if (poor > 0) return "poor";
  if (ni > 0) return "needs-improvement";
  return "good";
});
</script>

<template>
  <div class="p-6">
    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <div class="flex items-center gap-3">
        <h1 class="text-lg font-bold tracking-tight">Core Web Vitals</h1>
        <CwvBadge :status="overallStatus" />
      </div>
    </div>

    <!-- Summary cards -->
    <div class="grid grid-cols-3 gap-4 mb-8">
      <div class="border border-border rounded-md bg-card p-5">
        <p
          class="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground opacity-70 mb-3"
        >
          LCP (avg)
        </p>
        <p class="text-2xl font-bold font-mono">
          {{
            (cwvData.reduce((s, e) => s + e.lcp, 0) / cwvData.length).toFixed(
              1,
            )
          }}s
        </p>
        <p class="text-xs text-muted-foreground mt-1">Good: &lt; 2.5s</p>
      </div>
      <div class="border border-border rounded-md bg-card p-5">
        <p
          class="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground opacity-70 mb-3"
        >
          INP (avg)
        </p>
        <p class="text-2xl font-bold font-mono">
          {{
            Math.round(cwvData.reduce((s, e) => s + e.inp, 0) / cwvData.length)
          }}ms
        </p>
        <p class="text-xs text-muted-foreground mt-1">Good: &lt; 200ms</p>
      </div>
      <div class="border border-border rounded-md bg-card p-5">
        <p
          class="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground opacity-70 mb-3"
        >
          CLS (avg)
        </p>
        <p class="text-2xl font-bold font-mono">
          {{
            (cwvData.reduce((s, e) => s + e.cls, 0) / cwvData.length).toFixed(2)
          }}
        </p>
        <p class="text-xs text-muted-foreground mt-1">Good: &lt; 0.1</p>
      </div>
    </div>

    <!-- Per-URL table -->
    <div class="border border-border rounded-md bg-card overflow-hidden">
      <div class="px-5 py-3.5 border-b border-border">
        <h2 class="text-sm font-semibold">Per-URL Breakdown</h2>
      </div>
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">URL</th>
            <th class="text-right px-5 py-3 font-medium">LCP</th>
            <th class="text-center px-5 py-3 font-medium">Status</th>
            <th class="text-right px-5 py-3 font-medium">INP</th>
            <th class="text-center px-5 py-3 font-medium">Status</th>
            <th class="text-right px-5 py-3 font-medium">CLS</th>
            <th class="text-center px-5 py-3 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="entry in cwvData"
            :key="entry.url"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors"
          >
            <td class="px-5 py-2.5 font-mono text-[13px] text-primary/80">
              {{ entry.url }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ entry.lcp }}s
            </td>
            <td class="px-5 py-2.5 text-center">
              <CwvBadge :status="entry.lcpStatus" />
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ entry.inp }}ms
            </td>
            <td class="px-5 py-2.5 text-center">
              <CwvBadge :status="entry.inpStatus" />
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ entry.cls }}
            </td>
            <td class="px-5 py-2.5 text-center">
              <CwvBadge :status="entry.clsStatus" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
```

- [ ] **Step 4: Create `app/pages/project/[project]/sitemaps.vue`**

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const { sitemaps } = useProjectData(projectId);

const statusConfig = {
  ok: {
    label: "OK",
    classes:
      "text-success bg-[rgba(74,222,128,0.1)] border-[rgba(74,222,128,0.25)]",
  },
  warn: {
    label: "Warning",
    classes:
      "text-warning bg-[rgba(251,191,36,0.1)] border-[rgba(251,191,36,0.25)]",
  },
  error: {
    label: "Error",
    classes:
      "text-destructive bg-[rgba(248,113,113,0.1)] border-[rgba(248,113,113,0.25)]",
  },
};
</script>

<template>
  <div class="p-6">
    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <h1 class="text-lg font-bold tracking-tight">Sitemaps</h1>
      <Button
        class="bg-primary text-primary-foreground hover:bg-primary/90 text-xs"
        size="sm"
      >
        <Icon name="lucide:plus" class="size-3.5 mr-1" />
        Submit sitemap
      </Button>
    </div>

    <div class="border border-border rounded-md bg-card overflow-hidden">
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">URL</th>
            <th class="text-right px-5 py-3 font-medium">Submitted</th>
            <th class="text-right px-5 py-3 font-medium">Discovered</th>
            <th class="text-right px-5 py-3 font-medium">Indexed</th>
            <th class="text-center px-5 py-3 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="s in sitemaps"
            :key="s.url"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors"
          >
            <td class="px-5 py-2.5 font-mono text-[13px] text-primary/80">
              {{ s.url }}
            </td>
            <td
              class="px-5 py-2.5 text-right text-[13px] text-muted-foreground"
            >
              {{ s.submitted }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ s.discovered }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ s.indexed }}
            </td>
            <td class="px-5 py-2.5 text-center">
              <span
                :class="[
                  'inline-flex items-center px-2 py-0.5 rounded-sm border text-xs font-medium',
                  statusConfig[s.status].classes,
                ]"
              >
                {{ statusConfig[s.status].label }}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
```

- [ ] **Step 5: Commit**

```bash
git add app/pages/project/
git commit -m "feat: add queries, pages list, CWV, and sitemaps sub-pages"
```

---

## Task 13: Detail pages (page detail + keyword detail)

**Files:**

- Create: `app/pages/project/[project]/pages/[slug].vue`
- Create: `app/pages/project/[project]/keywords/[query].vue`

- [ ] **Step 1: Create `app/pages/project/[project]/pages/[slug].vue`**

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const slug = route.params.slug as string;
const decodedUrl = "/" + decodeURIComponent(slug);

const { pages, queries } = useProjectData(projectId);
const page = computed(
  () => pages.find((p) => p.url === decodedUrl) ?? pages[0],
);
const topQueries = queries.slice(0, 10);
</script>

<template>
  <div class="p-6">
    <!-- Breadcrumb -->
    <div class="flex items-center gap-1.5 text-xs text-muted-foreground mb-4">
      <NuxtLink
        :to="`/project/${projectId}/pages`"
        class="hover:text-primary transition-colors"
        >Pages</NuxtLink
      >
      <Icon name="lucide:chevron-right" class="size-3" />
      <span class="font-mono text-foreground">{{ page?.url }}</span>
    </div>

    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <h1 class="text-lg font-bold tracking-tight font-mono">
        {{ page?.url }}
      </h1>
    </div>

    <!-- KPI cards -->
    <div class="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-8">
      <MetricCard label="Clicks" :value="page!.clicks" />
      <MetricCard
        label="Impressions"
        :value="page!.impressions.toLocaleString('de-DE')"
      />
      <MetricCard label="CTR" :value="page!.ctr" unit="%" />
      <MetricCard label="Ø Position" :value="page!.position" />
    </div>

    <!-- Queries for this page (first 10 queries as stand-in) -->
    <div class="border border-border rounded-md bg-card overflow-hidden">
      <div class="px-5 py-3.5 border-b border-border">
        <h2 class="text-sm font-semibold">Queries for this page</h2>
      </div>
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">Query</th>
            <th class="text-right px-5 py-3 font-medium">Clicks</th>
            <th class="text-right px-5 py-3 font-medium">Impressions</th>
            <th class="text-right px-5 py-3 font-medium">CTR</th>
            <th class="text-right px-5 py-3 font-medium">Position</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="q in topQueries"
            :key="q.query"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors"
          >
            <td class="px-5 py-2.5 font-mono text-[13px]">{{ q.query }}</td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ q.clicks }}
            </td>
            <td
              class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
            >
              {{ q.impressions.toLocaleString("de-DE") }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ q.ctr }}%
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ q.position }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
```

- [ ] **Step 2: Create `app/pages/project/[project]/keywords/[query].vue`**

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const queryParam = decodeURIComponent(route.params.query as string);

const { queries, pages } = useProjectData(projectId);
const keyword = computed(
  () => queries.find((q) => q.query === queryParam) ?? queries[0],
);
</script>

<template>
  <div class="p-6">
    <!-- Breadcrumb -->
    <div class="flex items-center gap-1.5 text-xs text-muted-foreground mb-4">
      <NuxtLink
        :to="`/project/${projectId}/queries`"
        class="hover:text-primary transition-colors"
        >Queries</NuxtLink
      >
      <Icon name="lucide:chevron-right" class="size-3" />
      <span class="font-mono text-foreground">{{ keyword?.query }}</span>
    </div>

    <div class="flex items-center gap-3 mb-6 pb-5 border-b border-border">
      <h1 class="text-lg font-bold tracking-tight font-mono">
        "{{ keyword?.query }}"
      </h1>
      <span
        v-if="keyword && keyword.change !== 0"
        :class="[
          'text-xs font-medium px-2 py-0.5 rounded-sm border',
          keyword.change >= 0
            ? 'text-success bg-[rgba(74,222,128,0.1)] border-[rgba(74,222,128,0.25)]'
            : 'text-destructive bg-[rgba(248,113,113,0.1)] border-[rgba(248,113,113,0.25)]',
        ]"
      >
        {{ keyword.change >= 0 ? "+" : "" }}{{ keyword.change }} pos.
      </span>
    </div>

    <!-- KPI cards -->
    <div class="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-8">
      <MetricCard
        label="Clicks"
        :value="keyword!.clicks"
        :change="keyword!.change > 0 ? 12 : -5"
      />
      <MetricCard
        label="Impressions"
        :value="keyword!.impressions.toLocaleString('de-DE')"
      />
      <MetricCard label="CTR" :value="keyword!.ctr" unit="%" />
      <MetricCard
        label="Ø Position"
        :value="keyword!.position"
        :change="keyword!.change"
      />
    </div>

    <!-- Top pages ranking for this keyword -->
    <div class="border border-border rounded-md bg-card overflow-hidden">
      <div class="px-5 py-3.5 border-b border-border">
        <h2 class="text-sm font-semibold">Ranking pages</h2>
      </div>
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">Page</th>
            <th class="text-right px-5 py-3 font-medium">Clicks</th>
            <th class="text-right px-5 py-3 font-medium">Impressions</th>
            <th class="text-right px-5 py-3 font-medium">CTR</th>
            <th class="text-right px-5 py-3 font-medium">Position</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="p in pages.slice(0, 8)"
            :key="p.url"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors"
          >
            <td class="px-5 py-2.5 font-mono text-[13px] text-primary/80">
              {{ p.url }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.clicks }}
            </td>
            <td
              class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
            >
              {{ p.impressions.toLocaleString("de-DE") }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.ctr }}%
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.position }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
```

- [ ] **Step 3: Commit**

```bash
git add app/pages/project/
git commit -m "feat: add page detail and keyword detail pages"
```

---

## Task 14: Remove default layout header/footer + default.vue cleanup

**Files:**

- Modify: `app/layouts/default.vue`

The default layout is used by some pages (like admin pages before they were moved to admin layout). With the app layout taking over all auth pages, account, and SEO pages, the default layout just needs to stay minimal.

- [ ] **Step 1: Update `app/layouts/default.vue`**

Replace with a minimal layout that renders the slot directly (no header/footer — they belonged to the marketing shell which is now replaced):

```vue
<template>
  <div class="min-h-screen">
    <slot />
  </div>
</template>
```

- [ ] **Step 2: Commit**

```bash
git add app/layouts/default.vue
git commit -m "chore: simplify default layout (no header/footer in app-shell mode)"
```

---

## Task 15: Final verification

- [ ] **Step 1: Run the dev server**

```bash
pnpm dev
```

- [ ] **Step 2: Verify routes manually**

Navigate to:

- `http://localhost:3000/` → redirects to `/login` (unauthenticated) or `/dashboard` (authenticated)
- `http://localhost:3000/login` → centered dark card, logo visible
- `http://localhost:3000/register` → same card style
- After login: `/dashboard` → properties grid, dark sidebar visible
- `/project/rankheld-com` → KPI cards, top queries table
- `/project/rankheld-com/queries` → filterable table
- `/project/rankheld-com/pages` → filterable table
- `/project/rankheld-com/cwv` → CWV summary + per-URL table
- `/project/rankheld-com/sitemaps` → status badges
- `/project/rankheld-com/pages/blog-nuxt-seo-guide` → page detail
- `/project/rankheld-com/keywords/nuxt%20seo%20tool` → keyword detail
- `/account` → settings cards in app layout
- `/admin` → 3 KPI cards

- [ ] **Step 3: Final commit**

```bash
git add -A
git commit -m "feat: complete Nuxt + shadcn Web-Prototype implementation"
```
