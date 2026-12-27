<script setup lang="ts">
import {
  historyCharts,
  RATING_FILL,
  RATING_TEXT,
  rateMetric,
  RATED_METRICS,
  vitalsRatingRows,
} from "~/utils/audit-overview";
import type { AuditLighthouseData } from "~/utils/audit-lighthouse";
import {
  lighthouseTiles,
  measuredLine,
  measuredRun,
  measureProgress,
  scoreHistory,
  weakestPages,
  type LighthouseTileKey,
} from "~/utils/onpage-lighthouse";
import { stateText, type SectionState } from "~/utils/section-state";
import { formatMetric } from "~~/shared/utils/lighthouse";
import type { AuditRunDto } from "~~/shared/types/audit";
import type { LighthouseDevice } from "~~/shared/types/lighthouse";

/* The Lighthouse scores of the newest measured site audit, five tiles that
   open what is behind them. The period of the page does not apply: these are
   the values of an audit run. */
const props = withDefaults(
  defineProps<{
    projectId: string;
    /** Newest first; empty until the runs are read. */
    runs: AuditRunDto[];
    state: SectionState;
    /** An audit with Lighthouse can be run at all. */
    canMeasure: boolean;
    /** Path of the Site-Audit page; a run is one segment below it. */
    auditPath: string;
    /** What is open at first; nothing unless the caller says otherwise. */
    initialTile?: LighthouseTileKey | null;
    initialScope?: "latest" | "history";
  }>(),
  { initialTile: null, initialScope: "latest" },
);

const { t } = useI18n();

const open = ref<LighthouseTileKey | null>(props.initialTile);
const scope = ref<string>(props.initialScope);
const device = ref("mobile");
const deviceOf = computed(() => device.value as LighthouseDevice);
const history = computed(() => scope.value === "history");
const toggle = (key: LighthouseTileKey) => {
  open.value = open.value === key ? null : key;
};

const run = computed(() => measuredRun(props.runs));
/* Nothing measured yet, but a run is being measured. */
const progress = computed(() =>
  run.value ? null : measureProgress(props.runs[0] ?? null),
);
/* Without Lighthouse on the server there is nothing to offer. */
const visible = computed(
  () => props.state !== "ready" || run.value !== null || props.canMeasure,
);

const tiles = computed(() =>
  run.value ? lighthouseTiles(t, run.value, props.runs, deviceOf.value) : [],
);
const line = computed(() =>
  run.value ? measuredLine(t, run.value, deviceOf.value) : null,
);
const runPath = computed(() =>
  run.value ? `${props.auditPath}/${run.value.cuid}` : props.auditPath,
);
const performancePath = computed(() => ({
  path: runPath.value,
  query: { tab: "performance" },
}));

const deviceOptions = computed(() => [
  { value: "mobile", label: t("audit.overview.devices.mobile") },
  { value: "desktop", label: t("audit.overview.devices.desktop") },
]);
const scopeOptions = computed(() => [
  { value: "latest", label: t("audit.overview.scope.latest") },
  { value: "history", label: t("audit.overview.scope.history") },
]);

/* ── The measured pages, read once a tile needs them ──────────────────── */

const pages = ref<{
  run: string;
  data: AuditLighthouseData | null;
  failed: boolean;
}>({ run: "", data: null, failed: false });

async function loadPages(cuid: string) {
  pages.value = { run: cuid, data: null, failed: false };
  try {
    const data = await $fetch<AuditLighthouseData>(
      `/api/projects/${encodeURIComponent(props.projectId)}/audit/runs/${encodeURIComponent(cuid)}/lighthouse`,
    );
    if (pages.value.run === cuid) {
      pages.value = { run: cuid, data, failed: false };
    }
  } catch {
    if (pages.value.run === cuid) {
      pages.value = { run: cuid, data: null, failed: true };
    }
  }
}

const wanted = computed(() =>
  open.value && !history.value ? (run.value?.cuid ?? null) : null,
);

onMounted(() => {
  watch(
    wanted,
    (cuid) => {
      if (cuid && (pages.value.run !== cuid || pages.value.failed)) {
        loadPages(cuid);
      }
    },
    { immediate: true },
  );
});

const data = computed(() =>
  pages.value.run === run.value?.cuid ? pages.value.data : null,
);

/* ── The open tile ────────────────────────────────────────────────────── */

/* Performance and the vitals tile are made of these three. */
const figures = computed(() => {
  if (open.value !== "performance" && open.value !== "vitals") return [];
  const averages =
    run.value?.summary?.lighthouse?.averages?.[deviceOf.value] ?? null;
  return RATED_METRICS.map((key) => {
    const value = averages?.[key] ?? null;
    return {
      key,
      label: t(`audit.overview.vitals.${key}`),
      value: value === null ? "–" : formatMetric(key, value),
      tone: value === null ? "text-fg" : RATING_TEXT[rateMetric(key, value)],
    };
  });
});

const weakest = computed(() =>
  data.value && open.value && open.value !== "vitals"
    ? weakestPages(data.value, deviceOf.value, open.value)
    : null,
);
const weakestRows = computed(() =>
  (weakest.value?.rows ?? []).map((row) => ({
    ...row,
    fill: RATING_FILL[row.rating],
    text: RATING_TEXT[row.rating],
  })),
);

const ratingRows = computed(() =>
  data.value ? vitalsRatingRows(t, data.value, deviceOf.value) : [],
);
const ratingLegend = computed(() =>
  (
    [
      ["good", "good"],
      ["improve", "needs-improvement"],
      ["poor", "poor"],
    ] as const
  ).map(([key, rating]) => ({
    key,
    label: t(`audit.overview.ratings.${key}`),
    fill: RATING_FILL[rating],
  })),
);

