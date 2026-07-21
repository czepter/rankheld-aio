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
