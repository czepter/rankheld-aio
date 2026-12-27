<script setup lang="ts">
import type { AuditBarRow } from "~/components/app/AuditBarList.vue";
import type { AuditLighthouseData } from "~/utils/audit-lighthouse";
import {
  ALL_CHECKS_LINK,
  contentRows,
  DEFAULT_TILE,
  DEPTH_LABELS,
  depthCounts,
  deviceCounts,
  historyCharts,
  historyTable,
  lastMeasured,
  lighthouseRatingRows,
  lighthouseState,
  overviewFigures,
  overviewTiles,
  RATING_FILL,
  RATING_TEXT,
  responseRows,
  SEVERITY_BAR_COLOR,
  statusRows,
  tileLink,
  topChecks,
  vitalsRatingRows,
  type BarRow,
  type MonitoringShare,
  type OverviewFigure,
  type RunLink,
  type TileKey,
} from "~/utils/audit-overview";
import { shortDay, skippedComparisonText } from "~/utils/audit-results";
import {
  DETAIL_TABLE_CLASS,
  DETAIL_TABLE_SCROLL_CLASS,
  formatCount,
} from "~~/shared/utils/detail-format";
import { DELTA_TONE_CLASS } from "~~/shared/utils/rh-delta";
import type { AuditCheckList, AuditRunDto } from "~~/shared/types/audit";
import type { LighthouseDevice } from "~~/shared/types/lighthouse";

/* One card for the latest run: six tiles that open what is behind them, for
   the run itself or over all runs. Page lists and the measurements of single
   pages are read by the page and handed in. */
const props = withDefaults(
  defineProps<{
    /** Newest first. */
    runs: AuditRunDto[];
    /** The run the tiles show, normally the newest. */
    run: AuditRunDto;
    /** Path of the page of a run, to which the links add their query. */
    runPath: string;
    /** The OnPage list of pages with poor vitals. */
    onpagePath: string;
    lighthouse: AuditLighthouseData | null;
    lighthouseStatus: "idle" | "loading" | "error" | "ready";
    checks: AuditCheckList | null;
    monitoring: MonitoringShare | null;
    /** A run with Lighthouse can be started. */
    canMeasure: boolean;
    /** A new run is being started. */
    busy: boolean;
    /** What is open at first; the findings unless the page says otherwise. */
    initialTile?: TileKey | null;
    initialScope?: "latest" | "history";
    /** The time the states are judged at; the page moves it along with its reads. */
    now?: number;
  }>(),
  { initialTile: undefined, initialScope: undefined, now: undefined },
);

const emit = defineEmits<{
  need: [kind: "lighthouse" | "checks"];
  startLighthouse: [];
}>();

const { t, locale } = useI18n();

const open = ref<TileKey | null>(
  props.initialTile === undefined ? DEFAULT_TILE : props.initialTile,
);
const scope = ref<string>(props.initialScope ?? "latest");
const device = ref("mobile");
const view = ref<"chart" | "table">("chart");

const deviceOf = computed(() => device.value as LighthouseDevice);
const history = computed(() => scope.value === "history");
const toggle = (key: TileKey) => {
  open.value = open.value === key ? null : key;
};

const stateOptions = computed(() => ({
  now: props.now,
  canMeasure: props.canMeasure,
}));
const state = computed(() => lighthouseState(props.run, stateOptions.value));
const tiles = computed(() =>
  overviewTiles(t, props.run, props.runs, stateOptions.value),
);
const day = computed(() => shortDay(props.run.createdAt));
const notCompared = computed(() =>
  skippedComparisonText(t, props.run, locale.value),
);

/* ── What has to be read, once the tile that needs it is open ─────────── */

const wanted = computed(() => {
  if (!open.value || history.value) return null;
  if (open.value === "findings") return "checks" as const;
  if (
    (open.value === "lighthouse" || open.value === "cwv") &&
    state.value !== "off"
  ) {
    return "lighthouse" as const;
  }
  return null;
});

/* Read again when Lighthouse has measured more pages. */
const wantedKey = computed(() =>
  wanted.value
    ? `${wanted.value}:${props.run.cuid}${
        wanted.value === "lighthouse"
          ? `:${props.run.summary?.lighthouse?.pending ?? 0}`
          : ""
      }`
    : "",
);

onMounted(() => {
  watch(
    wantedKey,
    () => {
      if (wanted.value) emit("need", wanted.value);
    },
    { immediate: true },
  );
});

/* ── Controls ──────────────────────────────────────────────────────────── */

