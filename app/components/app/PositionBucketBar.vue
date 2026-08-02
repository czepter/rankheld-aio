<script setup lang="ts">
/**
 * Replaces AppPrototypeDistributionBar on SERP pages: that component only
 * has 3 slots, so rank 11-100 got folded together with fully-unranked
 * keywords — a project where nothing ranks top-10 renders a solid red bar
 * with no legend explaining why. Five segments here, matching the real
 * top-20 fetch depth (DATAFORSEO_SERP_DEPTH), plus a legend row so the bar
 * is legible on its own.
 */
const props = defineProps<{
  top3: number;
  top4to10: number;
  top11to20: number;
  unranked: number;
  pending: number;
}>();

const { t } = useI18n();

const segments = computed(() => [
  { key: "top3", value: props.top3, className: "bg-success", label: t("serp.rankings.positionBuckets.top3") },
  { key: "top4to10", value: props.top4to10, className: "bg-primary", label: t("serp.rankings.positionBuckets.top4to10") },
  { key: "top11to20", value: props.top11to20, className: "bg-warning", label: t("serp.rankings.positionBuckets.top11to20") },
  { key: "unranked", value: props.unranked, className: "bg-destructive", label: t("serp.rankings.positionBuckets.unranked") },
  { key: "pending", value: props.pending, className: "bg-muted-foreground/40", label: t("serp.rankings.positionBuckets.pending") },
]);

const total = computed(() => segments.value.reduce((sum, s) => sum + s.value, 0));

const segmentWidth = (value: number) =>
  total.value > 0 ? `${(value / total.value) * 100}%` : "0%";
</script>

<template>
  <div class="space-y-2">
    <div class="flex h-2 w-full overflow-hidden rounded-sm bg-secondary">
      <div
        v-for="segment in segments"
        :key="segment.key"
        class="h-full"
        :class="segment.className"
        :style="{ width: segmentWidth(segment.value) }"
      />
    </div>
    <ul class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <li
        v-for="segment in segments"
        :key="`legend-${segment.key}`"
        class="flex items-center gap-1.5"
      >
        <span class="size-2 shrink-0 rounded-full" :class="segment.className" aria-hidden="true" />
        {{ segment.label }}
        <span class="font-mono tabular-nums text-foreground">{{ segment.value }}</span>
      </li>
    </ul>
  </div>
</template>
