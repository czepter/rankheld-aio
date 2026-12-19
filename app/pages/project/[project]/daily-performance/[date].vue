<script setup lang="ts">
import type { DateValue } from "@internationalized/date";
import { parseDate } from "@internationalized/date";
import { Calendar } from "~/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import type {
  ProjectOverviewData,
  QueryRow,
} from "~/composables/useProjectData";
import { chartNeedsMetricSwitch, linkKpisToChart } from "~/utils/kpi-select";
import type { RhFact, RhKpiItem } from "~/utils/rh-types";
import {
  clickExtremes,
  isEmptyDay,
  isIsoDay,
  type DayDetails,
} from "~/utils/day-detail-model";
import {
  DETAIL_SPLIT_CLASS,
  formatAveragePosition,
  formatCount,
  formatFullDay,
  formatIsoDay,
  formatPercentNumber,
} from "~~/shared/utils/detail-format";
import { searchTrendMetrics } from "~/utils/detail-trend";
import { shiftIsoDay } from "~/utils/iso-day";
import {
  normalizeProjectPerformanceFilters,
  projectPerformanceFiltersToQuery,
  type ProjectPerformanceFilterQuery,
} from "~/utils/project-performance-filters";
import { normalizePageUrl, projectPagePath } from "~/utils/project-page-paths";
import { formatSignedNumber } from "~/utils/prototype-format";
import { driverLabel } from "~/utils/query-label";
import { deltaTone } from "~~/shared/utils/rh-delta";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();

const projectId = route.params.project as string;
const date = route.params.date as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const validDate = isIsoDay(date);
/* The chart shows the four weeks that end on the day. */
const chartStart = validDate ? shiftIsoDay(date, -27) : "";

const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const filterQuery = computed(() =>
  projectPerformanceFiltersToQuery(performanceFilters.value),
);
const filterQueryString = computed(() =>
  new URLSearchParams(filterQuery.value).toString(),
);

const detailsQuery = computed(() =>
  new URLSearchParams({
    date,
    country: performanceFilters.value.country,
    startDate: performanceFilters.value.startDate,
    endDate: performanceFilters.value.endDate,
    compare: performanceFilters.value.compare,
  }).toString(),
);
const detailsRequest = useAsyncData(
  computed(() => `day-detail:${projectId}:${detailsQuery.value}`),
  () =>
    validDate
      ? $fetch<DayDetails>(
          `${base}/performance/daily-details?${detailsQuery.value}`,
          { headers },
        )
      : Promise.resolve(null),
);
const trendQuery = computed(() =>
  new URLSearchParams({
    startDate: chartStart,
    endDate: date,
    country: performanceFilters.value.country,
  }).toString(),
);
const trendRequest = useAsyncData(
  computed(() => `day-detail-trend:${projectId}:${trendQuery.value}`),
  () =>
    validDate
      ? $fetch<ProjectOverviewData>(`${base}/overview?${trendQuery.value}`, {
          headers,
        })
      : Promise.resolve(null),
);
/* Only for the links from the drivers; without them the rows are plain text. */
const pageOptions = useAsyncData(`project-pages-options:${projectId}`, () =>
  $fetch<{ pages: { id: string; url: string }[] }>(`${base}/pages/options`, {
    headers,
  }),
);
const queryList = useAsyncData(
  computed(() => `detail-gsc-queries:${projectId}:${filterQueryString.value}`),
  () =>
    $fetch<{ queries: QueryRow[] }>(
      `${base}/queries?${filterQueryString.value}`,
      { headers },
    ),
);

const notes = useDetailNotes(projectId, () =>
  validDate ? { startDate: chartStart, endDate: date } : null,
);

await Promise.all([detailsRequest, trendRequest, pageOptions, queryList]);

const details = computed(() => detailsRequest.data.value ?? null);
const state = computed(() => {
  if (!validDate) return "notfound";
  if (details.value) return "ready";
  return detailsRequest.error.value ? "error" : "loading";
});
const busy = computed(
  () =>
    state.value === "ready" &&
    [detailsRequest, trendRequest].some(
      (request) => request.status.value === "pending",
    ),
);

const title = computed(() =>
  validDate ? formatFullDay(date) : t("detail.day.notFoundTitle"),
);
useHead({ title: () => title.value });

const overviewPath = computed(() =>
  localePath(`/project/${projectId}?${filterQueryString.value}`),
);
const crumbs = computed(() => [
  { label: t("detail.day.crumbOverview"), to: overviewPath.value },
  { label: t("detail.day.crumbDay") },
]);