const scopeOptions = computed(() => [
  { value: "latest", label: t("audit.overview.scope.latest") },
  { value: "history", label: t("audit.overview.scope.history") },
]);
const deviceOptions = computed(() => [
  { value: "mobile", label: t("audit.overview.devices.mobile") },
  { value: "desktop", label: t("audit.overview.devices.desktop") },
]);
const hasDevices = computed(
  () => open.value === "lighthouse" && state.value !== "off",
);
/* Without Lighthouse the performance tab of the run is empty. */
const link = computed(() =>
  open.value && !(open.value === "cwv" && state.value === "off")
    ? tileLink(open.value)
    : null,
);

const to = (query: RunLink) => ({ path: props.runPath, query });

/* ── Figures ───────────────────────────────────────────────────────────── */

const figures = computed<OverviewFigure[]>(() =>
  open.value
    ? overviewFigures(t, open.value, props.run, props.runs, {
        device: deviceOf.value,
        monitoring: props.monitoring,
        measured:
          props.lighthouse && !history.value
            ? deviceCounts(props.lighthouse, deviceOf.value)
            : null,
      })
    : [],
);

const needsLighthouse = computed(
  () => open.value === "lighthouse" || open.value === "cwv",
);
const progress = computed(() => {
  const summary = props.run.summary?.lighthouse;
  if (!summary) return null;
  const total = summary.done + summary.failed + summary.pending;
  return {
    done: summary.done + summary.failed,
    total,
    pct: total ? ((summary.done + summary.failed) / total) * 100 : 0,
  };
});

const measured = computed(() =>
  needsLighthouse.value ? lastMeasured(props.runs, props.run) : null,
);
const dimmed = computed(() =>
  measured.value && open.value
    ? overviewFigures(t, open.value, measured.value.run, [], {
        device: "mobile",
        monitoring: null,
      })
    : [],
);

/* ── Latest run ────────────────────────────────────────────────────────── */

const checkRows = computed(() => {
  const severity = new Map(
    (props.checks?.checks ?? []).map((check) => [
      check.checkId,
      check.severity,
    ]),
  );
  const { rows, total } = topChecks(props.run);
  return {
    total,
    rows: rows.map((row): AuditBarRow => {
      const key = `audit.checks.${row.checkId}.title`;
      const title = t(key);
      return {
        key: row.checkId,
        label: title === key ? row.checkId : title,
        count: row.count,
        color: SEVERITY_BAR_COLOR[severity.get(row.checkId) ?? "info"],
        to: to({ tab: "issues", check: row.checkId }),
      };
    }),
  };
});

const toBars = (rows: BarRow[], label: (key: string) => string) =>
  rows.map((row): AuditBarRow => ({
    key: row.key,
    label: label(row.key),
    sub: row.sub,
    count: row.count,
    color: row.color,
    change: row.change,
    tone: row.tone,
    to: row.link ? to(row.link) : undefined,
  }));

const responseBars = computed(() => {
  const rows = responseRows(props.run);
  return rows && toBars(rows, (key) => t(`audit.overview.response.${key}`));
});
const contentBars = computed(() => {
  const rows = contentRows(t, props.run, props.runs);
  return rows && toBars(rows, (key) => t(`audit.overview.content.${key}`));
});
const statusBars = computed(() => {
  const rows = statusRows(props.run);
  return rows && toBars(rows, (key) => key);
});
const depthCategories = computed(() =>
  (depthCounts(props.run) ?? []).map((count, index) => ({
    key: DEPTH_LABELS[index]!,
    label: DEPTH_LABELS[index]!,
    text: t(
      "audit.overview.depthPoint",
      { depth: DEPTH_LABELS[index]!, count },
      count,
    ),
    values: [count],
  })),
);

const ratingRows = computed(() => {
  if (!props.lighthouse) return [];
  return open.value === "cwv"
    ? vitalsRatingRows(t, props.lighthouse, "mobile")
    : lighthouseRatingRows(t, props.lighthouse, deviceOf.value);
});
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

/* ── Over the runs ─────────────────────────────────────────────────────── */

const charts = computed(() =>
  open.value ? historyCharts(t, open.value, props.runs, deviceOf.value) : [],
);
const table = computed(() => historyTable(charts.value));

/* A tile without figures names its picture on the line of the controls. */
const headCaption = computed(() => {
  if (figures.value.length > 0) return null;
  if (needsLighthouse.value && state.value !== "ready") return null;
  if (history.value)
    return charts.value.length === 1 ? charts.value[0]!.title : null;
  return open.value === "content" ? t("audit.overview.contentIssues") : null;
});
</script>

