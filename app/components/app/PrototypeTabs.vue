<script setup lang="ts">
defineProps<{
  tabs: Array<{ label: string; to?: string; active?: boolean }>;
}>();
</script>

<template>
  <div class="flex h-9 items-center border-b border-border px-4">
    <component
      :is="tab.to ? 'NuxtLink' : 'span'"
      v-for="tab in tabs"
      :key="tab.label"
      :to="tab.to"
      :aria-disabled="tab.to ? undefined : true"
      :class="[
        'flex h-9 items-center border-b px-3 text-[13px] font-medium transition-colors',
        tab.active
          ? 'border-primary text-primary'
          : [
              'border-transparent text-muted-foreground',
              tab.to ? 'hover:text-foreground' : 'cursor-default opacity-70',
            ],
      ]"
    >
      {{ tab.label }}
    </component>
  </div>
</template>
