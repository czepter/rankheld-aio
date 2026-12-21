<script setup lang="ts">
/* One search term: its figures and twelve months. The picked card drives the table. */
import { computed } from "vue";

import {
  formatFigure,
  formatShortStamp,
  monthBars,
} from "~/utils/research-keywords";
import { formatCpc } from "~/utils/research-ui";
import type { KeywordSeedResult } from "~~/shared/types/keyword-research";

const props = defineProps<{
  seed: KeywordSeedResult;
  selected: boolean;
  /** The picked market has no difficulty and intent. */
  basic?: boolean;
}>();
defineEmits<{ select: [] }>();

const { t, locale } = useI18n();

const ideas = computed(() => {
  const { returned, requested } = props.seed;
  const count = formatFigure(returned, locale.value);
  return returned < requested
    ? t("research.keywords.card.ideasOf", {
        count,
        requested: formatFigure(requested, locale.value),
      })
    : t("research.keywords.card.ideas", { count }, returned);
});

const chip = computed(() =>
  props.seed.cached && !props.seed.stale && props.seed.fetchedAt
    ? t("research.keywords.card.cached", {
        date: formatShortStamp(props.seed.fetchedAt, locale.value),
      })
    : null,
);

const figures = computed(() => {
  const overview = props.seed.overview;
  return [
    {
      key: "volume",
      label: t("research.keywords.columns.volume"),
      value: formatFigure(overview?.volume, locale.value),
    },
    {
      key: "cpc",
      label: t("research.keywords.columns.cpc"),
      value: formatCpc(overview?.cpc, locale.value),
    },
    ...(props.basic
      ? []
      : [
          {
            key: "difficulty",
            label: t("research.keywords.columns.difficulty"),
            value: formatFigure(overview?.difficulty, locale.value),
          },
        ]),
  ];
});

const bars = computed(() =>
  monthBars(props.seed.overview?.monthlySearches, locale.value),
);
const max = computed(() =>
  Math.max(1, ...bars.value.map((bar) => bar.value ?? 0)),
);
</script>

<template>
  <button
    type="button"
    class="flex min-w-0 cursor-pointer flex-col gap-3.5 rounded-lg border bg-card p-4 text-left shadow-card focus-visible:outline-2 focus-visible:outline-ring sm:p-5"
    :class="selected ? 'border-fg-2 ring-1 ring-fg-2' : 'border-line'"
    :aria-pressed="selected"
    data-seed-card
    @click="$emit('select')"
  >
    <span class="flex w-full items-start justify-between gap-3">
      <span class="min-w-0">
        <span class="block truncate text-[15px] font-medium text-fg">{{
          seed.seed
        }}</span>
        <span class="mt-0.5 block text-[13px] text-fg-2">{{ ideas }}</span>
      </span>
      <RhChip v-if="chip">{{ chip }}</RhChip>
    </span>

    <span class="grid w-full grid-cols-2 gap-3 sm:flex sm:justify-between">
      <span v-for="figure in figures" :key="figure.key" class="block">
        <span class="block text-[13px] text-fg-2">{{ figure.label }}</span>
        <span
          class="block min-h-8 text-[22px] leading-8 font-medium text-fg tabular-nums"
          >{{ figure.value }}</span
        >
      </span>
      <span v-if="!basic" class="block">
        <span class="block text-[13px] text-fg-2">{{
          $t("research.keywords.columns.intent")
        }}</span>
        <span class="flex min-h-8 items-center">
          <RhChip v-if="seed.overview?.intent">{{
            $t(`intent.${seed.overview.intent}`)
          }}</RhChip>
        </span>
      </span>
    </span>

    <span
      v-if="bars.length"
      class="grid w-full grid-cols-12 gap-1.5 border-t border-line-soft pt-1"
    >
      <span
        v-for="bar in bars"
        :key="bar.month"
        class="flex min-w-0 flex-col items-center gap-1.5"
        :title="formatFigure(bar.value, locale) || undefined"
      >
        <span class="flex h-10 w-full items-end">
          <span
            class="block w-full rounded-t-[2px] bg-blue"
            :style="{ height: `${((bar.value ?? 0) / max) * 100}%` }"
          />
        </span>
        <span class="text-[11.5px] text-fg-3">{{ bar.label }}</span>
      </span>
    </span>
  </button>
</template>