<template>
  <RhDetailKpiStrip :selected="open" :cells="6">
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
      >
        <template v-if="tile.severities" #note>
          <span class="block whitespace-nowrap">
            <span class="font-semibold text-red">{{
              formatCount(tile.severities.critical)
            }}</span>
            {{ t("audit.overview.notes.critical") }} ·
            <span class="font-semibold text-orange">{{
              formatCount(tile.severities.warning)
            }}</span>
            {{ t("audit.overview.notes.warning", tile.severities.warning) }}
          </span>
          <span class="block">
            <span class="font-semibold">{{
              formatCount(tile.severities.info)
            }}</span>
            {{ t("audit.overview.notes.info", tile.severities.info) }}
          </span>
        </template>
      </RhKpi>
    </template>

    <div v-if="open" data-detail-panel class="min-w-0">
      <div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <!-- A basis of its own, so that on a phone the switches wrap below
             instead of squeezing the figures under them. -->
        <div class="min-w-0 flex-[1_1_16rem]">
          <div
            v-if="needsLighthouse && state === 'off'"
            class="flex flex-wrap items-center gap-x-4 gap-y-2 text-[15px] text-fg"
          >
            <span>{{ t("audit.overview.noLighthouse") }}</span>
            <AppCapabilityGate
              v-if="canMeasure && run.status === 'completed'"
              capability="project.write"
              :label="t('audit.overview.rerunLighthouse')"
            >
              <RhButton
                variant="secondary"
                :disabled="busy"
                @click="emit('startLighthouse')"
              >
                <Icon
                  name="lucide:refresh-cw"
                  class="size-4"
                  aria-hidden="true"
                />
                {{ t("audit.overview.rerunLighthouse") }}
              </RhButton>
            </AppCapabilityGate>
          </div>
          <div
            v-else-if="needsLighthouse && state === 'measuring'"
            class="flex min-h-8 items-center gap-4 text-[15px] text-fg"
          >
            <template v-if="progress">
              <span class="w-[200px] max-w-[40%]">
                <RhMeter :pct="progress.pct" />
              </span>
              <span>
                {{
                  t("audit.overview.measuringProgress", {
                    done: progress.done,
                    total: progress.total,
                  })
                }}
              </span>
            </template>
            <span v-else>{{ t("audit.overview.notes.stillMeasuring") }}</span>
          </div>
          <dl
            v-else-if="figures.length > 0"
            class="flex flex-wrap gap-x-10 gap-y-3"
          >
            <div v-for="figure in figures" :key="figure.key" class="min-w-0">
              <dt class="text-[13px] text-fg-2">
                {{ figure.label }}
              </dt>
              <dd
                class="text-[19px] leading-[1.35] font-medium"
                :class="figure.rating ? RATING_TEXT[figure.rating] : 'text-fg'"
              >
                <NuxtLink v-if="figure.onpage" :to="onpagePath" class="rh-link">
                  {{ figure.value }}
                </NuxtLink>
                <NuxtLink
                  v-else-if="figure.link"
                  :to="to(figure.link)"
                  class="rh-link"
                >
                  {{ figure.value }}
                </NuxtLink>
                <template v-else>{{ figure.value }}</template>
              </dd>
              <div
                v-if="figure.sub || figure.change"
                class="mt-px text-[12.5px] text-fg-2"
              >
                <span
                  v-if="figure.change"
                  :class="DELTA_TONE_CLASS[figure.tone ?? 'neutral']"
                  >{{ figure.change }}</span
                >
                <template v-if="figure.change && figure.sub"> · </template>
                {{ figure.sub }}
              </div>
            </div>
          </dl>
          <span v-else-if="headCaption" class="text-[13px] text-fg-2">
            {{ headCaption }}
          </span>
          <p
            v-if="open === 'findings' && !history && notCompared"
            class="mt-3 text-[13px] text-fg-2"
          >
            {{ notCompared }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
          <RhSegmented
            v-model="scope"
            :options="scopeOptions"
            :label="t('audit.overview.scope.label')"
          />
          <RhSegmented
            v-if="hasDevices"
            v-model="device"
            :options="deviceOptions"
            :label="t('audit.overview.devices.label')"
          />
          <div v-if="history" class="hidden sm:block">
            <RhSegToggle
              v-model="view"
              :chart-label="t('audit.overview.view.chart')"
              :table-label="t('audit.overview.view.table')"
            />
          </div>
          <NuxtLink v-if="link" :to="to(link)" class="rh-link text-[14px]">
            {{ t("audit.overview.openPages") }}
          </NuxtLink>
        </div>
      </div>

      <!-- Over the runs -->
      <div v-if="history" class="mt-6">
        <p v-if="charts.length === 0" class="text-sm text-fg-2">
          {{ t("audit.overview.noHistory") }}
        </p>
        <div
          v-else-if="view === 'chart'"
          class="grid gap-10"
          :class="charts.length > 1 ? 'md:grid-cols-2' : ''"
        >
          <AppAuditRunChart
            v-for="chart in charts"
            :key="chart.key"
            :chart="chart"
            :show-title="charts.length > 1 || !headCaption"
          />
        </div>
        <div v-else :class="DETAIL_TABLE_SCROLL_CLASS">
          <table :class="DETAIL_TABLE_CLASS">
            <thead>
              <tr>
                <th>{{ t("audit.overview.run") }}</th>
                <th
                  v-for="column in table.columns"
                  :key="column.key"
                  class="text-right"
                >
                  {{ column.label }}
                </th>
                <th v-if="table.changes" class="text-right">
                  {{ t("audit.overview.change") }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in table.rows" :key="row.key">
                <td>{{ row.label }}</td>
                <td
                  v-for="(cell, index) in row.cells"
                  :key="index"
                  class="text-right tabular-nums"
                >
                  {{ cell }}
                </td>
                <td
                  v-if="table.changes"
                  class="text-right tabular-nums"
                  :class="DELTA_TONE_CLASS[row.change?.tone ?? 'neutral']"
                >
                  {{ row.change?.text ?? "–" }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- The latest run -->
      <div v-else class="mt-6">
        <template v-if="open === 'findings'">
          <AppAuditPanelCaption :title="t('audit.overview.topChecks')">
            <NuxtLink
              v-if="checkRows.total > 0"
              :to="to(ALL_CHECKS_LINK)"
              class="rh-link"
            >
              {{ t("audit.overview.allChecks", { count: checkRows.total }) }}
            </NuxtLink>
          </AppAuditPanelCaption>
          <AppAuditBarList
            v-if="checkRows.rows.length"
            :rows="checkRows.rows"
          />
          <p v-else class="py-2 text-sm text-fg-2">–</p>
        </template>

        <template v-else-if="open === 'lighthouse' || open === 'cwv'">
          <template v-if="state === 'off'">
            <template v-if="measured">
              <AppAuditPanelCaption
                :title="
                  t('audit.overview.lastMeasured', {
                    date: shortDay(measured.run.createdAt),
                    device: t('audit.overview.notes.mobile'),
                  })
                "
              />
              <dl class="flex flex-wrap gap-x-10 gap-y-3 opacity-60">
                <div v-for="figure in dimmed" :key="figure.key">
                  <dt class="text-[13px] text-fg-2">
                    {{ figure.label }}
                  </dt>
                  <dd class="text-[19px] leading-[1.35] font-medium">
                    {{ figure.value }}
                  </dd>
                </div>
              </dl>
            </template>
          </template>
          <AppDetailState
            v-else-if="lighthouseStatus === 'error'"
            compact
            kind="error"
            :message="t('audit.overview.loadError')"
            @retry="emit('need', 'lighthouse')"
          />
          <AppDetailState v-else-if="!lighthouse" compact kind="loading" />
          <template v-else>
            <AppAuditPanelCaption
              :title="
                open === 'cwv'
                  ? t('audit.overview.pagesByRatingMobile')
                  : t('audit.overview.pagesByRating')
              "
              :legend="ratingLegend"
            />
            <AppAuditRatingBars :rows="ratingRows" />
          </template>
        </template>

        <template v-else-if="open === 'response'">
          <AppAuditPanelCaption
            :title="t('audit.overview.responseDistribution', { date: day })"
          />
          <AppAuditBarList v-if="responseBars" :rows="responseBars" />
          <p v-else class="py-2 text-sm text-fg-2">–</p>
        </template>

        <template v-else-if="open === 'content'">
          <AppAuditBarList v-if="contentBars" :rows="contentBars" />
          <p v-else class="py-2 text-sm text-fg-2">–</p>
        </template>

        <div v-else-if="open === 'pages'" class="grid gap-10 md:grid-cols-2">
          <div class="min-w-0">
            <AppAuditPanelCaption
              :title="t('audit.overview.statusCodes', { date: day })"
            />
            <AppAuditBarList v-if="statusBars" :rows="statusBars" />
            <p v-else class="py-2 text-sm text-fg-2">–</p>
          </div>
          <div class="min-w-0">
            <AppAuditPanelCaption
              :title="t('audit.overview.clickDepth', { date: day })"
            />
            <RhStackedBarChart
              v-if="depthCategories.length > 0"
              :categories="depthCategories"
              :series="[{ key: 'depth', color: 'blue' }]"
              :summary="t('audit.overview.clickDepth', { date: day })"
              :height="200"
            />
            <p v-else class="py-2 text-sm text-fg-2">–</p>
          </div>
        </div>
      </div>
    </div>
  </RhDetailKpiStrip>
</template>
