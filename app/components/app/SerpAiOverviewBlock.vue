<script setup lang="ts">
import type { AiOverviewSummary } from "~/utils/serp-snapshot-insights";

/* The AI overview as the head of the list: who it cites and whether that is
   the project. The answer text is not stored, so it is not shown. */
const props = defineProps<{
  summary: AiOverviewSummary;
  /** Days in the selected range; null when the detail has no count. */
  days: { measuredDays: number; onPageDays: number } | null;
}>();

const { t } = useI18n();
const count = computed(() => props.summary.sources.length);
</script>

<template>
  <div
    class="mb-2.5 min-w-0 rounded-md border border-dashed border-dash px-3 py-2 text-[13.5px] text-fg-2"
    data-ai-overview
  >
    <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span class="min-w-0 flex-1">
        <b class="font-medium text-fg">{{
          t("serp.detail.snapshot.aiOverview.title")
        }}</b>
        <template v-if="count > 0">
          ·
          {{ t("serp.detail.snapshot.aiOverview.cites", { count }, count) }}
          ·
          <span
            :class="summary.citesOwn ? 'font-medium text-blue-ink' : 'text-amber'"
            >{{
              t(
                summary.citesOwn
                  ? "serp.detail.snapshot.aiOverview.ownYes"
                  : "serp.detail.snapshot.aiOverview.ownNot",
              )
            }}</span
          >
        </template>
      </span>
      <span v-if="days && days.measuredDays > 0" class="text-fg-3">{{
        t("serp.detail.snapshot.aiOverview.days", {
          on: days.onPageDays,
          total: days.measuredDays,
        })
      }}</span>
    </div>
    <ul v-if="count > 0" class="mt-2 flex flex-wrap gap-1.5">
      <li
        v-for="source in summary.sources"
        :key="source.domain"
        class="max-w-full"
      >
        <RhChip :tone="source.own ? 'blue' : 'neutral'" class="max-w-full">
          <span class="truncate">{{
            source.competitor && !source.own
              ? t("serp.detail.snapshot.aiOverview.competitorSource", {
                  domain: source.domain,
                })
              : source.domain
          }}</span>
        </RhChip>
      </li>
    </ul>
  </div>
</template>
