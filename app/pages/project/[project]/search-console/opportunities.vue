<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import {
  displayUrl,
  formatInt,
  formatPct,
  formatPosition,
} from "~/utils/prototype-format";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  DEFAULT_PROJECT_PERFORMANCE_FILTERS,
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";
import { withStrikingDistanceDefaultRange } from "~/utils/striking-distance-filters";
import type { StrikingDistanceResponse } from "~~/shared/types/striking-distance";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";
import {
  STRIKING_DISTANCE_MAX_POSITION,
  STRIKING_DISTANCE_MAX_WINDOW_DAYS,
  STRIKING_DISTANCE_MIN_IMPRESSIONS,
  STRIKING_DISTANCE_MIN_POSITION,
} from "~~/shared/utils/striking-distance";

type DataRow = Record<string, TableCellValue>;

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Striking Distance",
});

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const projectId = route.params.project as string;

// Zeitraum and Land only: the GSC tables have no device or search-type
// dimension, so those controls would do nothing. Without dates in the URL the
// view shows the last 28 days (not the 3 months of the shared filter).
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    withStrikingDistanceDefaultRange(
      route.query as ProjectPerformanceFilterQuery,
    ),
  ),
);

const visiblePerformanceFilterQuery = (
  filters: Partial<ProjectPerformanceFilters>,
) => {
  const query = projectPerformanceFiltersToQuery({
    ...performanceFilters.value,
    ...filters,
    searchType: DEFAULT_PROJECT_PERFORMANCE_FILTERS.searchType,
    device: DEFAULT_PROJECT_PERFORMANCE_FILTERS.device,
  });

  return {
    country: query.country,
    startDate: query.startDate,
    endDate: query.endDate,
    compare: query.compare,
  };
};

const normalizedFilterQuery = computed(() => visiblePerformanceFilterQuery({}));
const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const updatePerformanceFilters = async (
  nextFilters: Partial<ProjectPerformanceFilters>,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      period: undefined,
      searchType: undefined,
      device: undefined,
      ...visiblePerformanceFilterQuery(nextFilters),
    },
  });
};

const updatePerformanceFilter = async (key: "country", value: string) =>
  updatePerformanceFilters({
    [key]: value,
  } as Partial<ProjectPerformanceFilters>);

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const emptyResponse = (): StrikingDistanceResponse => ({
  rows: [],
  totalMatches: 0,
  hasProperty: true,
  window: null,
  comparisonWindow: null,
  windowClamped: false,
  dataThrough: null,
  lastSyncAt: null,
});

// Only this view's own route: the heavy project data bundle is not needed.
const { data, error } = await useAsyncData(
  computed(() => `striking-distance:${projectId}:${filterQueryString.value}`),
  () =>
    $fetch<StrikingDistanceResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/search-console/opportunities?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: emptyResponse, watch: [filterQueryString] },
);

if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, message: "Project not found" });
}

useHead({ title: () => t("opportunities.title") });

const crumbs = computed(() => [
  {
    label: t("opportunities.crumbPerformance"),
    to: localePath(`/project/${projectId}`),
  },
  { label: t("opportunities.title") },
]);

/* ── Freshness line ──────────────────────────────────────────────────────── */

const dayFormatter = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }),
);
const syncFormatter = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }),
);

const formatDay = (value: string) =>
  dayFormatter.value.format(new Date(`${value}T00:00:00.000Z`));

const freshnessParts = computed(() => {
  const response = data.value;
  const parts: string[] = [];

  parts.push(
    t("opportunities.summary", {
      shown: formatInt(response.rows.length),
      total: formatInt(response.totalMatches),
    }),
  );

  if (response.window) {
    parts.push(
      t("opportunities.window", {
        start: formatDay(response.window.startDate),
        end: formatDay(response.window.endDate),
      }),
    );
  }

  if (response.comparisonWindow) {
    parts.push(
      t("opportunities.comparison", {
        start: formatDay(response.comparisonWindow.startDate),
        end: formatDay(response.comparisonWindow.endDate),
      }),
    );
  }

  if (response.dataThrough) {
    parts.push(
      t("opportunities.dataThrough", { date: formatDay(response.dataThrough) }),
    );
  }

  if (response.lastSyncAt) {
    parts.push(
      t("opportunities.lastSync", {
        date: syncFormatter.value.format(new Date(response.lastSyncAt)),
      }),
    );
  }

  return parts;
});

