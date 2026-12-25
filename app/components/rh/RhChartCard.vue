<script setup lang="ts">
import type { SectionState } from "~/utils/section-state";
import { stateText } from "~/utils/section-state";
import type { RhView } from "~/components/rh/RhSegToggle.vue";

/*
 * The shell of a chart card: title, subtitle, link, chart/table toggle. While
 * the card is not ready, or has nothing to show, it says so in one sentence
 * and draws neither axis nor rows.
 */
const props = withDefaults(
  defineProps<{
    title: string;
    subtitle?: string;
    linkTo?: string;
    linkLabel?: string;
    state: SectionState;
    /** Not null: the answer is there and holds nothing to draw. */
    emptyText?: string | null;
    chartLabel?: string;
    tableLabel?: string;
    /** Accessible name of the scrolling table. */
    tableRegionLabel?: string;
    loadingText?: string;
    failedText?: string;
  }>(),
  {
    subtitle: undefined,
    linkTo: undefined,
    linkLabel: undefined,
    emptyText: null,
    chartLabel: undefined,
    tableLabel: undefined,
    tableRegionLabel: undefined,
    loadingText: undefined,
    failedText: undefined,
  },
);

const { t } = useI18n();
const view = ref<RhView>("chart");

const notice = computed(() => {
  if (props.state === "loading") {
    return props.loadingText ?? stateText("loading", t);
  }
  if (props.state === "failed") {
    return props.failedText ?? stateText("failed", t);
  }
  return props.emptyText;
});
</script>

<template>
  <RhCard class="min-w-0" :data-section-state="state">
    <!-- Its own header: on a narrow card the link and the toggle move below
         the title instead of squeezing it. -->
    <div class="flex flex-wrap items-start gap-x-4 gap-y-2">
      <div class="min-w-0 grow basis-52">
        <h3 class="text-[15px] font-medium text-fg">{{ title }}</h3>
        <p v-if="subtitle" class="mt-1.5 text-sm text-fg-2">{{ subtitle }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-3.5">
        <NuxtLink v-if="linkTo" :to="linkTo" class="rh-link text-[14.5px]">
          {{ linkLabel }}
        </NuxtLink>
        <RhSegToggle
          v-if="notice === null"
          v-model="view"
          :chart-label="chartLabel"
          :table-label="tableLabel"
        />
      </div>
    </div>

    <p v-if="notice !== null" class="mt-[22px] text-sm text-fg-2">
      {{ notice }}
    </p>
    <div v-else-if="view === 'chart'" class="mt-[22px] min-w-0">
      <slot name="chart" />
    </div>
    <div
      v-else
      class="mt-3.5 max-h-[236px] overflow-auto"
      role="region"
      :aria-label="tableRegionLabel ?? t('searchConsole.asTable', { title })"
      tabindex="0"
    >
      <slot name="table" />
    </div>

    <!-- Always rendered: legends and notices decide for themselves whether
         they may show. -->
    <slot name="footer" />
  </RhCard>
</template>
