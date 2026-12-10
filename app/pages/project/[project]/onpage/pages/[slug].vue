<script setup lang="ts">
import type { QueryRow } from "~/composables/useProjectData";
import { chartNeedsMetricSwitch, linkKpisToChart } from "~/utils/kpi-select";
import type { RhFact, RhKpiItem } from "~/utils/rh-types";
import {
  DETAIL_SPLIT_CLASS,
  formatAveragePosition,
  formatCount,
  formatDateTime,
  formatPercentNumber,
  formatTimestampDay,
} from "~/utils/detail-format";
import { knownPosition, searchTrendMetrics } from "~/utils/detail-trend";
import {
  percentChange,
  pointChange,
  positionChange,
} from "~/utils/keyword-detail-model";
import {
  canonicalTarget,
  pageIndexability,
  redirectTargets,
  statusCodeKind,
  statusCodeTone,
  type PageStatus,
} from "~/utils/page-detail-model";
import { deltaTone, formatCountDelta } from "~/utils/rh-delta";
import { pageGroupsContaining } from "~/utils/page-group-membership";
import type { PageStatusHistoryEvent } from "~/utils/project-page-status";
import {
  summarizePerformanceTrendMetrics,
  type PerformanceTrendPoint,
} from "~/utils/project-performance-chart";
import {
  normalizeProjectPerformanceFilters,
  translatedCountryOptions,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
  type ProjectPerformanceFilterQuery,
  type ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  displayProjectRelativeUrl,
  displayUrl,
} from "~/utils/prototype-format";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";
import type { PageGroupListResponse } from "~~/shared/types/page-groups";
import type { PageGoogleIndex } from "~~/shared/types/inspection";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";

definePageMeta({ middleware: "auth", layout: "app" });

type PageDetailData = {
  page:
    | (PageStatus & {
        id: string;
        url: string;
        firstFoundAt: string | null;
        discoveredVia: string | null;
        lastStatusCheckAt: string | null;
        statusHistory: PageStatusHistoryEvent[];
      })
    | null;
  queries: QueryRow[];
  trend: PerformanceTrendPoint[];
  deltas: {
    clicks: number | null;
    impressions: number | null;
    ctr: number;
    position: number;
  };
  coverage: {
    queryCount: number;
    queryCountDelta: number;
    top1Count: number;
    top1CountDelta: number;
    top3Count: number;
    top3CountDelta: number;
    top10Count: number;
    top10CountDelta: number;
  };
  topQuery: QueryRow | null;
  /**
   * Always "all". `gsc_daily_query_page` has no country column and GSC's
   * query x page x country cross-section is never synced, so the query
   * attribution covers every country no matter what the country filter says,
   * while the page's own trend is filtered. The page has to say so.
   */
  queryAttributionCountryScope: "all";
  requestedCountry: string;
  lastDate: string | null;
  cwv: {
    lcp: {
      value: number;
      status: "good" | "needs-improvement" | "poor";
    } | null;
    inp: {
      value: number;
      status: "good" | "needs-improvement" | "poor";
    } | null;
    cls: {
      value: number;
      status: "good" | "needs-improvement" | "poor";
    } | null;
    capturedAt: string;
    device: string;
  } | null;
  googleIndex: PageGoogleIndex | null;
  serpKeywords: Array<{
    id: string;
    keyword: string;
    position: number | null;
    change: number | null;
    rankingUrl: string | null;
    targetPageUrl: string | null;
  }>;
};

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const pageCuid = route.params.slug as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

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

useHead({
  link: [
    {
      rel: "canonical",
      href: computed(() => {
        const baseUrl =
          process.env.BETTER_AUTH_URL ||
          (typeof window !== "undefined" ? window.location.origin : "");
        const path = `/project/${encodeURIComponent(projectId)}/onpage/pages/${encodeURIComponent(pageCuid)}`;
        return `${baseUrl}${path}`;
      }).value,
    },
  ],
});

