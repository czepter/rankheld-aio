<script setup lang="ts">
import { COLUMN_COLOR } from "~~/shared/utils/page-comparison-columns";
import type { CompareRow } from "~~/shared/utils/page-comparison-rows";

const props = defineProps<{ row: CompareRow; cols: 2 | 3 }>();

const GRID = {
  2: "md:grid-cols-[minmax(0,1.1fr)_repeat(2,minmax(0,1fr))]",
  3: "md:grid-cols-[minmax(0,1.1fr)_repeat(3,minmax(0,1fr))]",
} as const;
const CELLS = { 2: "grid-cols-2", 3: "grid-cols-3" } as const;
const spans = computed(() => props.row.rowKind === "span");
</script>

<template>
  <!-- On a phone the label has a line of its own and the cells share the next
       one; from md on the cells become columns of the row. -->
  <div
    class="grid gap-x-6 gap-y-2 border-b border-line-soft py-3 last:border-b-0 md:items-baseline"
    :class="GRID[cols]"
  >
    <div class="min-w-0 text-[14.5px] text-fg-2">
      {{ row.label }}
      <div v-if="row.sub" class="mt-0.5 text-[12.5px] text-fg-3">
        {{ row.sub }}
      </div>
      <div v-if="$slots['label-action']" class="mt-2">
        <slot name="label-action" />
      </div>
    </div>
    <div v-if="spans" class="min-w-0 md:col-start-2 md:-col-end-1">
      <slot />
    </div>
    <div v-else class="grid gap-x-3 gap-y-2 md:contents" :class="CELLS[cols]">
      <div
        v-for="cell in row.cells"
        :key="cell.slot"
        class="flex min-w-0 items-baseline gap-2"
      >
        <AppPageComparisonSwatch
          :color="COLUMN_COLOR[cell.slot] ?? 'grey'"
          class="md:hidden"
        />
        <AppPageComparisonCell
          :cell="cell"
          :color="COLUMN_COLOR[cell.slot] ?? 'grey'"
          class="min-w-0 flex-1"
        />
      </div>
    </div>
  </div>
</template>
