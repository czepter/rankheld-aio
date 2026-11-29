<script setup lang="ts">
const localePath = useLocalePath();
const { user } = useAuth();
const { breadcrumb } = useAppNav();

const initials = computed(() => {
  const name = user.value?.name ?? user.value?.email ?? "?";
  return name.slice(0, 2).toUpperCase();
});
</script>

<template>
  <header
    class="sticky top-0 z-50 flex items-center gap-2 border-b border-border bg-background px-4"
    style="height: 56px"
  >
    <!-- The brand and the project selector both live in the sidebar now. -->
    <nav
      v-if="breadcrumb.leaf"
      class="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground"
      aria-label="Breadcrumb"
    >
      <template v-if="breadcrumb.parent">
        <span class="truncate">{{ breadcrumb.parent }}</span>
        <Icon
          name="lucide:chevron-right"
          class="size-3.5 shrink-0 opacity-50"
          aria-hidden="true"
        />
      </template>
      <span class="truncate font-medium text-foreground">
        {{ breadcrumb.leaf }}
      </span>
    </nav>

    <span class="flex-1" />

    <AppThemeSwitch />

    <NuxtLink
      :to="localePath('/account')"
      class="flex size-8 items-center justify-center rounded-full border border-border bg-card text-[11px] font-semibold text-muted-foreground transition-colors hover:border-primary hover:text-primary"
      aria-label="Account"
    >
      {{ initials }}
    </NuxtLink>
  </header>
</template>
