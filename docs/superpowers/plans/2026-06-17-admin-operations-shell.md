# Admin Operations Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the current public-header admin wrapper with a dedicated operations-console shell and lightly align admin page framing.

**Architecture:** Keep admin routes and APIs unchanged. Add a focused admin topbar, evolve the admin sidebar for desktop and mobile use, wire both through `app/layouts/admin.vue`, and make small page-template refinements for consistent operational headers. Use source-inspection Vitest coverage because the existing project uses this pattern for shell and route assertions.

**Tech Stack:** Nuxt 4, Vue 3 `<script setup>`, shadcn-vue components, Nuxt i18n, Nuxt Icon, Vitest.

---

## File Structure

- Create `app/components/admin/AdminTopbar.vue`: dedicated admin topbar with identity, mobile admin nav sheet, app return link, theme/language controls, and user menu.
- Modify `app/components/admin/AdminSidebar.vue`: render the existing admin nav with app-shell-style active rows and optional mobile sheet-close behavior.
- Modify `app/layouts/admin.vue`: remove `LayoutHeader`, render `AdminTopbar`, desktop `AdminSidebar`, and the admin content region.
- Modify `app/pages/admin/index.vue`: align overview header with the operations shell spacing.
- Modify `app/pages/admin/users/index.vue`: make the users header responsive and action/search placement consistent.
- Modify `app/pages/admin/workers.vue`: bring live status and refresh into the page header and tighten filter/action framing.
- Modify `app/pages/admin/settings.vue`: align settings header/action layout.
- Modify `i18n/locales/de.ts` and `i18n/locales/en.ts`: add small `admin.shell.*` labels.
- Create `app/pages/admin-shell.test.ts`: source-inspection tests for shell structure and admin route coverage.

## Task 1: Write Admin Shell Failing Test

**Files:**

- Create: `app/pages/admin-shell.test.ts`

- [ ] **Step 1: Add the failing source-inspection test**

```ts
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("admin operations shell", () => {
  it("uses a dedicated admin shell instead of the public header", () => {
    const layout = read("app/layouts/admin.vue");

    expect(layout).toContain("<AdminTopbar");
    expect(layout).toContain("<AdminSidebar");
    expect(layout).not.toContain("<LayoutHeader");
  });

  it("provides an admin topbar with mobile navigation and utility controls", () => {
    expect(existsSync("app/components/admin/AdminTopbar.vue")).toBe(true);

    const topbar = read("app/components/admin/AdminTopbar.vue");

    expect(topbar).toContain("admin.shell.controlPlane");
    expect(topbar).toContain("admin.shell.mobileMenu");
    expect(topbar).toContain("<SheetTrigger");
    expect(topbar).toContain("<AdminSidebar");
    expect(topbar).toContain(':mobile="true"');
    expect(topbar).toContain('aria-label="Color Mode Menu"');
    expect(topbar).toContain('aria-label="Language Menu"');
    expect(topbar).toContain('aria-label="User Menu"');
  });

  it("keeps all admin routes in the operations sidebar", () => {
    const sidebar = read("app/components/admin/AdminSidebar.vue");

    expect(sidebar).toContain('localePath("/admin")');
    expect(sidebar).toContain('localePath("/admin/users")');
    expect(sidebar).toContain('localePath("/admin/workers")');
    expect(sidebar).toContain('localePath("/admin/settings")');
    expect(sidebar).toContain("border-l-2");
    expect(sidebar).toContain("SheetClose");
  });

  it("adds localized shell labels", () => {
    const de = read("i18n/locales/de.ts");
    const en = read("i18n/locales/en.ts");

    expect(de).toContain("controlPlane:");
    expect(de).toContain("Zur App");
    expect(en).toContain("controlPlane:");
    expect(en).toContain("Back to app");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:

```bash
pnpm vitest run app/pages/admin-shell.test.ts
```

Expected: FAIL because `app/components/admin/AdminTopbar.vue` does not exist and `app/layouts/admin.vue` still renders `LayoutHeader`.

## Task 2: Implement Dedicated Admin Shell Components

**Files:**

- Create: `app/components/admin/AdminTopbar.vue`
- Modify: `app/components/admin/AdminSidebar.vue`
- Modify: `app/layouts/admin.vue`
- Modify: `i18n/locales/de.ts`
- Modify: `i18n/locales/en.ts`
- Test: `app/pages/admin-shell.test.ts`

- [ ] **Step 1: Add localized shell labels**

In both locale files, add `shell` under `admin` before `nav`.

German:

```ts
    shell: {
      controlPlane: "Control Plane",
      operations: "Operations",
      backToApp: "Zur App",
      mobileMenu: "Admin-Navigation öffnen",
    },
