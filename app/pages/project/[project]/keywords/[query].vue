<script setup lang="ts">
import type { PageRow } from "~/composables/useProjectData";
import {
  displayUrl,
  formatInt,
  formatOptionalPosition,
  formatPct,
  metricChangeTone,
} from "~/utils/prototype-format";
import {
  projectKeywordQueryPath,
  type ProjectKeywordQueryPathRow,
} from "~~/shared/utils/project-keyword-query-paths";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";
import { projectPagePath } from "~/utils/project-page-paths";
import { getRelatedProjectQueries } from "~/utils/project-related-queries";

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const keywordQueryId = route.params.query as string;
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const normalizedFilterQuery = computed(() =>
  projectPerformanceFiltersToQuery(performanceFilters.value),
);
const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const { queries } = await useProjectData(projectId, normalizedFilterQuery);

type QueryDetailData = {
  query: string | null;
  keywordQuery: {
    id: string;
    firstSeenDate: string | null;
    lastSeenDate: string | null;
    targetPage: {
      id: string | null;
      url: string;
    } | null;
  } | null;
  pages: PageRow[];
  historicalPages: Array<PageRow & { lastDate: string }>;
  trend: Array<{
    date: string;
    clicks: number;
  }>;
  deltas: {
    clicks: number | null;
    impressions: number | null;
    ctr: number;
    position: number;
  };
  coverage: {
    pageCount: number;
    pageCountDelta: number;
    bestPosition: number | null;
    bestPositionDelta: number;
    top3Count: number;
    top3CountDelta: number;
    top10Count: number;
    top10CountDelta: number;
  };
  bestPage: PageRow | null;
  lastDate: string | null;
};

