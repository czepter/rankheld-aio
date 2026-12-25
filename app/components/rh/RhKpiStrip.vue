<script setup lang="ts">
import type { SectionKpi } from "~/utils/section-state";

/*
 * Five numbers side by side in one card, with a hairline between neighbours.
 * Every cell has a left border; the list is pulled out of its clipping box by
 * one border and one padding, so the first column of every row shows neither.
 * A half-filled row therefore leaves plain card behind.
 */
const props = withDefaults(
  defineProps<{
    kpis?: SectionKpi[];
    compact?: boolean;
    /** Cells per row from `xl` up; a strip of four fills its card. */
    columns?: 4 | 5 | 6 | 7;
  }>(),
  { kpis: () => [], compact: false, columns: 5 },
);

const columnClass = computed(
  () =>
    ({
      4: "xl:grid-cols-4",
      5: "xl:grid-cols-5",
      6: "xl:grid-cols-6",
      7: "xl:grid-cols-7",
    })[props.columns],
);
</script>

<template>
  <RhCard>
    <div class="overflow-hidden">
      <dl
        :class="columnClass"
        class="-mr-3.5 -ml-[15px] grid grid-cols-2 gap-y-6 md:-mr-[22px] md:-ml-[23px] md:grid-cols-3 [&>*]:border-l [&>*]:border-line [&>*]:px-3.5 [&>*]:py-0.5 md:[&>*]:px-[22px] [&_[data-kpi-change]]:whitespace-normal"
      >
        <slot>
          <RhKpi
            v-for="kpi in kpis"
            :key="kpi.key"
            :label="kpi.label"
            :value="kpi.value"
            :unit="kpi.unit"
            :change="kpi.change"
            :tone="kpi.tone"
            :note="kpi.note"
            :info="kpi.info"
            :info-label="kpi.infoLabel"
            :compact="compact"
          >
            <RhKpiChart
              :spark="kpi.spark"
              :spark-inverted="kpi.sparkInverted"
              :meter="kpi.meter"
              :bars="kpi.bars"
              :compact="compact"
            />
          </RhKpi>
        </slot>
      </dl>
    </div>
  </RhCard>
</template>