const detailRequest = useAsyncData(
  computed(
    () =>
      `project-page-detail:${projectId}:${pageCuid}:${filterQueryString.value}`,
  ),
  () =>
    $fetch<PageDetailData>(
      `${base}/pages/${encodeURIComponent(pageCuid)}?${filterQueryString.value}`,
      { headers },
    ),
);
const groupsRequest = useAsyncData(
  computed(() => `page-detail-groups:${projectId}:${filterQueryString.value}`),
  () =>
    $fetch<PageGroupListResponse>(
      `${base}/page-groups?${filterQueryString.value}`,
      { headers },
    ),
);
const trackedRequest = useAsyncData(`detail-tracked:${projectId}`, () =>
  $fetch<{ keywords: TrackedKeywordDto[] }>(`${base}/tracked-keywords`, {
    headers,
  }),
);

const { pages, projects } = await useProjectData(
  projectId,
  normalizedFilterQuery,
);
await Promise.all([detailRequest, groupsRequest, trackedRequest]);

const data = computed(() => detailRequest.data.value ?? null);
const page = computed(() => data.value?.page ?? null);

const state = computed(() => {
  if (page.value) return "ready";
  const error = detailRequest.error.value as { statusCode?: number } | null;
  if (error) return error.statusCode === 404 ? "notfound" : "error";
  return data.value ? "notfound" : "loading";
});
const busy = computed(
  () => state.value === "ready" && detailRequest.status.value === "pending",
);

const projectDomain = computed(
  () => projects.value.find((item) => item.id === projectId)?.domain ?? null,
);
const listedPage = computed(() =>
  pages.value.find(
    (item) => item.id === pageCuid || item.id === page.value?.id,
  ),
);
const title = computed(() => {
  /* A failed or running request must not read as a missing page. */
  if (!page.value) {
    return t(
      state.value === "notfound"
        ? "detail.page.notFoundTitle"
        : "detail.page.title",
    );
  }
  return (
    listedPage.value?.title?.trim() ||
    displayProjectRelativeUrl(page.value.url, projectDomain.value)
  );
});
useHead({ title: () => title.value });

const listPath = computed(() =>
  localePath(`/project/${projectId}/onpage/pages?${filterQueryString.value}`),
);
const crumbs = computed(() => [
  {
    label: "OnPage",
    to: localePath(`/project/${projectId}/onpage?${filterQueryString.value}`),
  },
  { label: t("detail.page.crumbPages"), to: listPath.value },
]);

const updatePerformanceFilters = async (
  next: Partial<ProjectPerformanceFilters>,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      period: undefined,
      ...projectPerformanceFiltersToQuery({
        ...performanceFilters.value,
        ...next,
      }),
    },
  });
};

/* ── Header ──────────────────────────────────────────────────────────── */

const indexability = computed(() => pageIndexability(page.value));

const sitemapLabel = computed(() => {
  const via = page.value?.discoveredVia;
  return via ? displayProjectRelativeUrl(via, projectDomain.value) : null;
});

const groups = computed(() =>
  page.value
    ? pageGroupsContaining(groupsRequest.data.value?.groups ?? [], {
        id: page.value.id,
        url: page.value.url,
        title: listedPage.value?.title ?? null,
      })
    : [],
);

/* ── Numbers and chart ───────────────────────────────────────────────── */

const trend = computed(() => data.value?.trend ?? []);

const baseKpis = computed<RhKpiItem[]>(() => {
  const value = data.value;
  if (!value || (value.trend.length === 0 && value.queries.length === 0)) {
    return [];
  }
  const items: RhKpiItem[] = [];
  if (value.trend.length > 0) {
    const sum = summarizePerformanceTrendMetrics(
      value.trend.map((point) => ({
        ...point,
        position: knownPosition(point.position) ?? undefined,
      })),
    );
    items.push(
      {
        key: "clicks",
        label: t("detail.metrics.clicks"),
        value: formatCount(sum.clicks),
        ...percentChange(value.deltas.clicks),
      },
      {
        key: "impressions",
        label: t("detail.metrics.impressions"),
        value: formatCount(sum.impressions),
        ...percentChange(value.deltas.impressions),
      },
      {
        key: "ctr",
        label: t("detail.metrics.ctr"),
        value: formatPercentNumber(sum.ctr),
        unit: "%",
        ...pointChange(t, value.deltas.ctr),
      },
      {
        key: "position",
        label: t("detail.metrics.avgPosition"),
        value: formatAveragePosition(sum.position),
        ...(sum.position === null
          ? {}
          : positionChange(t, value.deltas.position)),
      },
    );
  }
  const coverage = value.coverage;
  items.push(
    {
      key: "queries",
      label: t("detail.metrics.queries"),
      value: formatCount(coverage.queryCount),
      change: formatCountDelta(coverage.queryCountDelta),
      tone: deltaTone(coverage.queryCountDelta),
    },
    {
      key: "top10",
      label: t("detail.page.kpi.top10"),
      value: formatCount(coverage.top10Count),
      change: t("detail.page.kpi.topSplit", {
        top3: formatCount(coverage.top3Count),
        top1: formatCount(coverage.top1Count),
      }),
      tone: "neutral",
    },
  );
  return items;
});

