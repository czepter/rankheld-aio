<script setup lang="ts">
import { computed } from "vue";
import type { TrackedKeywordCompetitorSummary } from "~~/shared/types/serp-rankings";

const props = defineProps<{ summary: TrackedKeywordCompetitorSummary }>();

const { t } = useI18n();

const top = computed(() => props.summary.top);

const displayName = computed(() => top.value?.label ?? top.value?.domain ?? "");

// placesAhead is positive when the competitor outranks the own result and
// null when either side is unranked (see matchKeywordCompetitors).
const rankColorClass = computed(() => {
  const places = top.value?.placesAhead;
  // No comparison (own result unranked)
  if (places === null || places === undefined) return "text-muted-foreground";
  return places > 0 ? "text-destructive" : "text-success";
});

const distanceLabel = computed(() => {
  const places = top.value?.placesAhead ?? null;
  if (places === null) return null;
  return places > 0
    ? t("serp.keywordsPage.competitor.aheadOfYou", { count: places })
    : t("serp.keywordsPage.competitor.behindYou", { count: -places });
});

const countLabel = computed(() =>
  t("serp.keywordsPage.competitor.aheadCount", {
    ahead: props.summary.ahead,
    total: props.summary.onSerp,
  }),
);
</script>

<template>
  <div v-if="top" class="min-w-0">
    <div class="flex items-baseline gap-1.5 truncate text-[13px]">
      <span
        class="font-mono font-semibold"
        :class="rankColorClass"
        >#{{ top.rank }}</span
      >
      <span class="truncate text-foreground" :title="top.label ?? top.domain">{{
        displayName
      }}</span>
    </div>
    <div class="truncate text-[11px] text-muted-foreground">
      <template v-if="distanceLabel">{{ distanceLabel }} · </template
      >{{ countLabel }}
    </div>
  </div>
  <span v-else class="text-[11px] italic text-muted-foreground/70">{{
    t("serp.keywordsPage.competitor.noneOnSerp")
  }}</span>
</template>