```

English:

```ts
    shell: {
      controlPlane: "Control Plane",
      operations: "Operations",
      backToApp: "Back to app",
      mobileMenu: "Open admin navigation",
    },
```

- [ ] **Step 2: Create `AdminTopbar.vue`**

Create a compact topbar using existing header utility patterns:

```vue
<script setup lang="ts">
const { locale, locales } = useI18n();
const localePath = useLocalePath();
const { user, signOut } = useAuth();
const router = useRouter();

const availableLocales = computed(() =>
  locales.value.filter(({ code }) => code !== locale.value),
);

const initials = computed(() => {
  const name = user.value?.name ?? user.value?.email ?? "";
  return (
    name
      .split(" ")
      .map((part) => part[0])
      .filter(Boolean)
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
});

const onSignOut = async () => {
  await signOut();
  await router.push(localePath("/"));
};
</script>

<template>
  <header
    class="sticky top-0 z-50 flex h-14 items-center gap-3 border-b border-border bg-background px-4"
  >
    <Sheet>
      <SheetTrigger as-child>
        <Button
          variant="outline"
          size="icon"
          class="md:hidden"
          :aria-label="$t('admin.shell.mobileMenu')"
        >
          <Icon name="lucide:menu" class="size-4" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" class="w-72 p-0">
        <SheetHeader class="border-b px-4 py-4 text-left">
          <SheetTitle>{{ $t("admin.shell.controlPlane") }}</SheetTitle>
        </SheetHeader>
        <AdminSidebar :mobile="true" class="border-0" />
      </SheetContent>
    </Sheet>

    <NuxtLink
      :to="localePath('/admin')"
      class="flex min-w-0 items-center gap-2 no-underline"
    >
      <span
        class="flex size-7 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground"
      >
        <Icon name="lucide:shield" class="size-4" />
      </span>
      <span class="min-w-0">
        <span class="block truncate text-sm font-semibold text-foreground">
          {{ $t("admin.shell.controlPlane") }}
        </span>
        <span class="hidden text-xs text-muted-foreground sm:block">
          {{ $t("admin.shell.operations") }}
        </span>
      </span>
    </NuxtLink>

    <span class="flex-1" />

    <Button as-child variant="outline" size="sm" class="hidden sm:inline-flex">
      <NuxtLink :to="localePath('/dashboard')">
        <Icon name="lucide:arrow-left" class="size-4" />
        {{ $t("admin.shell.backToApp") }}
      </NuxtLink>
    </Button>

    <ClientOnly>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button aria-label="Color Mode Menu" variant="outline" size="icon">
            <Icon
              :name="
                $colorMode.preference === 'system'
                  ? 'lucide:monitor'
                  : $colorMode.preference === 'dark'
                    ? 'lucide:moon'
                    : 'lucide:sun'
              "
              class="size-4"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem @click="$colorMode.preference = 'light'">
            {{ $t("colorMode.light") }}
          </DropdownMenuItem>
          <DropdownMenuItem @click="$colorMode.preference = 'dark'">
            {{ $t("colorMode.dark") }}
          </DropdownMenuItem>
          <DropdownMenuItem @click="$colorMode.preference = 'system'">
            {{ $t("colorMode.system") }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ClientOnly>

    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <Button size="icon" variant="outline" aria-label="Language Menu">
          <Icon name="lucide:globe" class="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          v-for="{ code, name } in availableLocales"
          :key="code"
          as-child
        >
          <NuxtLink :to="$switchLocalePath(code)">
            {{ name }}
          </NuxtLink>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>

    <ClientOnly>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button
            variant="outline"
            size="icon"
            aria-label="User Menu"
            class="text-xs font-semibold"
          >
            {{ initials }}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="min-w-48">
          <DropdownMenuLabel class="font-normal">
            <div class="truncate text-sm font-medium">{{ user?.name }}</div>
            <div class="truncate text-xs text-muted-foreground">
              {{ user?.email }}
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem as-child>
            <NuxtLink :to="localePath('/account')">
              <Icon name="lucide:user" class="size-4" />
              {{ $t("auth.userMenu.account") }}
            </NuxtLink>
          </DropdownMenuItem>
          <DropdownMenuItem as-child>
            <NuxtLink :to="localePath('/dashboard')">
              <Icon name="lucide:arrow-left" class="size-4" />
              {{ $t("admin.shell.backToApp") }}
            </NuxtLink>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem @click="onSignOut">
            <Icon name="lucide:log-out" class="size-4" />
            {{ $t("auth.userMenu.signOut") }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ClientOnly>
  </header>
</template>
```

- [ ] **Step 3: Evolve `AdminSidebar.vue`**

Replace its template and add a `mobile` prop:

```vue
<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    mobile?: boolean;
  }>(),
  {
    mobile: false,
  },
);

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
    to: localePath("/admin/workers"),
    label: t("admin.nav.workers"),
    icon: "lucide:history",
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
  <aside
    :class="[
      'shrink-0 border-r border-border bg-background',
      mobile ? 'w-full border-r-0 py-3' : 'w-60 py-3',
    ]"
  >
    <nav class="flex flex-col">
      <p
        class="px-4 pb-1 pt-2 text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70"
      >
        {{ $t("admin.nav.heading") }}
      </p>

      <template v-for="item in items" :key="item.to">
        <SheetClose v-if="mobile" as-child>
          <NuxtLink
            :to="item.to"
            :class="[
              'flex items-center gap-2.5 border-l-2 px-4 py-2 text-[13px] font-medium transition-colors',
              isActive(item.to, item.exact)
                ? 'border-primary bg-[rgb(250_255_105/0.08)] text-primary'
                : 'border-transparent text-muted-foreground hover:bg-card hover:text-foreground',
            ]"
          >
            <Icon
              :name="item.icon"
              class="size-4 shrink-0"
              :class="
                isActive(item.to, item.exact) ? 'text-primary' : 'opacity-60'
              "
            />
            <span>{{ item.label }}</span>
          </NuxtLink>
        </SheetClose>
        <NuxtLink
          v-else
          :to="item.to"
          :class="[
            'flex items-center gap-2.5 border-l-2 px-4 py-2 text-[13px] font-medium transition-colors',
            isActive(item.to, item.exact)
              ? 'border-primary bg-[rgb(250_255_105/0.08)] text-primary'
              : 'border-transparent text-muted-foreground hover:bg-card hover:text-foreground',
          ]"
        >
          <Icon
            :name="item.icon"
            class="size-4 shrink-0"
            :class="
              isActive(item.to, item.exact) ? 'text-primary' : 'opacity-60'
            "
          />
          <span>{{ item.label }}</span>
        </NuxtLink>
      </template>
    </nav>
  </aside>
