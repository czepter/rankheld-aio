<script setup lang="ts">
import type { RecommendationDoneCard } from "~~/shared/types/recommendations";
import {
  EFFECT_DAYS,
  effectDirection,
  effectProgressPct,
  pagePath,
  formatDayMonth,
} from "~/utils/recommendations";

/* A finished card: what was done, then 28 days before against after. */
const props = defineProps<{ item: RecommendationDoneCard }>();

const { t, locale } = useI18n();

const number = (value: number, digits = 0) =>
  new Intl.NumberFormat(locale.value, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);

const effect = computed(() => props.item.effect);
const measuring = computed(() => effect.value.verdict === "measuring");
const direction = computed(() =>
  effectDirection(effect.value.before, effect.value.after),
);
const names = computed(() =>
  props.item.steps
    .map((step) => t(`recommendations.steps.${step.key}.name`))
    .join(", "),
);
const position = (value: number | null) =>
  value === null ? "–" : number(value, 1);

const UP = "text-green";
const verdictClass = computed(() =>
  effect.value.verdict === "worked"
    ? UP
    : effect.value.verdict === "worse"
      ? "text-red"
      : "text-fg-2",
);
</script>

<template>
  <li
    class="grid gap-x-[18px] gap-y-2 border-b border-line-soft px-1 py-[13px] text-sm last:border-b-0 md:grid-cols-[minmax(0,1fr)_150px_150px_190px] md:items-center"
  >
    <div class="min-w-0">
      <p class="truncate font-mono text-[14px] text-fg" :title="item.pageUrl">
        {{ pagePath(item.pageUrl) }}
      </p>
      <p class="mt-[3px] text-[13px] text-fg-2">
        {{
          t("recommendations.effect.since", {
            steps: names,
            date: formatDayMonth(item.cutoff, locale),
          })
        }}
      </p>
    </div>
    <p class="tabular-nums md:text-right">
      {{
        t("recommendations.effect.clicks", {
          before: number(effect.before.clicks),
          after: number(effect.after.clicks),
        })
      }}
      <small v-if="measuring" class="block text-[12.5px] text-fg-3">{{
        t("recommendations.effect.sofar")
      }}</small>
      <small
        v-else
        class="block text-[12.5px]"
        :class="direction.clicks === 'up' ? UP : 'text-fg-3'"
      >
        {{
          direction.clicks === "up"
            ? "↑"
            : direction.clicks === "down"
              ? "↓"
              : ""
        }}
      </small>
    </p>
    <p class="tabular-nums md:text-right">
      {{
        t("recommendations.effect.position", {
          before: position(effect.before.position),
          after: position(effect.after.position),
        })
      }}
      <small
        class="block text-[12.5px]"
        :class="direction.position === 'up' ? UP : 'text-fg-3'"
      >
        <template v-if="measuring">{{
          t("recommendations.effect.sofar")
        }}</template>
        <template v-else>{{
          direction.position === "up"
            ? "↑"
            : direction.position === "down"
              ? "↓"
              : ""
        }}</template>
      </small>
    </p>
    <div class="text-[13.5px] md:text-right">
      <template v-if="measuring">
        <span class="text-fg-2">{{
          t("recommendations.effect.measuring", {
            day: Math.max(1, effect.daysMeasured),
            total: EFFECT_DAYS,
          })
        }}</span>
        <span class="mt-1.5 block">
          <RhMeter :pct="effectProgressPct(effect.daysMeasured)" />
        </span>
      </template>
      <span v-else :class="verdictClass">{{
        t(`recommendations.effect.verdict.${effect.verdict}`)
      }}</span>
    </div>
  </li>
</template>
