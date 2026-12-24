<script setup lang="ts">
/* One keyword, whichever route opened it: the tracked SERP keyword and the
   Search Console query with the same text. */
import type { KeywordDetailSource } from "~/composables/useKeywordDetailPage";
import type { RhFact } from "~/utils/rh-types";
import { findTrackedVariants } from "~/utils/keyword-detail-match";
import {
  keywordChartMetrics,
  keywordKpis,
  keywordPeriodFacts,
} from "~/utils/keyword-detail-model";
import {
  DETAIL_SPLIT_CLASS,
  formatAveragePosition,
  formatIsoDay,
  urlPath,
} from "~~/shared/utils/detail-format";
import {
  translatedCountryOptions,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
} from "~/utils/project-performance-filters";
import { getRelatedProjectQueries } from "~/utils/project-related-queries";
import { normalizePageUrl, projectPagePath } from "~/utils/project-page-paths";
import { linkKpisToChart } from "~/utils/kpi-select";
import { metricFamily } from "~/utils/detail-chart";
import {
  aheadMetric,
  cpcMetric,
  volumeMetric,
} from "~/utils/keyword-market-metrics";
import { displayDomain } from "~/utils/prototype-format";
import { queryLabel } from "~/utils/query-label";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";
import { UNASSIGNED_KEYWORD_QUERY } from "~~/shared/utils/project-unassigned-keyword";

const props = defineProps<{ source: KeywordDetailSource; routeId: string }>();

const route = useRoute();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const { t, locale } = useI18n();
const projectId = route.params.project as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const page = useKeywordDetailPage(projectId, props.source, props.routeId);
const { filters, filterQueryString, trackedList, queryList } = page;

/* In turn: each stage needs what the one before it found. */
await page.listsReady;
const gscRequest = page.useGscDetail();
await gscRequest;
const ranking = page.useRanking();
await ranking.ready;

const pageOptions = useAsyncData(`project-pages-options:${projectId}`, () =>
  $fetch<{ pages: { id: string; url: string }[] }>(`${base}/pages/options`, {
    headers,
  }),
);
const groupOptions = useAsyncData(
  `tracked-keyword-groups-options:${projectId}`,
  () =>
    $fetch<{ groups: { id: string; name: string }[] }>(
      `${base}/tracked-keyword-groups`,
      { headers },
    ),
);
const names = useMarketNames();
/* Only the competitor rows' links depend on this. */
const competitorList = useAsyncData(`detail-competitors:${projectId}`, () =>
  $fetch<{ competitors: { id: string; domain: string }[] }>(
    `${base}/competitors`,
    { headers },
  ),
);

/* Only questions answered on an own profile depend on this; a failure just
   leaves them out. */
const ownProfiles = useAsyncData(`own-profiles:${projectId}`, () =>
  $fetch<{ urls: string[] }>(`${base}/own-profiles`, { headers }).catch(() => ({
    urls: [] as string[],
  })),
);

/* Recognises the project in the local pack; without it that block stays
   "not recorded". */
const businessName = useAsyncData(`google-business-name:${projectId}`, () =>
  $fetch<{ name: string | null }>(`${base}/google-business-name`, {
    headers,
  }).catch(() => ({ name: null })),
);

const projectData = await useProjectData();
await Promise.all([
  businessName,
  pageOptions,
  groupOptions,
  competitorList,
  ownProfiles,
]);
const ownProfileUrls = computed(() => ownProfiles.data.value?.urls ?? []);
const googleBusinessName = computed(
  () => businessName.data.value?.name ?? null,
);

const detail = computed(() => ranking.detail.value ?? null);
const snapshot = computed(() => ranking.snapshot.value ?? null);
const history = computed(() => ranking.history.value?.history ?? []);
const queryDetail = computed(() => gscRequest.data.value ?? null);
const gscRow = page.gscRow;

const statusOf = (error: unknown) =>
  (error as { statusCode?: number } | null | undefined)?.statusCode;

