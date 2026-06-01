<script setup lang="ts">
defineProps<{
  title: string;
  eyebrow?: string;
  crumbs?: Array<{ label: string; to?: string }>;
}>();
</script>

<template>
  <header class="border-b border-border px-6 py-4">
    <nav
      v-if="crumbs?.length"
      class="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground"
      aria-label="Breadcrumb"
    >
      <template
        v-for="(crumb, index) in crumbs"
        :key="`${crumb.label}-${index}`"
      >
        <NuxtLink
          v-if="crumb.to"
          :to="crumb.to"
          class="transition-colors hover:text-primary"
        >
          {{ crumb.label }}
        </NuxtLink>
        <span v-else class="text-foreground">{{ crumb.label }}</span>
        <Icon
          v-if="index < crumbs.length - 1"
          name="lucide:chevron-right"
          class="size-3"
          aria-hidden="true"
        />
      </template>
    </nav>

    <p
      v-if="eyebrow"
      class="mb-1 font-mono text-[11px] font-semibold uppercase text-muted-foreground"
    >
      {{ eyebrow }}
    </p>
    <h1 class="text-lg font-bold tracking-tight text-foreground">
      {{ title }}
    </h1>
  </header>
</template>
