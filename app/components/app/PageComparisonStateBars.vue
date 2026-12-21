<script setup lang="ts">
import { formatTimestampDay } from "~~/shared/utils/detail-format";
import {
  comparisonProblem,
  pageProblems,
} from "~~/shared/utils/page-comparison-page-state";
import type { PageComparisonDto } from "~~/shared/types/page-comparison";

/* The bars between the header and the sections: an older analysis, a page
   that could not be read, an analysis that failed. */
const props = defineProps<{
  cmp: PageComparisonDto;
  /** Which of the bars to draw: the one above or the ones below the heads. */
  place: "above" | "below";
  isLatest: boolean;
  pending?: boolean;
}>();
const emit = defineEmits<{
  latest: [];
  retry: [];
  otherPage: [slot: number, url: string];
}>();

const { t, locale } = useI18n();

const oldDate = computed(() =>
  formatTimestampDay(props.cmp.createdAt, locale.value),
);
const showOld = computed(() => props.place === "above" && !props.isLatest);
const problems = computed(() =>
  props.place === "below" &&
  props.cmp.status !== "running" &&
  props.cmp.status !== "failed"
    ? pageProblems(props.cmp)
    : [],
);
const failed = computed(() =>
  props.place === "below" ? comparisonProblem(props.cmp) : null,
);
</script>

<template>
  <div v-if="showOld || problems.length || failed" class="mt-4 space-y-3">
    <div
      v-if="showOld"
      class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-line-soft bg-card px-[18px] py-3.5 text-sm text-fg"
    >
      <p>{{ t("pageComparison.analysisOf", { date: oldDate }) }}</p>
      <RhButton variant="secondary" @click="emit('latest')">
        {{ t("pageComparison.latest") }}
      </RhButton>
    </div>
    <div
      v-for="problem in problems"
      :key="problem.slot"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-red-bg px-[18px] py-3.5 text-sm text-fg"
    >
      <p class="min-w-0 break-words">{{ t(problem.key, problem.params) }}</p>
      <div class="flex flex-wrap gap-2">
        <AppCapabilityGate capability="project.spend">
          <RhButton
            variant="secondary"
            @click="emit('otherPage', problem.slot, problem.url)"
          >
            {{ t("pageComparison.otherPage") }}
          </RhButton>
          <RhButton
            variant="secondary"
            :disabled="pending"
            @click="emit('retry')"
          >
            {{ t("pageComparison.retry") }}
          </RhButton>
        </AppCapabilityGate>
      </div>
    </div>
    <div
      v-if="failed"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-red-bg px-[18px] py-3.5 text-sm text-fg"
    >
      <p>{{ t(failed.key) }}</p>
      <AppCapabilityGate capability="project.spend">
        <RhButton
          variant="secondary"
          :disabled="pending"
          @click="emit('retry')"
        >
          {{ t("pageComparison.retry") }}
        </RhButton>
      </AppCapabilityGate>
    </div>
  </div>
</template>