/** Anything Search Console knows about the query in the selected range. */
const hasGscData = computed(() => {
  const data = queryDetail.value;
  return Boolean(
    gscRow.value ||
    data?.trend.length ||
    data?.pages.length ||
    data?.historicalPages.length,
  );
});
const showQuery = computed(() => hasGscData.value && queryDetail.value);

const isTrackedRoute = props.source === "tracked";
const trackingExpected = computed(() => Boolean(page.trackedId.value));
const detailError = computed(() => ranking.detailRequest.error.value);
/* Only a list that answered can say a keyword is not tracked. */
const untracked = computed(
  () =>
    !trackingExpected.value &&
    Boolean(trackedList.data.value) &&
    !trackedList.error.value &&
    Boolean(page.keywordText.value),
);

type PageState = "ready" | "loading" | "error" | "notfound";
const state = computed<PageState>(() => {
  if (detail.value || hasGscData.value) return "ready";
  if (isTrackedRoute) {
    if (statusOf(detailError.value) === 404) return "notfound";
    return detailError.value ? "error" : "loading";
  }
  if (
    queryList.error.value ||
    gscRequest.error.value ||
    trackedList.error.value ||
    (detailError.value && statusOf(detailError.value) !== 404)
  ) {
    return "error";
  }
  const pending = [gscRequest, ranking.detailRequest].some(
    (request) => request.status.value === "pending",
  );
  return pending ? "loading" : "notfound";
});

const busy = computed(
  () =>
    state.value === "ready" &&
    [
      queryList,
      gscRequest,
      ranking.detailRequest,
      ranking.historyRequest,
      ranking.snapshotRequest,
    ].some((request) => request.status.value === "pending"),
);

const retryAll = async () => {
  await Promise.all([trackedList.refresh(), queryList.refresh()]);
  await Promise.all([gscRequest.refresh(), ranking.refresh()]);
};

const synthetic = computed(
  () =>
    Boolean(gscRow.value?.isSynthetic) ||
    page.keywordText.value === UNASSIGNED_KEYWORD_QUERY,
);

const title = computed(
  () =>
    (detail.value?.keyword ??
      gscRow.value?.query ??
      (queryDetail.value?.keywordQuery || hasGscData.value
        ? page.keywordText.value
        : "")) ||
    /* A failed or running request must not read as a missing keyword. */
    t(
      state.value === "notfound"
        ? "detail.keyword.notFoundTitle"
        : "detail.keyword.title",
    ),
);
/* The title as shown; notes keep linking the keyword by its own text. */
const heading = computed(() => queryLabel(t, title.value));
useHead({ title: () => heading.value });

const projectDomain = computed(
  () =>
    projectData.projects.value.find((item) => item.id === projectId)?.domain ??
    null,
);

/* ── Header ──────────────────────────────────────────────────────────── */

const serpView = computed(() => isTrackedRoute || trackingExpected.value);

const listPath = computed(() =>
  localePath(
    `/project/${projectId}/${serpView.value ? "serp-tracking/keywords" : "search-console/queries"}?${filterQueryString.value}`,
  ),
);
const crumbs = computed(() => [
  {
    label: serpView.value ? t("serp.overview.title") : "Search Console",
    to: localePath(
      `/project/${projectId}/${serpView.value ? "serp-tracking" : "search-console"}?${filterQueryString.value}`,
    ),
  },
  {
    label: t(
      serpView.value
        ? "detail.keyword.crumbKeywords"
        : "detail.keyword.crumbQueries",
    ),
    to: listPath.value,
  },
]);

const placeLabel = (row: { locationCode: number; languageCode: string }) =>
  names.market(row.locationCode, row.languageCode);

