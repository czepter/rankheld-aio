<script setup lang="ts">
import type { Cell } from "~~/shared/utils/page-comparison-rows";
import { toneClass } from "~~/shared/utils/page-comparison-standing-view";
import { lightClass } from "~~/shared/utils/page-comparison-lighthouse";
import type { ColumnColor } from "~~/shared/utils/page-comparison-columns";

withDefaults(defineProps<{ cell: Cell; color?: ColumnColor }>(), {
  color: "blue",
});
</script>

<template>
  <div
    class="min-w-0 text-[14.5px]"
    :class="cell.na ? 'text-fg-3' : toneClass(cell.tone)"
  >
    <template v-if="cell.na">–</template>
    <span
      v-else-if="cell.kind === 'yesno'"
      class="inline-flex items-center gap-[5px]"
    >
      <Icon
        :name="cell.yes ? 'lucide:check' : 'lucide:x'"
        class="size-3.5 shrink-0"
        :class="cell.yes ? 'text-success' : 'text-fg-3'"
        aria-hidden="true"
      />
      <span v-if="cell.text">{{ cell.text }}</span>
    </span>
    <span
      v-else-if="cell.kind === 'light'"
      class="inline-flex items-center gap-2"
    >
      <span
        class="size-2.5 shrink-0 rounded-full"
        :class="lightClass(cell.light ?? null)"
        aria-hidden="true"
      />
      {{ cell.text }}
    </span>
    <span v-else-if="cell.kind === 'bar'" class="flex items-center gap-2.5">
      <span class="w-7 shrink-0 text-right tabular-nums">{{ cell.text }}</span>
      <span class="min-w-0 max-w-[170px] flex-1">
        <RhMeter :pct="cell.pct ?? 0" :color="color" />
      </span>
    </span>
    <span v-else-if="cell.kind === 'chips'" class="flex flex-wrap gap-1.5">
      <RhChip v-for="chip in cell.chips" :key="chip">{{ chip }}</RhChip>
    </span>
    <template v-else>
      {{ cell.text }}
      <span
        v-if="cell.sub"
        class="mt-0.5 block text-[12.5px] font-normal text-fg-3"
        >{{ cell.sub }}</span
      >
    </template>
  </div>
</template>
