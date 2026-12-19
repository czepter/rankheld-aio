<script setup lang="ts">
import { formatCount } from "~~/shared/utils/detail-format";
import { RH_SERIES_COLOR, type RhSeriesColor } from "~/utils/rh-chart";
import { DELTA_TONE_CLASS, type DeltaTone } from "~~/shared/utils/rh-delta";

export type AuditBarRow = {
  key: string;
  label: string;
  sub?: string;
  count: number;
  color: RhSeriesColor;
  /** Against the previous run. */
  change?: string | null;
  tone?: DeltaTone;
  /** The row opens something; the whole row is the link. */
  to?: { path: string; query: Record<string, string> };
};

/* A short list of counts, each a bar against the largest. */
const props = defineProps<{ rows: AuditBarRow[] }>();

const max = computed(() => Math.max(1, ...props.rows.map((row) => row.count)));
const hasChange = computed(() => props.rows.some((row) => row.change));
const linked = computed(() => props.rows.some((row) => row.to));
</script>

<template>
  <ul class="max-w-[640px]">
    <li
      v-for="row in rows"
      :key="row.key"
      class="relative flex items-center gap-3 border-b border-line-soft py-2.5 last:border-b-0 sm:gap-4"
    >
      <div class="min-w-0 flex-1">
        <NuxtLink
          v-if="row.to"
          :to="row.to"
          class="text-[15px] text-fg after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:outline-ring"
        >
          {{ row.label }}
        </NuxtLink>
        <span v-else class="text-[15px] text-fg">{{ row.label }}</span>
        <div v-if="row.sub" class="text-[13px] text-fg-2">{{ row.sub }}</div>
      </div>
      <span
        class="block h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-track sm:w-[180px]"
        aria-hidden="true"
      >
        <span
          v-if="row.count > 0"
          class="block h-full min-w-1.5 rounded-full"
          :style="{
            width: `${(row.count / max) * 100}%`,
            background: RH_SERIES_COLOR[row.color],
          }"
        />
      </span>
      <span
        class="min-w-9 shrink-0 text-right text-[15px] text-fg tabular-nums"
      >
        {{ formatCount(row.count) }}
      </span>
      <span
        v-if="hasChange"
        class="w-11 shrink-0 text-right text-[13px] tabular-nums"
        :class="DELTA_TONE_CLASS[row.tone ?? 'neutral']"
      >
        {{ row.change ?? "" }}
      </span>
      <Icon
        v-if="linked"
        name="lucide:chevron-right"
        class="size-4 shrink-0 text-fg-3"
        aria-hidden="true"
      />
    </li>
  </ul>
</template>