const trackingChip = computed(() => {
  const value = detail.value;
  if (!value) return null;
  if (!value.active) {
    return { tone: "warn" as const, text: t("detail.keyword.chips.paused") };
  }
  if (value.pending) {
    return { tone: "warn" as const, text: t("detail.keyword.chips.pending") };
  }
  return {
    tone: "ok" as const,
    text: t("detail.keyword.chips.tracked", {
      frequency: t(
        `serp.keywordsPage.frequencyLabels.${value.fetchFrequency}`,
      ).toLocaleLowerCase("de-DE"),
    }),
  };
});

/* The tracking and the query each have a target page of their own. */
const targetChips = computed(() => {
  const tracked = detail.value?.targetPageUrl ?? null;
  const query = queryDetail.value?.keywordQuery?.targetPage?.url ?? null;
  if (
    tracked &&
    query &&
    normalizePageUrl(tracked) !== normalizePageUrl(query)
  ) {
    return [
      { key: "tracking", label: "targetTracking", url: tracked },
      { key: "query", label: "targetQuery", url: query },
    ];
  }
  const url = tracked ?? query;
  return url ? [{ key: "target", label: "target", url }] : [];
});

const otherVariants = computed(() =>
  page.variants.value.filter((row) => row.id !== page.trackedId.value),
);

const rankingPath = (id: string) =>
  localePath(
    `/project/${projectId}/serp-tracking/rankings/${encodeURIComponent(id)}?${filterQueryString.value}`,
  );

const showCountry = computed(
  () => hasGscData.value || filters.value.country !== "all",
);

const trackingDialogOpen = ref(false);

async function onTracked() {
  await trackedList.refresh();
  const match = findTrackedVariants(
    page.trackedRows.value,
    page.keywordText.value,
  )[0];
  if (match) await navigateTo(rankingPath(match.id));
}

async function onTrackingChanged() {
  await Promise.all([ranking.refresh(), trackedList.refresh()]);
}

async function onTargetChanged() {
  await Promise.all([queryList.refresh(), gscRequest.refresh()]);
}

/* The key of the Search Console query list, so it shows a new target page. */
const queryListFilterQuery = computed(() =>
  new URLSearchParams({
    country: filters.value.country,
    startDate: filters.value.startDate,
    endDate: filters.value.endDate,
    compare: filters.value.compare,
  }).toString(),
);
const queryListDataKey = computed(
  () => `project-data:${projectId}:queries?${queryListFilterQuery.value}`,
);

/* ── Numbers, chart, notes ───────────────────────────────────────────── */

const baseKpis = computed(() =>
  keywordKpis({
    t,
    detail: detail.value,
    snapshot: snapshot.value,
    row: gscRow.value,
    deltas: queryDetail.value?.deltas ?? null,
    locale: locale.value,
  }),
);

const notes = useDetailNotes(projectId, () =>
  page.keywordText.value
    ? {
        startDate: filters.value.startDate,
        endDate: filters.value.endDate,
        keyword: page.keywordText.value,
      }
    : null,
);

const gscFailed = computed(() => Boolean(gscRequest.error.value));

const chartMetric = ref<string | null>("position");
const chartMetrics = computed(() => {
  const value = detail.value;
  const series = keywordChartMetrics({
    t,
    tracked: Boolean(value),
    daily: value?.fetchFrequency === "high",
    ownName:
      snapshot.value?.ownDomain ?? displayDomain(projectDomain.value ?? ""),
    history: history.value,
    /* A failed query keeps its metrics, so their failure can be shown. */
    gscTrend:
      gscFailed.value || showQuery.value
        ? (queryDetail.value?.trend ?? [])
        : null,
    countryFiltered: filters.value.country !== "all",
    locale: locale.value,
  });
  /* The CTR tile yields its place in a full strip. */
  const ctrTile = baseKpis.value.some((item) => item.key === "ctr");
  const market = value
    ? [
        volumeMetric(t, value, locale.value),
        cpcMetric(t, value, locale.value),
        snapshot.value
          ? aheadMetric({
              t,
              snapshot: snapshot.value,
              history: history.value,
              links: competitorLinks.value,
              subtitle:
                filters.value.country !== "all"
                  ? t("detail.keyword.chart.countryNote")
                  : "",
            })
          : null,
      ]
    : [];
  return [
    ...series.map((metric) =>
      metric.key === "ctr" && !ctrTile
        ? { ...metric, under: "clicks" }
        : metric,
    ),
    ...market.filter((metric) => metric !== null),
  ];
});

