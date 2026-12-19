<script setup lang="ts">
import {
  COLUMN_BORDER_CLASS,
  type ColumnModel,
} from "~~/shared/utils/page-comparison-columns";

defineProps<{ column: ColumnModel; running?: boolean }>();
</script>

<template>
  <div
    class="min-w-0 border-t-[3px] pt-2.5 max-md:flex max-md:flex-wrap max-md:items-baseline max-md:gap-x-3 max-md:border-t-0 max-md:border-l-[3px] max-md:pt-0 max-md:pl-3"
    :class="COLUMN_BORDER_CLASS[column.color]"
  >
    <div class="flex min-w-0 items-center gap-2 text-[15px] font-medium">
      <span class="truncate">{{ column.domain }}</span>
      <RhChip v-if="column.isOwn" tone="blue" class="h-5 shrink-0 px-2 text-xs">
        {{ $t("pageComparison.you") }}
      </RhChip>
    </div>
    <p
      class="mt-[3px] hidden truncate font-mono text-[12.5px] text-fg-2 md:block"
      :title="column.path"
    >
      {{ column.path }}
    </p>
    <div
      class="mt-1.5 flex flex-wrap max-md:mt-0 items-baseline gap-x-2 text-[13px] text-fg-2"
    >
      <span class="text-[26px] leading-none font-medium text-fg">
        {{ column.scoreText }}
      </span>
      <span>{{ column.subText }}</span>
    </div>
    <RhMeter
      v-if="running"
      class="mt-2.5"
      :pct="column.progressPct"
      :color="column.color"
    />
  </div>
</template>
