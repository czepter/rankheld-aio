<script setup lang="ts">
import {
  formatMetricSavings,
  formatSaving,
  plainDescription,
  savingPercent,
} from "~~/shared/utils/lighthouse";
import type { LighthouseFailedAudit } from "~~/shared/types/lighthouse";

/* What one device failed: a row per finding, its saving as a bar. */
const props = defineProps<{ audits: LighthouseFailedAudit[] }>();

const { t } = useI18n();

const open = ref<string[]>([]);
const toggle = (id: string) => {
  open.value = open.value.includes(id)
    ? open.value.filter((other) => other !== id)
    : [...open.value, id];
};

const about = (value: string) => t("lighthouse.about", { value });

const rows = computed(() =>
  props.audits.map((audit) => {
    const saving = formatSaving(audit);
    return {
      id: audit.id,
      title: audit.title,
      displayValue: audit.displayValue,
      saving: saving && t("lighthouse.saves", { value: saving }),
      percent: savingPercent(audit, props.audits),
      description: plainDescription(audit.description),
      metrics: formatMetricSavings(audit.metricSavings, about),
    };
  }),
);
</script>

<template>
  <ul class="divide-y divide-line-soft">
    <li v-for="row in rows" :key="row.id" class="py-2.5">
      <button
        type="button"
        class="flex w-full cursor-pointer items-start gap-3 text-left"
        :aria-expanded="open.includes(row.id)"
        @click="toggle(row.id)"
      >
        <Icon
          :name="
            open.includes(row.id)
              ? 'lucide:chevron-down'
              : 'lucide:chevron-right'
          "
          class="mt-1 size-3.5 shrink-0 text-fg-3"
          aria-hidden="true"
        />
        <span class="min-w-0 flex-1">
          <span class="block text-sm text-fg">{{ row.title }}</span>
          <span v-if="row.displayValue" class="block text-[13px] text-fg-2">
            {{ row.displayValue }}
          </span>
        </span>
        <span v-if="row.saving" class="w-32 shrink-0 text-right">
          <span class="block text-[13px] text-fg tabular-nums">
            {{ row.saving }}
          </span>
          <RhMeter class="mt-1" :pct="row.percent" />
        </span>
      </button>
      <div
        v-if="open.includes(row.id)"
        class="mt-2 space-y-1.5 pl-[26px] text-[13.5px] text-fg-2"
      >
        <p>{{ row.description }}</p>
        <p v-if="row.metrics">
          {{ $t("lighthouse.savesMetrics", { list: row.metrics }) }}
        </p>
      </div>
    </li>
  </ul>
</template>