const chartKeys = computed(() => chartMetrics.value.map((m) => m.key));
const kpis = computed(() => linkKpisToChart(baseKpis.value, chartKeys.value));
/* A metric without a tile highlights the tile it is offered under. */
const openTile = computed({
  get: () =>
    chartMetrics.value.find((metric) => metric.key === chartMetric.value)
      ?.under ?? chartMetric.value,
  set: (key) => {
    chartMetric.value = key;
  },
});
const panelMetrics = computed(() =>
  metricFamily(chartMetrics.value, chartMetric.value),
);

const chartError = computed(() => {
  const key = chartMetric.value;
  /* The market numbers come with the tracking itself. */
  if (key === "volume" || key === "cpc") return null;
  const fromHistory =
    Boolean(detail.value) &&
    (key === "position" || key === "serpMovement" || key === "ahead");
  const failed = fromHistory
    ? Boolean(ranking.historyRequest.error.value)
    : gscFailed.value;
  return failed ? t("detail.keyword.errors.chart") : null;
});

const retryChart = () =>
  Promise.all([gscRequest.refresh(), ranking.historyRequest.refresh()]);

/* Requests whose failure would otherwise only look like missing data. */
const failures = computed(() => {
  const list: Array<{ key: string; retry: () => unknown }> = [];
  if (queryList.error.value || gscRequest.error.value) {
    list.push({
      key: "gsc",
      retry: async () => {
        await queryList.refresh();
        await gscRequest.refresh();
      },
    });
  }
  /* The tracking on screen is the last one that loaded. */
  const stale =
    Boolean(detail.value) &&
    Boolean(detailError.value) &&
    statusOf(detailError.value) !== 404;
  if (stale) {
    list.push({ key: "trackingStale", retry: retryAll });
  } else if (
    trackedList.error.value ||
    (trackingExpected.value && detailError.value && !detail.value)
  ) {
    list.push({ key: "tracking", retry: retryAll });
  }
  return list;
});

/* ── SERP ────────────────────────────────────────────────────────────── */

/* The endpoint answers 404 while nothing has been measured. */
const snapshotFailed = computed(() => {
  const error = ranking.snapshotRequest.error.value;
  return Boolean(error) && statusOf(error) !== 404;
});

const trackCompetitorError = ref<string | null>(null);

async function onTrackCompetitor(domain: string) {
  trackCompetitorError.value = null;
  try {
    await $fetch(`${base}/competitors`, { method: "POST", body: { domain } });
    await Promise.all([ranking.refresh(), competitorList.refresh()]);
    $toast.success(t("serp.competitors.added", { domain }));
  } catch {
    trackCompetitorError.value = t("serp.detail.snapshot.trackCompetitorError");
    $toast.error(t("serp.detail.snapshot.trackCompetitorError"));
  }
}

const competitorLinks = computed(() =>
  Object.fromEntries(
    (competitorList.data.value?.competitors ?? []).map((row) => [
      row.domain,
      localePath(
        `/project/${projectId}/serp-tracking/competitors/${encodeURIComponent(row.id)}?${filterQueryString.value}`,
      ),
    ]),
  ),
);

/* ── Rail ────────────────────────────────────────────────────────────── */

const relatedFacts = computed<RhFact[]>(() =>
  getRelatedProjectQueries(gscRow.value, page.queries.value).map((row) => ({
    key: row.id,
    label: queryLabel(t, row.query),
    labelTo: row.id
      ? localePath(
          `${projectKeywordQueryPath(projectId, row)}?${filterQueryString.value}`,
        )
      : undefined,
    value: t("detail.keyword.rail.shortPosition", {
      position: formatAveragePosition(row.position, locale.value),
    }),
  })),
);

