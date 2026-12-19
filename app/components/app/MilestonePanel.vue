<script setup lang="ts">
import { formatCount, formatIsoDay } from "~~/shared/utils/detail-format";
import { formatShortDay } from "~/utils/rh-chart";
import type { MilestoneTrack } from "~~/shared/types/milestones";
import {
  MILESTONE_STEP_KEYS,
  lastDays,
  lastReached,
  nextLevel,
} from "~~/shared/utils/milestones";

/* What an open tile shows: where the track stands, and its course against the
   levels. The data holds every day; the switch only cuts it. */
const props = defineProps<{ track: MilestoneTrack }>();

const { t, locale } = useI18n();

const RECENT_DAYS = 90;
const range = ref<"recent" | "all">("all");
const options = computed(() => [
  { value: "recent", label: t("milestones.range.days90") },
  { value: "all", label: t("milestones.range.all") },
]);

const series = computed(() =>
  range.value === "recent"
    ? lastDays(props.track.series, RECENT_DAYS)
    : props.track.series,
);
const next = computed(() => nextLevel(props.track.levels));
const last = computed(() => lastReached(props.track.levels));
const label = computed(() => t(`milestones.tracks.${props.track.key}.tile`));
</script>

<template>
  <div data-detail-panel>
    <div class="flex flex-wrap items-end gap-x-10 gap-y-3">
      <div v-if="next">
        <p class="text-[13px] text-fg-2">
          {{ t("milestones.figures.next") }}
        </p>
        <p class="mt-[3px] text-[17px] font-medium whitespace-nowrap text-fg">
          {{ formatCount(next.value, locale) }}
        </p>
      </div>
      <div v-if="last">
        <p class="text-[13px] text-fg-2">
          {{ t("milestones.figures.last") }}
        </p>
        <p class="mt-[3px] text-[17px] font-medium whitespace-nowrap text-fg">
          {{ formatCount(last.value, locale) }}
          <small class="ml-1 text-[13px] font-normal text-fg-2">
            <span class="md:hidden">{{
              formatShortDay(last.reachedOn, locale)
            }}</span>
            <span class="hidden md:inline">{{
              formatIsoDay(last.reachedOn, locale)
            }}</span>
          </small>
        </p>
      </div>
      <div v-if="track.best" class="hidden md:block">
        <p class="text-[13px] text-fg-2">{{ t("milestones.figures.best") }}</p>
        <p class="mt-[3px] text-[17px] font-medium whitespace-nowrap text-fg">
          {{ formatCount(track.best.value, locale) }}
          <small class="ml-1 text-[13px] font-normal text-fg-2">{{
            formatIsoDay(track.best.date, locale)
          }}</small>
        </p>
      </div>
      <div class="hidden flex-1 justify-end md:flex">
        <RhSegmented
          v-model="range"
          :options="options"
          :label="t('milestones.range.label')"
        />
      </div>
    </div>
    <AppMilestoneChart
      :series="series"
      :levels="track.levels"
      :step="MILESTONE_STEP_KEYS.includes(track.key)"
      :summary="t('milestones.chart', { label })"
    />
  </div>
</template>