/* ── Day navigation ──────────────────────────────────────────────────── */

const currentDate = computed(() => (validDate ? parseDate(date) : null));

const boundary = (value: string | undefined) =>
  value ? parseDate(value) : undefined;
const minDate = computed(() => boundary(performanceFilters.value.startDate));
const maxDate = computed(() => boundary(performanceFilters.value.endDate));

const canGoPrevDay = computed(() => {
  if (!currentDate.value) return false;
  return !minDate.value || currentDate.value.compare(minDate.value) > 0;
});
const canGoNextDay = computed(() => {
  if (!currentDate.value) return false;
  return !maxDate.value || currentDate.value.compare(maxDate.value) < 0;
});

const navigateToDay = (day: string) =>
  navigateTo({
    path: localePath(`/project/${projectId}/daily-performance/${day}`),
    query: filterQuery.value,
  });

const step = (days: number) => navigateToDay(shiftIsoDay(date, days));

const calendarOpen = ref(false);
const handleDateSelect = (day: DateValue | undefined) => {
  if (!day) return;
  calendarOpen.value = false;
  void navigateToDay(day.toString());
};
const selectChartDay = (day: string) => {
  if (day !== date) void navigateToDay(day);
};

/* ── Numbers and chart ───────────────────────────────────────────────── */

const emptyDay = computed(() =>
  details.value ? isEmptyDay(details.value) : false,
);

const baseKpis = computed<RhKpiItem[]>(() => {
  const value = details.value;
  if (!value || emptyDay.value) return [];
  const { summary } = value;
  const againstWeek = (delta: number) => ({
    change: t("detail.day.againstWeek", {
      change: formatSignedNumber(delta),
    }),
    tone: deltaTone(delta),
  });
  const items: RhKpiItem[] = [
    {
      key: "clicks",
      label: t("detail.metrics.clicks"),
      value: formatCount(summary.clicks),
      ...againstWeek(summary.clicksDelta7d),
    },
    {
      key: "impressions",
      label: t("detail.metrics.impressions"),
      value: formatCount(summary.impressions),
      ...againstWeek(summary.impressionsDelta7d),
    },
  ];
  if (summary.impressions > 0) {
    items.push({
      key: "ctr",
      label: t("detail.metrics.ctr"),
      value: formatPercentNumber(summary.ctr * 100),
      unit: "%",
    });
  }
  if (summary.position !== null) {
    items.push({
      key: "position",
      label: t("detail.metrics.avgPosition"),
      value: formatAveragePosition(summary.position),
    });
  }
  return items;
});

const chartMetric = ref<string | null>("clicks");
const chartMetrics = computed(() =>
  searchTrendMetrics(
    t,
    trendRequest.data.value?.trend ?? [],
    t("detail.day.chartSubtitle"),
  ),
);
const chartKeys = computed(() => chartMetrics.value.map((m) => m.key));
const kpis = computed(() => linkKpisToChart(baseKpis.value, chartKeys.value));
const metricSwitch = computed(() =>
  chartNeedsMetricSwitch(chartKeys.value, kpis.value),
);

/* ── Links and rail ──────────────────────────────────────────────────── */

const pageIdByUrl = computed(
  () =>
    new Map(
      (pageOptions.data.value?.pages ?? []).map((page) => [
        normalizePageUrl(page.url),
        page.id,
      ]),
    ),
);
const pageLink = (url: string) => {
  const id = pageIdByUrl.value.get(normalizePageUrl(url));
  return id
    ? localePath(
        `${projectPagePath(projectId, { id, url })}?${filterQueryString.value}`,
      )
    : null;
};

const queryByText = computed(
  () =>
    new Map(
      (queryList.data.value?.queries ?? []).map((row) => [
        normalizeProjectKeywordQuery(row.query),
        row,
      ]),
    ),
);
const queryLink = (query: string) => {
  const row = queryByText.value.get(normalizeProjectKeywordQuery(query));
  return row?.id
    ? localePath(
        `${projectKeywordQueryPath(projectId, row)}?${filterQueryString.value}`,
      )
    : null;
};