const periodFacts = computed(() =>
  keywordPeriodFacts({
    t,
    detail: detail.value,
    snapshot: snapshot.value,
    coverage: showQuery.value ? queryDetail.value!.coverage : null,
    locale: locale.value,
  }),
);

const dataFacts = computed<RhFact[]>(() => {
  const data = showQuery.value ? queryDetail.value : null;
  if (!data) return [];
  const facts: RhFact[] = [];
  const day = (key: string, value: string | null | undefined) => {
    if (value) {
      facts.push({
        key,
        label: t(`detail.keyword.facts.${key}`),
        value: formatIsoDay(value, locale.value),
      });
    }
  };
  day("firstData", data.keywordQuery?.firstSeenDate);
  day("lastData", data.keywordQuery?.lastSeenDate ?? data.lastDate);
  if (data.bestPage) {
    facts.push({
      key: "bestPage",
      label: t("detail.keyword.facts.bestPage"),
      value: urlPath(data.bestPage.url),
      title: data.bestPage.url,
      to: data.bestPage.id
        ? localePath(
            `${projectPagePath(projectId, data.bestPage)}?${filterQueryString.value}`,
          )
        : undefined,
    });
  }
  return facts;
});

const showRankingPages = computed(() =>
  Boolean(showQuery.value || snapshot.value),
);
const canEditTargetPage = computed(
  () =>
    Boolean(page.gscQueryId.value) &&
    Boolean(showQuery.value) &&
    !synthetic.value,
);
</script>

