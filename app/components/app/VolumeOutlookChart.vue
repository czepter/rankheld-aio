<script setup lang="ts">
/* One bar per month with its number: the measured ones solid, the expected
   ones outlined. */
import { formatCount } from "~~/shared/utils/detail-format";
import { formatOutlookMonth, type OutlookMonth } from "~/utils/volume-outlook";

const props = defineProps<{
  months: OutlookMonth[];
  locale: string;
  /** What the chart shows, read out in place of the drawing. */
  summary: string;
}>();

const max = computed(() =>
  Math.max(1, ...props.months.map((month) => month.value ?? 0)),
);
/* Side by side where there is room, else the expected year below. */
const halves = computed(() =>
  (["measured", "expected"] as const).map((key) => ({
    key,
    months: props.months.filter(
      (month) => month.expected === (key === "expected"),
    ),
  })),
);
const exact = (month: OutlookMonth) =>
  month.value === null ? "—" : formatCount(month.value, props.locale);
/* Short above a bar from a thousand on; hover and table keep every digit. */
const short = (month: OutlookMonth) => {
  const { value } = month;
  if (value === null || value < 1000) return exact(month);
  const step = value < 10000 ? 10 : 1;
  const thousands = Math.round((value / 1000) * step) / step;
  return `${formatCount(thousands, props.locale)}k`;
};
/* The year stands under the first bar of a half and under each January. */
const showYear = (month: OutlookMonth, index: number) =>
  index === 0 || month.month === 1;
</script>

<template>
  <div class="@container" role="img" :aria-label="summary">
    <div class="grid gap-y-5 @3xl:grid-cols-2" aria-hidden="true">
      <div
        v-for="half in halves"
        :key="half.key"
        class="min-w-0"
        :class="
          half.key === 'expected'
            ? '@3xl:border-l @3xl:border-dashed @3xl:border-line'
            : ''
        "
        :data-half="half.key"
      >
        <p
          class="mb-2.5 text-[13px] text-fg-2"
          :class="half.key === 'expected' ? '@3xl:pl-3' : ''"
        >
          {{ $t(`detail.keyword.volume.${half.key}`) }}
        </p>
        <div class="grid grid-cols-12">
          <div
            v-for="(month, index) in half.months"
            :key="`${month.year}-${month.month}`"
            class="flex min-w-0 flex-col items-center"
            :title="`${formatOutlookMonth(month, locale)}: ${exact(month)}`"
          >
            <span
              class="flex h-[170px] w-full flex-col items-center justify-end"
            >
              <span class="mb-1 text-[11px] text-fg-2 @3xl:text-[12px]">
                {{ short(month) }}
              </span>
              <span
                v-if="month.value"
                class="block w-[62%] rounded-t-[3px]"
                :class="
                  month.expected
                    ? 'border border-b-0 border-dashed border-blue bg-blue/20'
                    : 'bg-blue'
                "
                :style="{ height: `${(month.value / max) * 140}px` }"
              />
            </span>
            <span
              class="h-[42px] self-stretch border-t border-line pt-1.5 text-center text-[11px] text-fg-2 @3xl:text-[12px]"
            >
              {{ formatOutlookMonth(month, locale, { year: false }) }}
              <span
                v-if="showYear(month, index)"
                class="text-[11px] text-fg-3"
                :class="index === 1 ? 'hidden @3xl:block' : 'block'"
              >
                {{ month.year }}
              </span>
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
