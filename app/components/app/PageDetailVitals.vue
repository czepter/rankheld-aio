<script setup lang="ts">
import { formatDecimal, formatTimestampDay } from "~/utils/detail-format";
import type { RhChipTone } from "~/utils/rh-types";

type Status = "good" | "needs-improvement" | "poor";
type Value = { value: number; status: Status } | null;

const props = defineProps<{
  cwv: {
    lcp: Value;
    inp: Value;
    cls: Value;
    capturedAt: string;
    device: string;
  } | null;
}>();

const { t } = useI18n();

const TONE: Record<Status, RhChipTone> = {
  good: "ok",
  "needs-improvement": "warn",
  poor: "bad",
};

const device = computed(() =>
  props.cwv?.device === "mobile"
    ? t("detail.page.vitals.mobile")
    : (props.cwv?.device ?? ""),
);

const rows = computed(() => {
  const cwv = props.cwv;
  if (!cwv) return [];
  const german = (value: number) =>
    value.toLocaleString("de-DE", { maximumFractionDigits: 3 });
  return [
    {
      key: "LCP",
      name: "Largest Contentful Paint",
      metric: cwv.lcp,
      format: (value: number) => `${german(value)} s`,
    },
    {
      key: "INP",
      name: "Interaction to Next Paint",
      metric: cwv.inp,
      format: (value: number) => `${formatDecimal(value)} ms`,
    },
    {
      key: "CLS",
      name: "Cumulative Layout Shift",
      metric: cwv.cls,
      format: german,
    },
  ].filter((row) => row.metric !== null);
});
</script>

<template>
  <RhRowList
    title="Core Web Vitals"
    :subtitle="cwv?.device === 'mobile' ? device : undefined"
  >
    <p v-if="!cwv" class="py-3.5 text-sm text-fg-2">
      {{ $t("detail.page.vitals.none") }}
    </p>
    <template v-else>
      <div
        v-for="row in rows"
        :key="row.key"
        class="flex items-center gap-4 py-3"
      >
        <div class="min-w-0 flex-1">
          <p class="text-[15px] text-fg">{{ row.key }}</p>
          <p class="mt-0.5 truncate text-[13.5px] text-fg-2">{{ row.name }}</p>
        </div>
        <span class="shrink-0 text-[15px] whitespace-nowrap">
          {{ row.format(row.metric!.value) }}
        </span>
        <RhChip :tone="TONE[row.metric!.status]">
          {{ $t(`detail.page.vitals.status.${row.metric!.status}`) }}
        </RhChip>
      </div>
    </template>
  </RhRowList>
  <p v-if="cwv" class="mt-1.5 text-[13px] text-fg-2">
    {{
      $t("detail.page.vitals.measured", {
        date: formatTimestampDay(cwv.capturedAt),
        device,
      })
    }}
  </p>
</template>