<template>
  <AppDetailPage :busy="busy">
    <RhDetailHeader :crumbs="crumbs" :title="heading">
      <template v-if="state === 'ready'" #chips>
        <RhChip v-if="trackingChip" :tone="trackingChip.tone">
          {{ trackingChip.text }}
        </RhChip>
        <RhChip v-if="detail" class="max-w-full">
          <span class="truncate">{{ placeLabel(detail) }}</span>
        </RhChip>
        <NuxtLink
          v-if="detail?.groupId && detail.groupName"
          :to="
            localePath(
              `/project/${projectId}/serp-tracking/keywords/groups/${detail.groupId}`,
            )
          "
          class="max-w-full rounded-full hover:underline"
        >
          <RhChip class="max-w-full">
            {{ $t("detail.keyword.chips.group") }}
            <b class="truncate font-medium text-fg">{{ detail.groupName }}</b>
          </RhChip>
        </NuxtLink>
        <RhChip
          v-for="chip in targetChips"
          :key="chip.key"
          class="max-w-full"
          :title="chip.url"
        >
          {{ $t(`detail.keyword.chips.${chip.label}`) }}
          <b class="truncate font-medium text-fg">{{ urlPath(chip.url) }}</b>
        </RhChip>
        <NuxtLink
          v-for="variant in otherVariants"
          :key="variant.id"
          :to="rankingPath(variant.id)"
          class="rh-link inline-flex h-6 items-center text-[12.5px]"
        >
          {{
            $t("detail.keyword.chips.alsoTracked", {
              place: placeLabel(variant),
            })
          }}
        </NuxtLink>
      </template>
      <template #actions>
        <AppPrototypeDateRangeFilter
          :label="$t('serp.rankings.dateRangeLabel')"
          :compare="filters.compare"
          :date-range="{ start: filters.startDate, end: filters.endDate }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="page.updateFilters"
        />
        <AppPrototypeSelectFilter
          v-if="showCountry"
          :label="$t('detail.keyword.country')"
          :model-value="filters.country"
          :options="translatedCountryOptions($t)"
          @update:model-value="page.updateFilters({ country: $event })"
        />
        <AppPageComparisonEntryButton
          v-if="detail && page.trackedId.value"
          :project-id="projectId"
          :tracked-id="page.trackedId.value"
        />
        <AppCapabilityGate
          v-if="detail"
          capability="project.write"
          :label="$t('serp.detail.trackingButton')"
        >
          <RhButton variant="secondary" @click="trackingDialogOpen = true">
            <Icon name="lucide:settings" class="size-4" aria-hidden="true" />
            {{ $t("serp.detail.trackingButton") }}
          </RhButton>
        </AppCapabilityGate>
        <AppTrackKeywordDialog
          v-else-if="state === 'ready' && untracked && !synthetic"
          :project-id="projectId"
          :initial-keywords="[page.keywordText.value]"
          :trigger-label="$t('detail.keyword.track')"
          trigger-variant="secondary"
          @tracked="onTracked"
        />
        <AppCapabilityGate
          v-if="state === 'ready'"
          capability="project.write"
          :label="$t('detail.notes.add')"
        >
          <AppDetailNoteAction
            :project-id="projectId"
            :keywords="[title]"
            @created="notes.refresh()"
          />
        </AppCapabilityGate>
        <AppShareButton
          v-if="isTrackedRoute && detail && page.trackedId.value"
          :project-id="projectId"
          view="serp_keyword"
          :target-id="page.trackedId.value"
        />
      </template>
    </RhDetailHeader>

    <AppKeywordDetailTrackingDialog
      v-if="detail"
      v-model:open="trackingDialogOpen"
      :project-id="projectId"
      :detail="detail"
      :groups="groupOptions.data.value?.groups ?? []"
      :pages="pageOptions.data.value?.pages ?? []"
      :snapshot="snapshot"
      :place-name="names.place(detail.locationCode) || null"
      :options-failed="
        Boolean(groupOptions.error.value || pageOptions.error.value)
      "
      @changed="onTrackingChanged"
      @retry-options="
        groupOptions.refresh();
        pageOptions.refresh();
      "
    />

    <AppDetailState v-if="state === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="state === 'error'"
      kind="error"
      @retry="retryAll"
    />
    <AppDetailState
      v-else-if="state === 'notfound'"
      kind="notfound"
      :message="
        queryDetail?.keywordQuery
          ? $t('detail.keyword.noData', {
              query: queryLabel(t, queryDetail.query ?? ''),
            })
          : $t('detail.keyword.notFound')
      "
      :link-to="listPath"
      :link-label="
        $t(
          serpView
            ? 'detail.keyword.backToKeywords'
            : 'detail.keyword.backToQueries',
        )
      "
    />
    <template v-else>
      <RhDetailKpiStrip v-model:selected="openTile" :items="kpis">
        <AppDetailChartCard
          v-model:metric="chartMetric"
          :metric-switch="panelMetrics.length > 1"
          :metrics="panelMetrics"
          :start-date="filters.startDate"
          :end-date="filters.endDate"
          :marks="notes.marks.value"
          :loading="busy"
          :error="chartError"
          @retry="retryChart"
        />
      </RhDetailKpiStrip>

      <AppSerpCompareSitesTrack
        v-if="detail"
        class="mt-[22px]"
        :history="history"
      />

      <AppDetailState
        v-for="failure in failures"
        :key="failure.key"
        kind="error"
        class="mt-[22px]"
        :message="$t(`detail.keyword.errors.${failure.key}`)"
        @retry="failure.retry()"
      />

      <AppKeywordDetailBlocks
        v-if="detail && snapshot"
        class="mt-[22px]"
        :snapshot="snapshot"
        :own-profile-urls="ownProfileUrls"
        :business-name="googleBusinessName"
        :ai-overview-days="detail.aiOverview"
      />

      <div :class="DETAIL_SPLIT_CLASS">
        <div class="min-w-0">
          <template v-if="detail">
            <p
              v-if="trackCompetitorError"
              role="alert"
              class="mb-2 text-sm text-red"
            >
              {{ trackCompetitorError }}
            </p>
            <AppSerpSnapshotList
              v-if="snapshot"
              :snapshot="snapshot"
              :keyword="detail.keyword"
              :ai-overview-days="detail.aiOverview"
              :own-profile-urls="ownProfileUrls"
              :business-name="googleBusinessName"
              :position-unknown="detail.positionUnknown"
              :checked-depth="detail.checkedDepth"
              @track-competitor="onTrackCompetitor"
            />
            <AppDetailState
              v-else-if="snapshotFailed"
              kind="error"
              :message="$t('detail.keyword.errors.snapshot')"
              @retry="ranking.snapshotRequest.refresh()"
            />
            <AppDetailState
              v-else-if="ranking.snapshotRequest.status.value === 'pending'"
              kind="loading"
            />
            <p v-else class="text-sm text-fg-2">
              {{ $t("detail.keyword.serp.notMeasured") }}
            </p>
          </template>
          <p v-else-if="untracked && !synthetic" class="text-sm text-fg-2">
            {{ $t("detail.keyword.serp.untracked") }}
          </p>

          <AppKeywordDetailHistoricalPages
            v-if="showQuery"
            :project-id="projectId"
            :filter-query-string="filterQueryString"
            :pages="queryDetail!.historicalPages"
          />
        </div>

        <div class="min-w-0 space-y-[34px]">
          <AppKeywordMeasures
            v-if="page.keywordText.value"
            :project-id="projectId"
            :keyword="page.keywordText.value"
            @changed="notes.refresh()"
          />
          <AppKeywordDetailQuestions
            v-if="detail && snapshot"
            :snapshot="snapshot"
            :own-profile-urls="ownProfileUrls"
            :project-id="projectId"
            :detail="detail"
          />
          <AppKeywordDetailRelatedSearches
            v-if="detail && snapshot"
            :project-id="projectId"
            :snapshot="snapshot"
            :detail="detail"
            :tracked="page.trackedRows.value"
            :path-for="rankingPath"
            @tracked="trackedList.refresh()"
          />
          <AppKeywordDetailRankingPages
            v-if="showRankingPages"
            :project-id="projectId"
            :project-domain="projectDomain"
            :filter-query-string="filterQueryString"
            :query-detail="showQuery ? queryDetail : null"
            :gsc-query-id="page.gscQueryId.value"
            :can-edit-target-page="canEditTargetPage"
            :snapshot="snapshot"
            :tracked-target-url="detail?.targetPageUrl ?? null"
            :page-options="pageOptions.data.value?.pages ?? []"
            :query-list-data-key="queryListDataKey"
            @changed="onTargetChanged"
          />
          <AppKeywordCompetitorRail
            v-if="detail && snapshot"
            :competitors="snapshot.competitors"
            :own-rank="snapshot.ownRank"
            :links="competitorLinks"
            :list-path="
              localePath(
                `/project/${projectId}/serp-tracking/competitors?${filterQueryString}`,
              )
            "
          />
          <AppKeywordDetailFeatures
            v-if="detail && snapshot"
            :detail="detail"
            :snapshot="snapshot"
          />
          <AppSerpCompareSitesTile
            v-if="detail"
            :summary="detail.compareSites"
          />
          <RhRowList v-if="gscRow" :title="$t('detail.keyword.rail.related')">
            <RhFacts v-if="relatedFacts.length > 0" :items="relatedFacts" />
            <p v-else class="py-3.5 text-sm text-fg-2">
              {{ $t("detail.keyword.rail.noRelated") }}
            </p>
          </RhRowList>
          <RhRowList
            v-if="periodFacts.length > 0"
            :title="$t('detail.keyword.rail.period')"
          >
            <RhFacts :items="periodFacts" />
          </RhRowList>
          <RhRowList
            v-if="dataFacts.length > 0"
            :title="$t('detail.keyword.rail.data')"
          >
            <RhFacts :items="dataFacts" />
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