</template>
```

- [ ] **Step 4: Update `app/layouts/admin.vue`**

```vue
<template>
  <div class="min-h-dvh bg-background text-foreground">
    <AdminTopbar />
    <div class="flex min-h-[calc(100dvh-3.5rem)]">
      <AdminSidebar class="hidden md:block" />
      <main class="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
        <div class="mx-auto w-full max-w-[1440px]">
          <slot />
        </div>
      </main>
    </div>
  </div>
</template>
```

- [ ] **Step 5: Run shell test to verify it passes**

Run:

```bash
pnpm vitest run app/pages/admin-shell.test.ts
```

Expected: PASS.

## Task 3: Align Admin Page Framing

**Files:**

- Modify: `app/pages/admin/index.vue`
- Modify: `app/pages/admin/users/index.vue`
- Modify: `app/pages/admin/workers.vue`
- Modify: `app/pages/admin/settings.vue`

- [ ] **Step 1: Align overview header**

Change the overview root/header classes:

```vue
<div class="space-y-6">
  <header class="flex flex-col gap-1">
```

- [ ] **Step 2: Make users header responsive**

Change the users header to:

```vue
<header class="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
```

Change the users search input class to:

```vue
class="w-full lg:max-w-xs"
```

- [ ] **Step 3: Move worker live status into the header action area**

Replace the worker header and standalone live-status block with:

```vue
<header class="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
  <div>
    <h1 class="text-3xl font-semibold">
      {{ $t("admin.workers.heading") }}
    </h1>
    <p class="mt-1 text-muted-foreground">
      {{ $t("admin.workers.subheading") }}
    </p>
  </div>
  <div class="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
    <div
      class="inline-flex w-fit items-center gap-2 rounded-md border px-3 py-1 text-xs"
      :class="
        liveConnected
          ? 'border-success/40 bg-success/10 text-success'
          : 'border-warning/40 bg-warning/10 text-warning'
      "
    >
      <span class="size-1.5 rounded-full bg-current" />
      {{
        liveConnected
          ? $t("admin.workers.live.connected")
          : liveError || $t("admin.workers.live.connecting")
      }}
    </div>
    <Button variant="outline" :loading="pending" @click="refresh()">
      <Icon name="lucide:refresh-cw" class="size-4" />
      {{ $t("admin.workers.refresh") }}
    </Button>
  </div>