const charts = computed(() => {
  if (!open.value) return [];
  if (open.value === "vitals") {
    return historyCharts(t, "cwv", props.runs, deviceOf.value);
  }
  const chart = scoreHistory(t, props.runs, open.value);
  return chart ? [chart] : [];
});
</script>

<template>
  <section v-if="visible" data-onpage-lighthouse>
    <div class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <h2 class="text-[17px] font-medium text-fg-2">Lighthouse</h2>
      <span v-if="line" class="text-[14px] text-fg-2">{{ line }}</span>
      <div
        v-if="run"
        class="ml-auto flex flex-wrap items-center gap-x-3.5 gap-y-2"
      >
        <NuxtLink :to="runPath" class="rh-link text-[14px]">
          {{ t("audit.onpage.openRun") }}
        </NuxtLink>
        <RhSegmented
          v-model="device"
          :options="deviceOptions"
          :label="t('audit.overview.devices.label')"
        />
      </div>
    </div>

    <RhCard v-if="state !== 'ready'">
      <p class="text-sm text-fg-2">{{ stateText(state, t) }}</p>
    </RhCard>

    <RhCard v-else-if="!run">
      <div v-if="progress" class="flex items-center gap-4 text-[15px] text-fg">
        <span class="w-[200px] max-w-[40%]">
          <RhMeter :pct="(progress.done / progress.total) * 100" />
        </span>
        <span>{{ t("audit.overview.measuringProgress", progress) }}</span>
      </div>
      <div
        v-else
        class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
      >
        <span class="text-[15px] text-fg">{{ t("audit.onpage.none") }}</span>
        <AppCapabilityGate
          capability="project.write"
          :label="t('auditLighthouse.start')"
        >
          <RhButton variant="secondary" :to="`${auditPath}?start=1`">
            <Icon name="lucide:play" class="size-4" aria-hidden="true" />
            {{ t("auditLighthouse.start") }}
          </RhButton>
        </AppCapabilityGate>
      </div>
    </RhCard>

    <RhDetailKpiStrip v-else :selected="open" :cells="5">
      <template #cells>
        <RhKpi
          v-for="tile in tiles"
          :key="tile.key"
          :label="tile.label"
          :value="tile.value"
          :unit="tile.unit"
          :change="tile.change"
          :tone="tile.tone"
          :note="tile.note"
          reserve-change
          :value-class="tile.rating ? RATING_TEXT[tile.rating] : undefined"
          selectable
          :selected="open === tile.key"
          :select-label="t('audit.overview.openTile', { label: tile.label })"
          @select="toggle(tile.key)"
        />
      </template>

      <div v-if="open" data-detail-panel class="min-w-0">
        <div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <dl class="flex min-w-0 flex-1 flex-wrap gap-x-10 gap-y-3">
            <div v-for="figure in figures" :key="figure.key">
              <dt class="text-[13px] text-fg-2">{{ figure.label }}</dt>
              <dd
                class="text-[19px] leading-[1.35] font-medium"
                :class="figure.tone"
              >
                {{ figure.value }}
              </dd>
            </div>
          </dl>
          <RhSegmented
            v-model="scope"
            :options="scopeOptions"
            :label="t('audit.overview.scope.label')"
          />
        </div>

        <!-- Over the runs -->
        <div v-if="history" class="mt-6">
          <p v-if="charts.length === 0" class="text-sm text-fg-3">
            {{ t("audit.overview.noHistory") }}
          </p>
          <div
            v-else
            class="grid gap-10"
            :class="charts.length > 1 ? 'md:grid-cols-2' : ''"
          >
            <AppAuditRunChart
              v-for="chart in charts"
              :key="chart.key"
              :chart="chart"
            />
          </div>
        </div>

        <!-- The latest run -->
        <div v-else class="mt-6">
          <AppDetailState
            v-if="pages.failed"
            compact
            kind="error"
            :message="t('audit.overview.loadError')"
            @retry="loadPages(run.cuid)"
          />
          <AppDetailState v-else-if="!data" compact kind="loading" />
          <template v-else-if="open === 'vitals'">
            <AppAuditPanelCaption
              :title="t('audit.overview.pagesByRating')"
              :legend="ratingLegend"
            />
            <AppAuditRatingBars :rows="ratingRows" />
          </template>
          <template v-else>
            <AppAuditPanelCaption :title="t('audit.onpage.weakest')">
              <NuxtLink
                v-if="weakest && weakest.total > 0"
                :to="performancePath"
                class="rh-link"
              >
                {{
                  t(
                    "audit.onpage.allPages",
                    { count: weakest.total },
                    weakest.total,
                  )
                }}
              </NuxtLink>
            </AppAuditPanelCaption>
            <ul v-if="weakestRows.length" class="max-w-[640px]">
              <li
                v-for="row in weakestRows"
                :key="row.url"
                class="flex items-center gap-3 border-b border-line-soft py-2.5 last:border-b-0 sm:gap-4"
              >
                <span class="min-w-0 flex-1 truncate text-[15px] text-fg">
                  {{ row.path }}
                </span>
                <span
                  class="block h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-track sm:w-[180px]"
                  aria-hidden="true"
                >
                  <span
                    class="block h-full min-w-1.5 rounded-full"
                    :class="row.fill"
                    :style="{ width: `${row.score}%` }"
                  />
                </span>
                <span
                  class="min-w-9 shrink-0 text-right text-[15px] tabular-nums"
                  :class="row.text"
                >
                  {{ row.score }}
                </span>
              </li>
            </ul>
            <p v-else class="py-2 text-sm text-fg-3">–</p>
          </template>
        </div>
      </div>
    </RhDetailKpiStrip>
  </section>
</template>