const facts = computed<RhFact[]>(() => {
  const value = details.value;
  if (!value) return [];
  const list: RhFact[] = [
    { key: "day", label: t("detail.day.facts.day"), value: formatIsoDay(date) },
    {
      key: "baseline",
      label: t("detail.day.facts.baseline"),
      value: `${formatIsoDay(shiftIsoDay(date, -7))} – ${formatIsoDay(shiftIsoDay(date, -1))}`,
    },
    {
      key: "rows",
      label: t("detail.day.facts.rows"),
      value: formatCount(value.rows.length),
    },
  ];
  const { gain, loss } = clickExtremes(value.rows);
  for (const [key, row] of [
    ["gain", gain],
    ["loss", loss],
  ] as const) {
    if (!row) continue;
    list.push({
      key,
      label: t(`detail.day.facts.${key}`),
      value: `${driverLabel(t, row)} (${formatSignedNumber(row.clicksDelta7d)})`,
    });
  }
  return list;
});
</script>

<template>
  <AppDetailPage :busy="busy">
    <RhDetailHeader :crumbs="crumbs" :title="title">
      <template v-if="validDate" #actions>
        <div class="flex max-w-full items-center gap-1">
          <RhButton
            variant="secondary"
            class="!px-2.5 disabled:cursor-default disabled:opacity-50"
            :disabled="!canGoPrevDay"
            :aria-label="$t('detail.day.previous')"
            @click="step(-1)"
          >
            <Icon
              name="lucide:chevron-left"
              class="size-4"
              aria-hidden="true"
            />
          </RhButton>
          <Popover v-model:open="calendarOpen">
            <PopoverTrigger as-child>
              <button
                type="button"
                class="inline-flex h-[34px] cursor-pointer items-center gap-[7px] rounded-md bg-raised px-3.5 text-sm font-medium text-fg hover:bg-btn-hover"
                :aria-label="
                  $t('detail.day.pickDay', { day: formatIsoDay(date) })
                "
              >
                <Icon
                  name="lucide:calendar"
                  class="size-4"
                  aria-hidden="true"
                />
                {{ formatIsoDay(date) }}
              </button>
            </PopoverTrigger>
            <PopoverContent class="w-auto p-0" align="center">
              <Calendar
                :model-value="currentDate!"
                :min-value="minDate"
                :max-value="maxDate"
                @update:model-value="handleDateSelect($event as DateValue)"
              />
            </PopoverContent>
          </Popover>
          <RhButton
            variant="secondary"
            class="!px-2.5 disabled:cursor-default disabled:opacity-50"
            :disabled="!canGoNextDay"
            :aria-label="$t('detail.day.next')"
            @click="step(1)"
          >
            <Icon
              name="lucide:chevron-right"
              class="size-4"
              aria-hidden="true"
            />
          </RhButton>
        </div>
        <AppDetailNoteAction
          :project-id="projectId"
          :date="date"
          @created="notes.refresh()"
        />
      </template>
    </RhDetailHeader>

    <AppDetailState v-if="state === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="state === 'error'"
      kind="error"
      @retry="detailsRequest.refresh()"
    />
    <AppDetailState
      v-else-if="state === 'notfound'"
      kind="notfound"
      :message="$t('detail.day.notFound')"
      :link-to="overviewPath"
      :link-label="$t('detail.day.backToOverview')"
    />
    <template v-else-if="details">
      <RhDetailKpiStrip v-model:selected="chartMetric" :items="kpis">
        <AppDetailChartCard
          v-model:metric="chartMetric"
          :metric-switch="metricSwitch"
          :metrics="chartMetrics"
          :start-date="chartStart"
          :end-date="date"
          :marks="notes.marks.value"
          :loading="trendRequest.status.value === 'pending'"
          :error="trendRequest.error.value ? $t('detail.day.chartError') : null"
          selectable-days
          @select-day="selectChartDay"
          @retry="trendRequest.refresh()"
        />
      </RhDetailKpiStrip>
      <AppDetailState
        v-if="emptyDay"
        kind="empty"
        :message="$t('detail.day.noData')"
      />

      <div :class="DETAIL_SPLIT_CLASS">
        <AppDayDetailDrivers
          :rows="details.rows"
          :query-link="queryLink"
          :page-link="pageLink"
        />
        <div class="min-w-0 space-y-[34px]">
          <RhRowList :title="$t('detail.day.facts.title')">
            <RhFacts :items="facts" />
          </RhRowList>
          <AppDetailNotes
            :project-id="projectId"
            :notes="notes.notes.value"
            :marks="notes.marks.value"
            :failed="notes.failed.value"
            @changed="notes.refresh()"
          />
        </div>
      </div>
    </template>
  </AppDetailPage>
</template>