</header>
```

- [ ] **Step 4: Add a filter clear action to the worker filters card**

Use the existing `clearActivityFilters()` function by changing the filters card header to:

```vue
<CardHeader class="flex flex-row items-center justify-between gap-3">
  <CardTitle>{{ $t("admin.workers.filters.heading") }}</CardTitle>
  <Button variant="ghost" size="sm" @click="clearActivityFilters">
    <Icon name="lucide:x" class="size-4" />
    {{ $t("admin.workers.filters.clear") }}
  </Button>
</CardHeader>
```

Add `clear` under `admin.workers.filters` in both locale files:

German:

```ts
clear: "Zurücksetzen",
```

English:

```ts
clear: "Clear",
```

- [ ] **Step 5: Align settings header**

Change the settings header to:

```vue
<header class="flex flex-col gap-1">
```

- [ ] **Step 6: Run targeted tests**

Run:

```bash
pnpm vitest run app/pages/admin-shell.test.ts app/pages/account-settings.test.ts
```

Expected: PASS.

## Task 4: Final Verification

**Files:**

- All modified files from prior tasks.

- [ ] **Step 1: Run typecheck**

Run:

```bash
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 2: Run git diff review**

Run:

```bash
git diff -- app/layouts/admin.vue app/components/admin/AdminTopbar.vue app/components/admin/AdminSidebar.vue app/pages/admin/index.vue app/pages/admin/users/index.vue app/pages/admin/workers.vue app/pages/admin/settings.vue app/pages/admin-shell.test.ts i18n/locales/de.ts i18n/locales/en.ts
```

Expected: Diff only contains admin shell/page framing changes and locale labels.

- [ ] **Step 3: Commit implementation files**

Stage only files changed by this plan:

```bash
git add app/layouts/admin.vue app/components/admin/AdminTopbar.vue app/components/admin/AdminSidebar.vue app/pages/admin/index.vue app/pages/admin/users/index.vue app/pages/admin/workers.vue app/pages/admin/settings.vue app/pages/admin-shell.test.ts i18n/locales/de.ts i18n/locales/en.ts docs/superpowers/plans/2026-06-17-admin-operations-shell.md
git commit -m "feat: add admin operations shell"
```

Expected: Commit succeeds without staging unrelated account settings changes.