const chartMetric = ref("clicks");
const chartMetrics = computed(() =>
  searchTrendMetrics(t, trend.value, t("detail.page.chartSubtitle")),
);
const chartKeys = computed(() => chartMetrics.value.map((m) => m.key));
const kpis = computed(() => linkKpisToChart(baseKpis.value, chartKeys.value));
const metricSwitch = computed(() =>
  chartNeedsMetricSwitch(chartKeys.value, kpis.value),
);

const notes = useDetailNotes(projectId, () =>
  page.value
    ? {
        startDate: performanceFilters.value.startDate,
        endDate: performanceFilters.value.endDate,
        page: page.value.url,
      }
    : null,
);

const volumes = computed(() => {
  const list = trackedRequest.data.value?.keywords;
  return list ? new Map(list.map((row) => [row.id, row.searchVolume])) : null;
});

/* ── Rail ────────────────────────────────────────────────────────────── */

const targets = computed(() =>
  page.value ? redirectTargets(page.value, page.value.url) : [],
);

const indexFacts = computed<RhFact[]>(() => {
  const status = page.value;
  if (!status) return [];
  const facts: RhFact[] = [];
  const add = (key: string, value: string, extra: Partial<RhFact> = {}) =>
    facts.push({
      key,
      label: t(`detail.page.index.${key}`),
      value,
      ...extra,
    });

  if (status.statusCode) add("httpStatus", String(status.statusCode));
  const canonical = canonicalTarget(status, status.url);
  if (canonical) {
    add(
      "canonical",
      canonical.self ? t("detail.page.index.selfCanonical") : canonical.url,
    );
  }
  add(
    "robotsTxt",
    t(
      status.robotsBlocked === null
        ? "detail.page.index.notChecked"
        : status.robotsBlocked
          ? "detail.page.index.blocked"
          : "detail.page.index.allowed",
    ),
  );
  if (status.lastStatusCheckAt) {
    add("metaRobots", status.metaRobots ?? t("detail.page.index.notSet"));
    add(
      "redirects",
      targets.value.length > 0
        ? formatCount(targets.value.length)
        : t("detail.page.index.none"),
    );
  }
  if (status.firstFoundAt) {
    add("firstFound", formatTimestampDay(status.firstFoundAt));
  }
  if (status.lastStatusCheckAt) {
    add("lastCrawl", formatDateTime(status.lastStatusCheckAt));
  }
  const top = data.value?.topQuery;
  if (top) {
    add("topQuery", top.query, {
      to: top.id
        ? localePath(
            `${projectKeywordQueryPath(projectId, top)}?${filterQueryString.value}`,
          )
        : undefined,
    });
  }
  return facts;
});
</script>

