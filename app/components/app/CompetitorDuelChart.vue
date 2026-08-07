<script setup lang="ts">
type SeriesPoint = {
  date: string;
  own: { visibility: number; avgPosition: number | null; coverage: number };
  rival: { visibility: number; avgPosition: number | null; coverage: number };
};

const props = defineProps<{
  series: SeriesPoint[];
  metric: "visibility" | "avgPosition" | "coverage";
}>();

const VIEWBOX = {
  width: 1000,
  height: 200,
  left: 40,
  right: 800,
  top: 10,
  bottom: 190,
};

const inverted = computed(() => props.metric === "avgPosition");

const valueOf = (side: SeriesPoint["own"]) =>
  props.metric === "visibility"
    ? side.visibility
    : props.metric === "coverage"
      ? side.coverage
      : side.avgPosition;

const bounds = computed(() => {
  const values: number[] = [];
  for (const point of props.series) {
    const own = valueOf(point.own);
    const rival = valueOf(point.rival);
    if (own !== null) values.push(own);
    if (rival !== null) values.push(rival);
  }
  if (values.length === 0) return { min: 0, max: 1 };
  const max = Math.max(...values);
  return { min: 0, max: max === 0 ? 1 : max };
});

const xFor = (index: number) => {
  if (props.series.length <= 1) return VIEWBOX.left;
  const span = VIEWBOX.right - VIEWBOX.left;
  return VIEWBOX.left + (index / (props.series.length - 1)) * span;
};

const yFor = (value: number) => {
  const span = VIEWBOX.bottom - VIEWBOX.top;
  const ratio =
    (value - bounds.value.min) / (bounds.value.max - bounds.value.min || 1);
  // Average position reads better small, so the axis flips: 1 sits at the top.
  return inverted.value
    ? VIEWBOX.top + ratio * span
    : VIEWBOX.bottom - ratio * span;
};

const ownLine = computed(() =>
  props.series
    .map((point, index) => ({ index, value: valueOf(point.own) }))
    .filter((entry) => entry.value !== null)
    .map((entry) => `${xFor(entry.index)},${yFor(entry.value as number)}`)
    .join(" "),
);

const rivalLine = computed(() =>
  props.series
    .map((point, index) => ({ index, value: valueOf(point.rival) }))
    .filter((entry) => entry.value !== null)
    .map((entry) => `${xFor(entry.index)},${yFor(entry.value as number)}`)
    .join(" "),
);

/**
 * The rival-lead band is the whole reason this chart exists separately from
 * the board's n-line chart: at two participants a filled gap answers "am I
 * catching up" without the reader having to compare two curves by eye.
 */
const rivalLeadBand = computed(() => {
  const segments: { x: number; width: number }[] = [];
  let segmentStart: number | null = null;

  props.series.forEach((point, index) => {
    const own = valueOf(point.own);
    const rival = valueOf(point.rival);
    const rivalLeads =
      own !== null &&
      rival !== null &&
      (inverted.value ? rival < own : rival > own);

    if (rivalLeads && segmentStart === null) segmentStart = index;
    if (!rivalLeads && segmentStart !== null) {
      segments.push({
        x: xFor(segmentStart),
        width: xFor(index - 1) - xFor(segmentStart) || 2,
      });
      segmentStart = null;
    }
  });
  if (segmentStart !== null) {
    segments.push({
      x: xFor(segmentStart),
      width: xFor(props.series.length - 1) - xFor(segmentStart) || 2,
    });
  }
  return segments;
});

const hasData = computed(
  () => ownLine.value.length > 0 || rivalLine.value.length > 0,
);
</script>

<template>
  <div class="prototype-card p-4">
    <p v-if="!hasData" class="py-10 text-center text-xs text-muted-foreground">
      {{ $t("serp.competitors.chart.noMeasurements") }}
    </p>
    <svg
      v-else
      :viewBox="`0 0 ${VIEWBOX.width} ${VIEWBOX.height}`"
      class="w-full overflow-visible"
      role="img"
      :aria-label="$t('serp.competitors.chart.ariaLabel')"
      :data-inverted="metric === 'avgPosition' ? 'true' : 'false'"
    >
      <rect
        v-for="(band, index) in rivalLeadBand"
        :key="index"
        :x="band.x"
        :y="VIEWBOX.top"
        :width="band.width"
        :height="VIEWBOX.bottom - VIEWBOX.top"
        fill="var(--destructive)"
        fill-opacity="0.08"
      />
      <polyline
        :points="rivalLine"
        fill="none"
        stroke="var(--muted-foreground)"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <polyline
        :points="ownLine"
        fill="none"
        stroke="var(--primary)"
        stroke-width="2.5"
        stroke-linejoin="round"
      />
    </svg>
  </div>
</template>
