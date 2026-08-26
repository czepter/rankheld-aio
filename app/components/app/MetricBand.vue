<script setup lang="ts">
defineProps<{
  label: string;
  /** Literal hex of the Bereich, matching the source colours used on the chart. */
  color: string;
  meta?: string;
  to?: string;
  ctaLabel?: string;
  /** Tile columns in the right-hand hairline grid. */
  cols: number;
}>();
</script>

<template>
  <div class="prototype-card overflow-hidden">
    <div class="grid" style="grid-template-columns: 180px minmax(0, 1fr)">
      <div
        class="flex flex-col justify-center gap-1.5 border-r border-border bg-secondary/40 px-4 py-3"
      >
        <div class="flex items-center gap-2">
          <span
            class="size-[7px] shrink-0 rounded-full"
            :style="{ backgroundColor: color }"
            aria-hidden="true"
          />
          <span class="text-[13px] font-semibold">{{ label }}</span>
        </div>
        <p v-if="meta" class="text-[11px] text-muted-foreground">{{ meta }}</p>
        <NuxtLink
          v-if="to"
          :to="to"
          class="inline-flex items-center gap-1 text-[11px] font-medium text-primary transition-colors hover:text-primary/80"
        >
          {{ ctaLabel ?? "Dashboard" }}
          <Icon
            name="lucide:arrow-up-right"
            class="size-3"
            aria-hidden="true"
          />
        </NuxtLink>
      </div>
      <div
        class="grid gap-px bg-border"
        :style="{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }"
      >
        <slot />
      </div>
    </div>
  </div>
</template>
