<script setup lang="ts">
const route = useRoute();
const localePath = useLocalePath();
const { user } = useAuth();
const { projects } = await useProjectData();

const projectId = computed(() => route.params.project as string | undefined);
const currentProject = computed(() =>
  projectId.value
    ? (projects.value.find((p) => p.id === projectId.value) ?? null)
    : null,
);

const initials = computed(() => {
  const name = user.value?.name ?? user.value?.email ?? "?";
  return name.slice(0, 2).toUpperCase();
});
</script>

<template>
  <header
    class="sticky top-0 z-50 flex items-center gap-3 px-5 border-b border-border bg-background"
    style="height: 56px"
  >
    <!-- Logo -->
    <NuxtLink
      :to="localePath('/dashboard')"
      class="flex items-center gap-2 shrink-0 no-underline"
    >
      <span
        class="flex items-center justify-center rounded-sm bg-primary text-primary-foreground"
        style="width: 28px; height: 28px"
      >
        <Icon name="lucide:bar-chart-2" class="size-4" />
      </span>
      <span class="text-sm font-bold tracking-tight text-foreground"
        >Search Console</span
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
          Properties
        </NuxtLink>
        <Icon name="lucide:chevron-right" class="size-3.5" />
        <span
          class="rounded-sm border border-border bg-card px-2 py-1 font-mono text-xs text-foreground"
        >
          {{ currentProject?.name ?? currentProject?.domain }}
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
