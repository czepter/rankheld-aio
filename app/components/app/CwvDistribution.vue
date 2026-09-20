<script setup lang="ts">
import type { CwvStatus } from "~/composables/useProjectData";

export type CwvDistributionMetric = {
  name: string;
  /** Preformatted p75 value; the component does no number formatting. */
  value: string;
  unit?: string;
  status: CwvStatus | null;
  /** Page counts, not percentages — the share is derived here so the denominator stays visible. */
  good: number;
  needsImprovement: number;
  poor: number;
};

const props = defineProps<{
  metrics: readonly CwvDistributionMetric[];
  emptyText?: string;
}>();

const shares = (metric: CwvDistributionMetric) => {
  const total = metric.good + metric.needsImprovement + metric.poor;

  if (total === 0) {
    return { good: 0, needsImprovement: 0, poor: 0, total: 0 };
  }

  return {
    good: (metric.good / total) * 100,
    needsImprovement: (metric.needsImprovement / total) * 100,
    poor: (metric.poor / total) * 100,
    total,
  };
};

const pct = (value: number) => `${Math.round(value)} %`;

const hasData = computed(() =>
  props.metrics.some((metric) => shares(metric).total > 0),
);
</script>

<template>
  <div v-if="hasData" class="divide-y divide-border">
    <div v-for="metric in metrics" :key="metric.name" class="px-4 py-3">
      <div class="mb-2 flex items-baseline gap-2.5">
        <span class="w-11 shrink-0 text-[13px] font-semibold">{{
          metric.name
        }}</span>
        <span class="tabular-nums text-xl font-bold tracking-tight">
          {{ metric.value
          }}<span
            v-if="metric.unit"
            class="ml-0.5 text-xs font-normal text-muted-foreground"
            >{{ metric.unit }}</span
          >
        </span>
        <AppCwvBadge v-if="metric.status" :status="metric.status" />
        <span class="flex-1" />
        <span class="text-[11px] text-muted-foreground">
          p75 · {{ shares(metric).total }} Seiten
        </span>
      </div>
      <div class="flex h-2 overflow-hidden rounded-sm bg-muted">
        <span
          class="bg-success"
          :style="{ width: `${shares(metric).good}%` }"
        />
        <span
          class="bg-warning"
          :style="{ width: `${shares(metric).needsImprovement}%` }"
        />
        <span
          class="bg-destructive"
          :style="{ width: `${shares(metric).poor}%` }"
        />
      </div>
      <div class="mt-1.5 flex gap-3.5 text-[11px] text-muted-foreground">
        <span class="inline-flex items-center gap-1.5">
          <span class="size-[7px] rounded-full bg-success" aria-hidden="true" />
          Gut {{ pct(shares(metric).good) }}
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-[7px] rounded-full bg-warning" aria-hidden="true" />
          Verbesserung nötig {{ pct(shares(metric).needsImprovement) }}
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span
            class="size-[7px] rounded-full bg-destructive"
            aria-hidden="true"
          />
          Schlecht {{ pct(shares(metric).poor) }}
        </span>
      </div>
    </div>
  </div>
  <p v-else class="px-4 py-4 text-sm text-muted-foreground">
    {{ emptyText ?? "Keine Core-Web-Vitals-Messwerte vorhanden." }}
  </p>
</template>
