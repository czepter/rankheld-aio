<script setup lang="ts">
export type DistributionBarRow = {
  label: string;
  value: string | number;
  /** 0-100. Callers compute the share; the component never divides. */
  pct: number;
  /** Literal hex, not a CSS variable — these bars sit next to chart series and must match them in both themes. */
  color: string;
};

defineProps<{
  rows: readonly DistributionBarRow[];
  emptyText?: string;
}>();

const clamp = (pct: number) => Math.max(0, Math.min(100, pct));
</script>

<template>
  <div v-if="rows.length" class="divide-y divide-border">
    <div
      v-for="row in rows"
      :key="row.label"
      class="flex items-center gap-3 px-4 py-2"
    >
      <span
        class="w-[74px] shrink-0 tabular-nums text-xs text-muted-foreground"
        >{{ row.label }}</span
      >
      <span class="h-2 flex-1 overflow-hidden rounded-sm bg-muted">
        <span
          class="block h-2 rounded-sm"
          :style="{ width: `${clamp(row.pct)}%`, backgroundColor: row.color }"
        />
      </span>
      <span class="w-[52px] shrink-0 text-right tabular-nums text-xs">{{
        row.value
      }}</span>
    </div>
  </div>
  <p v-else class="px-4 py-4 text-sm text-muted-foreground">
    {{ emptyText ?? "Keine Daten im ausgewählten Zeitraum." }}
  </p>
</template>