const emptyQueryDetail = (): QueryDetailData => ({
  query: null,
  keywordQuery: null,
  pages: [],
  historicalPages: [],
  trend: [],
  deltas: {
    clicks: null,
    impressions: null,
    ctr: 0,
    position: 0,
  },
  coverage: {
    pageCount: 0,
    pageCountDelta: 0,
    bestPosition: null,
    bestPositionDelta: 0,
    top3Count: 0,
    top3CountDelta: 0,
    top10Count: 0,
    top10CountDelta: 0,
  },
  bestPage: null,
  lastDate: null,
});

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data: queryDetail } = await useAsyncData(
  `project-query-detail:${projectId}:${keywordQueryId}`,
  () =>
    $fetch<QueryDetailData>(
      `/api/projects/${encodeURIComponent(projectId)}/queries/${encodeURIComponent(keywordQueryId)}?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: emptyQueryDetail, watch: [filterQueryString] },
);

const keyword = computed(
  () => queries.value.find((q) => q.id === keywordQueryId) ?? null,
);

const queryText = computed(
  () => keyword.value?.query ?? queryDetail.value.query ?? keywordQueryId,
);

useHead({ title: () => queryText.value });

const title = computed(() =>
  keyword.value ? `"${keyword.value.query}"` : `"${queryText.value}"`,
);

const crumbs = computed(() => [
  {
    label: "Performance",
    to: localePath(`/project/${projectId}?${filterQueryString.value}`),
  },
  {
    label: "Suchanfragen",
    to: localePath(`/project/${projectId}/queries?${filterQueryString.value}`),
  },
  { label: queryText.value },
]);

const backPath = computed(() =>
  localePath(`/project/${projectId}/queries?${filterQueryString.value}`),
);

const rankedPages = computed(() => queryDetail.value.pages);
const historicalPages = computed(() => queryDetail.value.historicalPages);

const relatedQueries = computed(() =>
  getRelatedProjectQueries(keyword.value, queries.value),
);

const pageCoverage = computed(() => ({
  pages: formatInt(queryDetail.value.coverage.pageCount),
  pagesDelta: queryDetail.value.coverage.pageCountDelta,
  bestPosition:
    queryDetail.value.coverage.bestPosition === null
      ? "—"
      : formatOptionalPosition(queryDetail.value.coverage.bestPosition),
  bestPositionDelta: queryDetail.value.coverage.bestPositionDelta,
  top3: formatInt(queryDetail.value.coverage.top3Count),
  top3Delta: queryDetail.value.coverage.top3CountDelta,
  top10: formatInt(queryDetail.value.coverage.top10Count),
  top10Delta: queryDetail.value.coverage.top10CountDelta,
}));

const updatePerformanceFilters = async (
  nextFilters: Partial<ProjectPerformanceFilters>,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      period: undefined,
      ...projectPerformanceFiltersToQuery({
        ...performanceFilters.value,
        ...nextFilters,
      }),
    },
  });
};

const signedDeltaFormatter = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const formatSignedDelta = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value)
    ? `${value >= 0 ? "+" : ""}${signedDeltaFormatter.format(value)}`
    : undefined;

const formatSignedPercentDelta = (value: number | null | undefined) => {
  const formatted = formatSignedDelta(value);

  return formatted ? `${formatted} %` : undefined;
};

const formatSignedPointDelta = (value: number | null | undefined) => {
  const formatted = formatSignedDelta(value);

  return formatted ? `${formatted} pp` : undefined;
};

const nullableDelta = (value: number | null | undefined) =>
  value === null ? undefined : value;

const queryMetricCards = computed(() => [
  {
    key: "clicks",
    label: "Klicks",
    value: formatInt(keyword.value?.clicks ?? 0),
    change: formatSignedPercentDelta(queryDetail.value.deltas.clicks),
    tone: metricChangeTone(nullableDelta(queryDetail.value.deltas.clicks)),
  },
  {
    key: "impressions",
    label: "Impressions",
    value: formatInt(keyword.value?.impressions ?? 0),
    change: formatSignedPercentDelta(queryDetail.value.deltas.impressions),
    tone: metricChangeTone(nullableDelta(queryDetail.value.deltas.impressions)),
  },
  {
    key: "ctr",
    label: "CTR",
    value: formatPct(keyword.value?.ctr ?? 0),
    change: formatSignedPointDelta(queryDetail.value.deltas.ctr),
    tone: metricChangeTone(queryDetail.value.deltas.ctr),
  },
  {
    key: "position",
    label: "Position",
    value: formatOptionalPosition(keyword.value?.position),
    change: formatSignedDelta(queryDetail.value.deltas.position),
    tone: metricChangeTone(queryDetail.value.deltas.position, {
      lowerIsBetter: true,
    }),
  },
]);

const queryCoverageMetricCards = computed(() => [
  {
    key: "pages",
    label: "Seiten",
    value: pageCoverage.value.pages,
    change: pageCoverage.value.pagesDelta,
    tone: metricChangeTone(pageCoverage.value.pagesDelta),
  },
  {
    key: "bestPosition",
    label: "Beste Pos.",
    value: pageCoverage.value.bestPosition,
    change: formatSignedDelta(pageCoverage.value.bestPositionDelta),
    tone: metricChangeTone(pageCoverage.value.bestPositionDelta, {
      lowerIsBetter: true,
    }),
  },
  {
    key: "top3",
    label: "Top 3 Seiten",
    value: pageCoverage.value.top3,
    change: pageCoverage.value.top3Delta,
    tone: metricChangeTone(pageCoverage.value.top3Delta),
  },
  {
    key: "top10",
    label: "Top 10 Seiten",
    value: pageCoverage.value.top10,
    change: pageCoverage.value.top10Delta,
    tone: metricChangeTone(pageCoverage.value.top10Delta),
  },
]);

const rankedPageRows = computed(() =>
  rankedPages.value.map((pageRow) => ({
    page: displayUrl(pageRow.url),
    clicks: formatInt(pageRow.clicks),
    impressions: formatInt(pageRow.impressions),
    ctr: formatPct(pageRow.ctr),
    position: formatOptionalPosition(pageRow.position),
    status: "Aktiv",
    to: pagePath(pageRow),
  })),
);

const historicalPageRows = computed(() =>
  historicalPages.value.map((pageRow) => ({
    page: displayUrl(pageRow.url),
    clicks: formatInt(pageRow.clicks),
    impressions: formatInt(pageRow.impressions),
    ctr: formatPct(pageRow.ctr),
    position: formatOptionalPosition(pageRow.position),
    lastSeen: formatOptionalDate(pageRow.lastDate),
    to: pagePath(pageRow),
  })),
);

const pageColumns = [
  { key: "page", label: "Seite" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressions", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Pos.", align: "right" as const },
  { key: "status", label: "Status", align: "left" as const },
];

const historicalColumns = [
  { key: "page", label: "Seite" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressions", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Pos.", align: "right" as const },
  { key: "lastSeen", label: "Zuletzt", align: "right" as const },
];

const rowDestination = (row: Record<string, string | number>) =>
  typeof row.to === "string" ? row.to : undefined;

const pagePath = (page: PageRow) =>
  localePath(`${projectPagePath(projectId, page)}?${filterQueryString.value}`);

const keywordPath = (query: ProjectKeywordQueryPathRow) =>
  localePath(
    `${projectKeywordQueryPath(projectId, query)}?${filterQueryString.value}`,
  );

const dateLabelFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function formatDateRangeLabel(start: string, end: string) {
  const startDate = new Date(`${start}T00:00:00.000Z`);
  const endDate = new Date(`${end}T00:00:00.000Z`);

  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return "";
  }

  return `${dateLabelFormatter.format(startDate)} - ${dateLabelFormatter.format(endDate)}`;
}

const trendDateRangeLabel = computed(() => {
  const trend = queryDetail.value.trend;

  if (trend.length > 0) {
    return formatDateRangeLabel(trend[0]!.date, trend[trend.length - 1]!.date);
  }

  return formatDateRangeLabel(
    performanceFilters.value.startDate,
    performanceFilters.value.endDate,
  );
});

function formatOptionalDate(value: string | null) {
  if (!value) return "Nicht verfügbar";

  const date = new Date(`${value}T00:00:00.000Z`);

  return Number.isNaN(date.getTime())
    ? "Nicht verfügbar"
    : dateLabelFormatter.format(date);
}
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="title" :crumbs="crumbs">
      <template #actions>
        <AppPrototypeDateRangeFilter
          label="Zeitraum"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updatePerformanceFilters"
        />
        <AppPrototypeSelectFilter
          label="Land"
          :model-value="performanceFilters.country"
          :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
          @update:model-value="updatePerformanceFilters({ country: $event })"
        />
      </template>
    </AppPrototypePageHeader>

    <section class="prototype-content space-y-4">
      <div class="flex items-center justify-between gap-3">
        <NuxtLink
          :to="backPath"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-primary"
        >
          <Icon name="lucide:arrow-left" class="size-3.5" aria-hidden="true" />
          Zurück
        </NuxtLink>
        <span class="text-xs text-muted-foreground">
          Zeitraum: {{ trendDateRangeLabel }}
        </span>
      </div>

      <template v-if="keyword">
        <div
          class="grid gap-0 overflow-hidden rounded-md border border-border sm:grid-cols-2 xl:grid-cols-4"
        >
          <AppMetricCard
            v-for="card in queryMetricCards"
            :key="card.key"
            :label="card.label"
            :value="card.value"
            :change="card.change"
            :tone="card.tone"
          />
          <AppMetricCard
            v-for="card in queryCoverageMetricCards"
            :key="card.key"
            :label="card.label"
            :value="card.value"
            :change="card.change"
            :tone="card.tone"
          />
        </div>

        <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div class="space-y-4">
            <AppPrototypeTrendChart
              v-if="queryDetail.trend.length > 0"
              :trend="queryDetail.trend"
              :date-range-label="trendDateRangeLabel"
              :annotation-endpoint="`/api/projects/${encodeURIComponent(projectId)}/annotations`"
              :annotation-filter="{ keyword: queryText }"
              :annotation-context="{
                keywords: [queryText],
                pages: rankedPages.map((page) => page.url),
              }"
              :annotation-default-links="{
                keywords: [queryText],
              }"
            />

            <div v-else class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">
                  Klicks — {{ trendDateRangeLabel }}
                </h2>
                <span class="text-xs text-muted-foreground">Websuche</span>
              </div>
              <div class="p-6 text-sm text-muted-foreground">
                Keine query-spezifischen Verlaufsdaten verfügbar.
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">
                  Seiten, die für diese Suchanfrage ranken
                </h2>
                <span class="text-xs text-muted-foreground">
                  {{ formatInt(rankedPages.length) }} Seiten
                </span>
              </div>
              <div class="overflow-x-auto">
                <AppPrototypeDataTable
                  :columns="pageColumns"
                  :rows="rankedPageRows"
                  :row-to="rowDestination"
                  empty-text="Keine query-spezifischen Seitendaten verfügbar."
                />
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">
                  Seiten, die früher für diese Suchanfrage rankten
                </h2>
                <span class="text-xs text-muted-foreground">
                  {{ formatInt(historicalPages.length) }} Seiten
                </span>
              </div>
              <div class="overflow-x-auto">
                <AppPrototypeDataTable
                  :columns="historicalColumns"
                  :rows="historicalPageRows"
                  :row-to="rowDestination"
                  empty-text="Keine früher rankenden Seiten verfügbar."
                />
              </div>
            </div>
          </div>

          <aside class="space-y-4">
            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Suchanfragen-Info</h2>
                <span
                  class="inline-flex rounded-sm border border-[rgba(74,222,128,0.25)] bg-[rgba(74,222,128,0.1)] px-2 py-0.5 text-xs font-medium text-success"
                >
                  Daten vorhanden
                </span>
              </div>
              <dl class="divide-y divide-border px-4 text-xs">
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Suchanfrage</dt>
                  <dd class="max-w-[180px] truncate font-mono">
                    {{ keyword.query }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Ziel-Seite</dt>
                  <dd
                    class="max-w-[180px] truncate font-mono"
                    :title="
                      queryDetail.keywordQuery?.targetPage?.url ??
                      queryDetail.bestPage?.url
                    "
                  >
                    {{
                      queryDetail.keywordQuery?.targetPage
                        ? displayUrl(queryDetail.keywordQuery.targetPage.url)
                        : queryDetail.bestPage
                          ? displayUrl(queryDetail.bestPage.url)
                          : "Nicht verfügbar"
                    }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Erste Daten</dt>
                  <dd class="font-mono">
                    {{
                      formatOptionalDate(
                        queryDetail.keywordQuery?.firstSeenDate ?? null,
                      )
                    }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Letzte Daten</dt>
                  <dd class="font-mono">
                    {{
                      formatOptionalDate(
                        queryDetail.keywordQuery?.lastSeenDate ??
                          queryDetail.lastDate,
                      )
                    }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Beste Seite</dt>
                  <dd
                    class="max-w-[180px] truncate font-mono"
                    :title="queryDetail.bestPage?.url"
                  >
                    {{
                      queryDetail.bestPage
                        ? displayUrl(queryDetail.bestPage.url)
                        : "Nicht verfügbar"
                    }}
                  </dd>
                </div>
              </dl>
            </div>

            <div class="prototype-card overflow-hidden">
              <div class="border-b border-border px-4 py-3">
                <h2 class="text-sm font-semibold">Verwandte Anfragen</h2>
              </div>
              <div class="divide-y divide-border">
                <NuxtLink
                  v-for="queryRow in relatedQueries"
                  :key="queryRow.query"
                  :to="keywordPath(queryRow)"
                  class="flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-secondary/40"
                >
                  <span class="truncate font-mono text-foreground">
                    {{ queryRow.query }}
                  </span>
                  <span class="shrink-0 font-mono text-muted-foreground">
                    Pos. {{ formatOptionalPosition(queryRow.position) }}
                  </span>
                </NuxtLink>
                <p
                  v-if="relatedQueries.length === 0"
                  class="px-4 py-6 text-sm text-muted-foreground"
                >
                  Keine verwandten Anfragen verfügbar.
                </p>
              </div>
            </div>
          </aside>
        </div>
      </template>

      <div v-else class="prototype-card p-6">
        <div class="max-w-xl">
          <h2 class="text-base font-semibold">Suchanfrage nicht gefunden</h2>
          <p class="mt-2 text-sm text-muted-foreground">
            Für "{{ queryText }}" liegen in diesem Projekt aktuell keine
            Performance-Daten vor.
          </p>
          <NuxtLink
            :to="backPath"
            class="mt-4 inline-flex text-sm font-medium text-primary"
          >
            Zurück zu Suchanfragen
          </NuxtLink>
        </div>
      </div>
    </section>
  </div>
</template>