const description = computed(() =>
  t("opportunities.description", {
    min: STRIKING_DISTANCE_MIN_POSITION,
    max: STRIKING_DISTANCE_MAX_POSITION,
    minImpressions: STRIKING_DISTANCE_MIN_IMPRESSIONS,
  }),
);

const emptyText = computed(() => {
  if (!data.value.hasProperty) return t("opportunities.empty.noProperty");
  if (!data.value.window) return t("opportunities.empty.noData");

  return t("opportunities.empty.noMatches", {
    min: STRIKING_DISTANCE_MIN_POSITION,
    max: STRIKING_DISTANCE_MAX_POSITION,
  });
});

/* ── Table ───────────────────────────────────────────────────────────────── */

const columns = computed(() => [
  { key: "query", label: t("opportunities.columns.query") },
  {
    key: "impressions",
    label: t("opportunities.columns.impressions"),
    align: "right" as const,
  },
  {
    key: "clicks",
    label: t("opportunities.columns.clicks"),
    align: "right" as const,
  },
  {
    key: "ctr",
    label: t("opportunities.columns.ctr"),
    align: "right" as const,
  },
  {
    key: "position",
    label: t("opportunities.columns.position"),
    align: "right" as const,
  },
  { key: "bestPage", label: t("opportunities.columns.bestPage") },
  {
    key: "trend",
    label: t("opportunities.columns.trend"),
    align: "right" as const,
  },
]);

// The cells show formatted text; the *Sort fields carry the numbers so a
// column sorts by value rather than by the German-formatted string.
const rows = computed<DataRow[]>(() =>
  data.value.rows.map((row) => ({
    query: row.query,
    impressions: formatInt(row.impressions),
    impressionsSort: row.impressions,
    clicks: formatInt(row.clicks),
    clicksSort: row.clicks,
    ctr: formatPct(row.ctr),
    ctrSort: row.ctr,
    position: formatPosition(row.position),
    positionSort: row.position,
    bestPage: row.bestPage ? displayUrl(row.bestPage.url) : "—",
    trend: row.change,
    // A query without a keyword_queries row has no detail page to open.
    to: row.id
      ? localePath(
          `${projectKeywordQueryPath(projectId, { id: row.id, query: row.query })}?${filterQueryString.value}`,
        )
      : "",
  })),
);

const rowHref = (row: DataRow) =>
  typeof row.to === "string" && row.to.length > 0 ? row.to : undefined;

const trendOf = (row: DataRow) =>
  typeof row.trend === "number" ? row.trend : null;

const sortValueFor = (row: DataRow, columnKey: string) => {
  const sortValue = row[`${columnKey}Sort`];

  return sortValue === undefined ? undefined : sortValue;
};
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="t('opportunities.title')" :crumbs="crumbs">
      <template #actions>
        <AppPrototypeDateRangeFilter
          :label="t('opportunities.filterPeriod')"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updatePerformanceFilters"
        />
        <AppPrototypeSelectFilter
          :label="t('opportunities.filterCountry')"
          :model-value="performanceFilters.country"
          :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
          @update:model-value="updatePerformanceFilter('country', $event)"
        />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-3">
      <p class="text-sm text-muted-foreground">{{ description }}</p>
      <p class="text-xs text-muted-foreground">
        {{ freshnessParts.join(" · ") }}
      </p>
      <p v-if="data.windowClamped" class="text-xs text-amber-500">
        {{
          t("opportunities.windowClamped", {
            days: STRIKING_DISTANCE_MAX_WINDOW_DAYS,
          })
        }}
      </p>
      <p
        v-if="performanceFilters.country !== 'all'"
        class="text-xs text-muted-foreground"
      >
        {{ t("opportunities.bestPageCountryHint") }}
      </p>

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="columns"
          :rows="rows"
          :row-href="rowHref"
          link-column-key="query"
          :sort-value-for="sortValueFor"
          :empty-text="emptyText"
        >
          <template #cell-trend="{ row }">
            <AppRankDeltaCell :change="trendOf(row)" />
          </template>
        </AppPrototypeDataTable>
      </div>
    </section>
  </div>
</template>