<template>
  <AppDetailPage :busy="busy">
    <RhDetailHeader :crumbs="crumbs" :title="title" :url="page?.url">
      <template v-if="page" #chips>
        <RhChip :tone="statusCodeTone(page.statusCode)">
          {{
            $t(`detail.page.chips.status.${statusCodeKind(page.statusCode)}`, {
              code: page.statusCode,
            })
          }}
        </RhChip>
        <RhChip
          :tone="
            indexability === 'index'
              ? 'ok'
              : indexability === 'noindex'
                ? 'bad'
                : 'neutral'
          "
        >
          {{ $t(`detail.page.chips.index.${indexability}`) }}
        </RhChip>
        <RhChip
          v-if="sitemapLabel"
          class="max-w-full"
          :title="page.discoveredVia ?? undefined"
        >
          {{ $t("detail.page.chips.inSitemap") }}
          <b class="truncate font-medium text-fg">{{ sitemapLabel }}</b>
        </RhChip>
        <AppDetailLinkChip
          v-for="group in groups"
          :key="group.id"
          :to="
            localePath(
              `/project/${projectId}/onpage/pages/groups/${group.id}?${filterQueryString}`,
            )
          "
          :label="$t('detail.page.chips.group')"
          :value="group.name"
        />
        <button
          v-if="groupsRequest.error.value"
          type="button"
          class="rh-link cursor-pointer text-[12.5px]"
          @click="groupsRequest.refresh()"
        >
          {{ $t("detail.page.chips.groupsError") }}
        </button>
      </template>
      <template #actions>
        <AppPrototypeDateRangeFilter
          :label="$t('detail.common.period')"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updatePerformanceFilters"
        />
        <AppPrototypeSelectFilter
          :label="$t('detail.common.country')"
          :model-value="performanceFilters.country"
          :options="translatedCountryOptions($t)"
          @update:model-value="updatePerformanceFilters({ country: $event })"
        />
        <AppDetailNoteAction
          v-if="page"
          :project-id="projectId"
          :pages="[page.url]"
          @created="notes.refresh()"
        />
      </template>
    </RhDetailHeader>

    <AppDetailState v-if="state === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="state === 'error'"
      kind="error"
      @retry="detailRequest.refresh()"
    />
    <AppDetailState
      v-else-if="state === 'notfound'"
      kind="notfound"
      :message="$t('detail.page.notFound')"
      :link-to="listPath"
      :link-label="$t('detail.page.backToList')"
    />
    <template v-else-if="page && data">
      <RhDetailKpiStrip v-model:selected="chartMetric" :items="kpis" />

      <AppDetailChartCard
        v-model:metric="chartMetric"
        :metric-switch="metricSwitch"
        class="mt-[22px]"
        :metrics="chartMetrics"
        :start-date="performanceFilters.startDate"
        :end-date="performanceFilters.endDate"
        :marks="notes.marks.value"
        :loading="busy"
      />

      <div :class="DETAIL_SPLIT_CLASS">
        <div class="min-w-0">
          <AppPageDetailQueries
            :project-id="projectId"
            :filter-query-string="filterQueryString"
            :queries="data.queries"
            :ignores-country="
              data.requestedCountry !== 'all' &&
              data.queryAttributionCountryScope === 'all'
            "
          />
          <AppPageDetailTrackedKeywords
            v-if="data.serpKeywords.length > 0"
            :project-id="projectId"
            :filter-query-string="filterQueryString"
            :keywords="data.serpKeywords"
            :volumes="volumes"
            :volumes-failed="Boolean(trackedRequest.error.value)"
            @retry="trackedRequest.refresh()"
          />
        </div>

        <div class="min-w-0 space-y-[34px]">
          <div>
            <AppPageDetailVitals :cwv="data.cwv" />
          </div>
          <div>
            <RhRowList :title="$t('detail.page.index.title')">
              <RhFacts :items="indexFacts" />
            </RhRowList>
            <div v-if="targets.length > 0" class="mt-2">
              <h3 class="text-[13.5px] text-fg-2">
                {{ $t("detail.page.index.redirectTargets") }}
              </h3>
              <ol class="mt-1 divide-y divide-line-soft">
                <li
                  v-for="(target, index) in targets"
                  :key="target"
                  class="flex gap-3 py-2 text-sm"
                >
                  <span class="shrink-0 text-fg-2">
                    {{
                      index === targets.length - 1
                        ? $t("detail.page.index.target")
                        : $t("detail.page.index.hop", { number: index + 1 })
                    }}
                  </span>
                  <span
                    class="min-w-0 flex-1 text-right font-mono text-[13px] break-all"
                  >
                    {{ displayUrl(target) }}
                  </span>
                </li>
              </ol>
            </div>
          </div>
          <AppPageDetailGoogleIndex :google-index="data.googleIndex" />
          <AppPageDetailStatusHistory :events="page.statusHistory" />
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
