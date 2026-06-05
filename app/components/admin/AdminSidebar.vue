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
    class="w-56 shrink-0 border-r bg-card/40 backdrop-blur-sm py-6 flex flex-col gap-1 sticky top-0 self-start"
  >
    <p
      class="px-4 mb-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider"
    >
      {{ $t("admin.nav.heading") }}
    </p>
    <nav class="flex flex-col gap-0.5 px-2">
      <NuxtLink
        v-for="item in items"
        :key="item.to"
        :to="item.to"
        :class="[
          'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
          isActive(item.to, item.exact)
            ? 'bg-primary/10 text-primary font-medium'
            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
        ]"
      >
        <Icon :name="item.icon" class="size-4" />
        <span>{{ item.label }}</span>
      </NuxtLink>
    </nav>
  </aside>
</template>
