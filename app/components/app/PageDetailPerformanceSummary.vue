<script setup lang="ts">
import { shortDay } from "~/utils/audit-results";
import {
  formatMetric,
  RATING_TONE,
  scoreRating,
  type PageLighthouseDevices,
} from "~~/shared/utils/lighthouse";
import { LIGHTHOUSE_DEVICES } from "~~/shared/types/lighthouse";

/* Both devices side by side: score and the three numbers that move it. */
const props = defineProps<{
  lighthouse: PageLighthouseDevices;
  status: "loading" | "failed" | "ready";
}>();

const emit = defineEmits<{ all: [] }>();

const { t } = useI18n();
const { isAdmin } = useAuth();
const localePath = useLocalePath();

const columns = computed(() =>
  LIGHTHOUSE_DEVICES.map((device) => {
    const view = props.lighthouse[device];
    const score = view?.scores?.performance ?? null;
    return {
      device,
      score,
      rating: score === null ? null : scoreRating(score),
      metrics: (["lcp", "cls", "tbt"] as const).map((key) => {
        const value = view?.metrics?.[key] ?? null;
        return {
          key,
          text: value === null ? "–" : formatMetric(key, value),
        };
      }),
    };
  }),
);

const measured = computed(() =>
  LIGHTHOUSE_DEVICES.filter((device) => props.lighthouse[device]?.measured),
);

const countOf = (device: (typeof LIGHTHOUSE_DEVICES)[number]) =>
  props.lighthouse[device]?.failedAudits?.reduce(
    (sum, group) => sum + group.audits.length,
    0,
  ) ?? null;

const hint = computed(() => {
  const parts: string[] = [];
  const mobile = countOf("mobile");
  const desktop = countOf("desktop");
  if (mobile !== null && desktop !== null) {
    parts.push(t("lighthouse.countBoth", { mobile, desktop }));
  } else if (mobile !== null) {
    parts.push(t("lighthouse.countMobile", { n: mobile }, mobile));
  }
  const day = (device: (typeof LIGHTHOUSE_DEVICES)[number]) =>
    shortDay(props.lighthouse[device]!.capturedAt!);
  if (measured.value.length === 2) {
    parts.push(
      t("lighthouse.measuredBoth", {
        mobile: day("mobile"),
        desktop: day("desktop"),
      }),
    );
  } else if (measured.value[0]) {
    const device = measured.value[0];
    parts.push(
      t("lighthouse.measuredOne", {
        device: t(`lighthouse.device.${device}`),
        date: day(device),
      }),
    );
    parts.push(
      t(
        device === "mobile"
          ? "lighthouse.desktopNever"
          : "lighthouse.mobileNever",
      ),
    );
  }
  return parts.join(" ");
});
</script>

<template>
  <section class="min-w-0">
    <div class="mb-1.5 flex flex-wrap items-baseline gap-x-2.5">
      <h2 class="text-[17px] font-medium text-fg">
        {{ $t("lighthouse.tabs.performance") }}
      </h2>
      <span class="min-w-0 flex-1 text-[14.5px] text-fg-2">Lighthouse</span>
      <button
        v-if="measured.length > 0"
        type="button"
        class="rh-link cursor-pointer text-[14.5px]"
        @click="emit('all')"
      >
        {{ $t("lighthouse.allFindings") }}
      </button>
    </div>

    <p v-if="status === 'loading'" class="py-2 text-sm text-fg-2" role="status">
      {{ $t("detail.common.loading") }}
    </p>
    <p v-else-if="status === 'failed'" class="py-2 text-sm text-fg-2">
      {{ $t("detail.common.loadError") }}
    </p>
    <div
      v-else-if="
        measured.length === 0 && lighthouse.mobile?.serviceConfigured === false
      "
      class="py-2 text-sm text-fg-2"
    >
      <p>{{ $t("lighthouse.serviceMissing") }}</p>
      <RhButton v-if="isAdmin" :to="localePath('/admin/settings')" class="mt-3">
        {{ $t("lighthouse.setup") }}
      </RhButton>
    </div>
    <p v-else-if="measured.length === 0" class="py-2 text-sm text-fg-2">
      {{ $t("lighthouse.never") }}
    </p>
    <template v-else>
      <div class="grid grid-cols-2 gap-5">
        <div v-for="column in columns" :key="column.device" class="min-w-0">
          <h3 class="text-[13.5px] text-fg-2">
            {{ $t(`lighthouse.device.${column.device}`) }}
          </h3>
          <div class="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span class="font-serif text-[31px] text-fg tabular-nums">
              {{ column.score ?? "–" }}
            </span>
            <RhChip v-if="column.rating" :tone="RATING_TONE[column.rating]">
              {{ $t(`lighthouse.rating.${column.rating}`) }}
            </RhChip>
          </div>
          <dl class="mt-1 divide-y divide-line-soft">
            <div
              v-for="metric in column.metrics"
              :key="metric.key"
              class="flex justify-between gap-3 py-1.5 text-sm"
            >
              <dt class="text-fg-2">
                {{ $t(`lighthouse.metrics.${metric.key}.short`) }}
              </dt>
              <dd class="text-fg tabular-nums">{{ metric.text }}</dd>
            </div>
          </dl>
        </div>
      </div>
      <p class="mt-2 text-[13px] text-fg-2">{{ hint }}</p>
    </template>
  </section>
</template>
