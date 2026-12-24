import type {
  KeywordRankingDetail,
  RankHistoryResponse,
  RankingsListResponse,
  SerpSnapshot,
  SerpTrendResponse,
} from "~~/shared/types/serp-rankings";
import type { Ref } from "vue";
import type { ProjectPerformanceFilters } from "~/utils/project-performance-filters";

function fetchOptionsForSsr() {
  return import.meta.server
    ? { headers: useRequestHeaders(["cookie"]) }
    : undefined;
}

export function useKeywordRankings(projectId: string) {
  const key = `project-rankings:${projectId}`;
  const { data, refresh, error, status } = useAsyncData(
    key,
    () =>
      $fetch<RankingsListResponse>(
        `/api/projects/${encodeURIComponent(projectId)}/rankings`,
        fetchOptionsForSsr(),
      ),
    {
      default: () => ({
        summary: {
          trackedCount: 0,
          rankingCount: 0,
          avgPosition: null,
          top3: 0,
          top10: 0,
          improved: 0,
          declined: 0,
          movedOn: null,
          pagesTop3: 0,
          pagesTop10: 0,
          visibilityScore: 0,
          visibilityWeighted: false,
          visibilityKeywordsWithVolume: 0,
        },
        keywords: [],
      }),
    },
  );

  /* The default is a project without tracked keywords, so only `status` says
     whether the numbers are an answer at all. */
  return { data, refresh, error, status };
}

/** The subset of GSC's performance filters SERP's date-range/compare needs — no searchType/device/country. */
export type SerpDateFilters = Pick<
  ProjectPerformanceFilters,
  "startDate" | "endDate" | "compare"
>;

const EMPTY_SERP_TREND: SerpTrendResponse = {
  trend: [],
  summary: {
    trackedCount: 0,
    rankedCount: 0,
    avgPosition: null,
    visibilityScore: 0,
    visibilityWeighted: false,
    visibilityKeywordsWithVolume: 0,
    volatility: null,
  },
  comparisonSummary: {
    trackedCount: 0,
    rankedCount: 0,
    avgPosition: null,
    visibilityScore: 0,
    visibilityWeighted: false,
    visibilityKeywordsWithVolume: 0,
    volatility: null,
  },
  deltas: {
    avgPositionDelta: null,
    visibilityScoreDelta: null,
    rankingCountDelta: null,
    latestVisibilityDelta: null,
    latestAvgPositionDelta: null,
    top1Delta: null,
    top3Delta: null,
    top10Delta: null,
    pagesTop10Delta: null,
  },
  latestDay: {
    measuredOn: null,
    rankBuckets: {
      top1: 0,
      top2to3: 0,
      top4to10: 0,
      top11to20: 0,
      top21to50: 0,
      top51to100: 0,
      unranked: 0,
    },
    featureCounts: {},
  },
  /* Only read once the answer is there. */
  measurementDepth: 0,
};

/**
 * Same date-range/compare contract as GSC's performance filters
 * (AppPrototypeDateRangeFilter + app/utils/project-performance-filters.ts) —
 * SERP reuses that exact mechanism rather than a second, SERP-only time
 * picker. What differs is only the reducer applied inside the window
 * (volume-weighted CTR mean / avg rank vs GSC's summed clicks), not how the
 * window itself is chosen.
 */
export function useSerpTrend(
  projectId: string,
  filters: MaybeRefOrGetter<SerpDateFilters>,
) {
  const key = computed(() => {
    const f = toValue(filters);
    return `project-serp-trend:${projectId}:${f.startDate}:${f.endDate}:${f.compare}`;
  });
  const { data, refresh, error, status } = useAsyncData(
    key,
    () => {
      const f = toValue(filters);
      return $fetch<SerpTrendResponse>(
        `/api/projects/${encodeURIComponent(projectId)}/serp-trend`,
        { ...fetchOptionsForSsr(), query: f },
      );
    },
    { default: () => EMPTY_SERP_TREND, watch: [() => toValue(filters)] },
  );

  /* The default is an empty trend, so a caller that shows an empty state has
     to look at `status` and `error` before it may claim there is nothing. */
  return { data, refresh, error, status };
}

const isGone = (error: unknown) =>
  (error as { statusCode?: number } | null | undefined)?.statusCode === 404;

/**
 * The detail to show for an id. Nuxt empties `data` when a request fails, and
 * a new date range is a new key, so the last answer for the same id stands in
 * while a later request for it runs or has failed. It never stands in for
 * another id, and a 404 says the tracking is gone, which drops it.
 */
