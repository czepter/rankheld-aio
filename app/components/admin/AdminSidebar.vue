<script setup lang="ts">
withDefaults(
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
    to: localePath("/admin/invitations"),
    label: t("admin.nav.invitations"),
    icon: "lucide:mail-plus",
  },
  {
    to: localePath("/admin/workers"),
    label: t("admin.nav.workers"),
    icon: "lucide:history",
  },
  {
    to: localePath("/admin/dataforseo"),
    label: t("admin.nav.dataforseo"),
    icon: "lucide:banknote",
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

const itemClass = (active: boolean) => [
  "flex h-8 items-center gap-2 rounded-sm px-2 text-[13px] transition-colors",
  active
    ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
    : "text-sidebar-foreground hover:bg-sidebar-accent/40",
];
</script>

<template>
  <aside
    :class="[
      'flex flex-col overflow-y-auto border-sidebar-border bg-sidebar text-sidebar-foreground',
      mobile ? 'w-full border-r-0' : 'h-full w-64 border-r',
    ]"
  >
    <NuxtLink
      v-if="!mobile"
      :to="localePath('/admin')"
      class="flex h-14 shrink-0 items-center gap-2 px-3 no-underline"
    >
      <span
        class="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
      >
        <Icon name="lucide:shield" class="size-4" />
      </span>
      <span class="min-w-0">
        <span class="block truncate text-sm font-semibold">
          {{ $t("admin.shell.controlPlane") }}
        </span>
        <span class="block truncate text-[11px] text-muted-foreground">
          {{ $t("admin.shell.operations") }}
        </span>
      </span>
    </NuxtLink>

    <nav class="flex-1 px-2 pb-2">
      <p class="px-2 pt-2.5 pb-1 text-[11px] text-muted-foreground">
        {{ $t("admin.nav.heading") }}
      </p>

      <template v-for="item in items" :key="item.to">
        <SheetClose v-if="mobile" as-child>
          <NuxtLink
            :to="item.to"
            :class="itemClass(isActive(item.to, item.exact))"
          >
            <Icon
              :name="item.icon"
              class="size-4 shrink-0"
              :class="
                isActive(item.to, item.exact) ? 'opacity-100' : 'opacity-70'
              "
            />
            <span>{{ item.label }}</span>
          </NuxtLink>
        </SheetClose>
        <NuxtLink
          v-else
          :to="item.to"
          :class="itemClass(isActive(item.to, item.exact))"
        >
          <Icon
            :name="item.icon"
            class="size-4 shrink-0"
            :class="
              isActive(item.to, item.exact) ? 'opacity-100' : 'opacity-70'
            "
          />
          <span>{{ item.label }}</span>
        </NuxtLink>
      </template>
    </nav>

    <div class="mt-auto shrink-0 border-t border-sidebar-border p-2">
      <SheetClose v-if="mobile" as-child>
        <NuxtLink :to="localePath('/dashboard')" :class="itemClass(false)">
          <Icon name="lucide:arrow-left" class="size-4 shrink-0 opacity-70" />
          <span>{{ $t("admin.shell.backToApp") }}</span>
        </NuxtLink>
      </SheetClose>
      <NuxtLink v-else :to="localePath('/dashboard')" :class="itemClass(false)">
        <Icon name="lucide:arrow-left" class="size-4 shrink-0 opacity-70" />
        <span>{{ $t("admin.shell.backToApp") }}</span>
      </NuxtLink>
    </div>
  </aside>
</template>