export function useLastDetail<T extends { id: string }>(
  id: () => string,
  request: {
    data: Ref<T | null | undefined>;
    error: Ref<unknown>;
    status: Ref<string>;
  },
) {
  const answers = new Map<string, T>();

  /* Both in sync: Nuxt sets the error and empties the data one after the
     other, and every answer has to be seen. */
  watch(
    request.data,
    (value) => {
      if (value) answers.set(value.id, value);
    },
    { immediate: true, flush: "sync" },
  );
  watch(
    request.error,
    (error) => {
      if (isGone(error)) answers.delete(id());
    },
    { immediate: true, flush: "sync" },
  );

  return computed<T | null>(() => {
    const wanted = id();
    const current = request.data.value;
    const error = request.error.value;
    const unsettled = request.status.value === "pending";
    if (isGone(error)) return null;
    /* While loading, Nuxt may still hold the answer for the previous id. */
    if (!error && current?.id === wanted) return current;
    return error || unsettled ? (answers.get(wanted) ?? null) : null;
  });
}

/** An empty id means there is no tracked keyword: nothing is requested. */
export function useKeywordRankingDetail(
  projectId: string,
  keywordId: MaybeRefOrGetter<string>,
  filters: MaybeRefOrGetter<SerpDateFilters>,
) {
  const encodedProjectId = encodeURIComponent(projectId);

  const detailKey = computed(() => {
    const f = toValue(filters);
    return `keyword-detail:${projectId}:${toValue(keywordId)}:${f.startDate}:${f.endDate}:${f.compare}`;
  });
  const detailRequest = useAsyncData(
    detailKey,
    () =>
      toValue(keywordId)
        ? $fetch<KeywordRankingDetail | null>(
            `/api/projects/${encodedProjectId}/tracked-keywords/${encodeURIComponent(
              toValue(keywordId),
            )}`,
            { ...fetchOptionsForSsr(), query: toValue(filters) },
          )
        : Promise.resolve(null),
    {
      default: () => null,
      watch: [() => toValue(keywordId), () => toValue(filters)],
    },
  );

  // The date range MUST be in the key: switching periods must not serve a
  // cached response fetched for a different range (the useProjectData
  // "query-filter trap", useProjectData.ts:363-368).
  const historyKey = computed(() => {
    const f = toValue(filters);
    return `history:${projectId}:${toValue(keywordId)}:${f.startDate}:${f.endDate}`;
  });
  const historyRequest = useAsyncData(
    historyKey,
    () => {
      const f = toValue(filters);
      return toValue(keywordId)
        ? $fetch<RankHistoryResponse>(
            `/api/projects/${encodedProjectId}/tracked-keywords/${encodeURIComponent(
              toValue(keywordId),
            )}/history`,
            {
              ...fetchOptionsForSsr(),
              query: { startDate: f.startDate, endDate: f.endDate },
            },
          )
        : Promise.resolve({
            history: [],
            spendLimitedDays: [],
          } as RankHistoryResponse);
    },
    {
      default: (): RankHistoryResponse => ({
        history: [],
        spendLimitedDays: [],
      }),
      watch: [() => toValue(keywordId), () => toValue(filters)],
    },
  );

  const snapshotKey = computed(
    () => `snapshot:${projectId}:${toValue(keywordId)}`,
  );
  const snapshotRequest = useAsyncData(
    snapshotKey,
    () =>
      toValue(keywordId)
        ? $fetch<SerpSnapshot | null>(
            `/api/projects/${encodedProjectId}/tracked-keywords/${encodeURIComponent(
              toValue(keywordId),
            )}/snapshot`,
            fetchOptionsForSsr(),
          )
        : Promise.resolve(null),
    { default: () => null, watch: [() => toValue(keywordId)] },
  );

  const refresh = async () => {
    await Promise.all([
      detailRequest.refresh(),
      historyRequest.refresh(),
      snapshotRequest.refresh(),
    ]);
  };

  /* The defaults are empty, so a caller has to look at the errors before it
     may say there is nothing. */
  return {
    /** Keeps the last answer through a failed reload; see `detailRequest`. */
    detail: useLastDetail(() => toValue(keywordId), detailRequest),
    history: historyRequest.data,
    snapshot: snapshotRequest.data,
    detailRequest,
    historyRequest,
    snapshotRequest,
    ready: Promise.all([detailRequest, historyRequest, snapshotRequest]),
    refresh,
  };
}
