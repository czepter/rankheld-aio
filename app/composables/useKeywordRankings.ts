import type {
  KeywordRankingDetail,
  RankHistoryResponse,
  RankingsListResponse,
  SerpSnapshot,
  SerpTrendResponse,
} from "~~/shared/types/serp-rankings";

function fetchOptionsForSsr() {
  return import.meta.server
    ? { headers: useRequestHeaders(["cookie"]) }
    : undefined;
}

export function useKeywordRankings(projectId: string) {
  const key = `project-rankings:${projectId}`;
  const { data, refresh } = useAsyncData(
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

  return { data, refresh };
}

export function useSerpTrend(
  projectId: string,
  days: MaybeRefOrGetter<number> = 90,
) {
  const key = computed(() => `project-serp-trend:${projectId}:${toValue(days)}`);
  const { data, refresh } = useAsyncData(
    key,
    () =>
      $fetch<SerpTrendResponse>(
        `/api/projects/${encodeURIComponent(projectId)}/serp-trend`,
        { ...fetchOptionsForSsr(), query: { days: toValue(days) } },
      ),
    { default: () => ({ trend: [] }), watch: [() => toValue(days)] },
  );

  return { data, refresh };
}

export type KeywordDetailRange = "7d" | "90d" | "1y";

export function useKeywordRankingDetail(
  projectId: string,
  keywordId: MaybeRefOrGetter<string>,
  range: MaybeRefOrGetter<KeywordDetailRange>,
) {
  const encodedProjectId = encodeURIComponent(projectId);

  const detailKey = computed(
    () => `keyword-detail:${projectId}:${toValue(keywordId)}`,
  );
  const { data: detail, refresh: refreshDetail } = useAsyncData(
    detailKey,
    () =>
      $fetch<KeywordRankingDetail>(
        `/api/projects/${encodedProjectId}/tracked-keywords/${encodeURIComponent(
          toValue(keywordId),
        )}`,
        fetchOptionsForSsr(),
      ),
    { default: () => null, watch: [() => toValue(keywordId)] },
  );

  // Range MUST be in the key: switching 7d/90d/1y must not serve a cached
  // response fetched for a different range (the useProjectData "query-filter
  // trap", useProjectData.ts:363-368).
  const historyKey = computed(
    () =>
      `history:${projectId}:${toValue(keywordId)}:${toValue(range)}`,
  );
  const { data: history, refresh: refreshHistory } = useAsyncData(
    historyKey,
    () =>
      $fetch<RankHistoryResponse>(
        `/api/projects/${encodedProjectId}/tracked-keywords/${encodeURIComponent(
          toValue(keywordId),
        )}/history`,
        { ...fetchOptionsForSsr(), query: { range: toValue(range) } },
      ),
    {
      default: () => ({ history: [] }),
      watch: [() => toValue(keywordId), () => toValue(range)],
    },
  );

  const snapshotKey = computed(
    () => `snapshot:${projectId}:${toValue(keywordId)}`,
  );
  const { data: snapshot, refresh: refreshSnapshot } = useAsyncData(
    snapshotKey,
    () =>
      $fetch<SerpSnapshot>(
        `/api/projects/${encodedProjectId}/tracked-keywords/${encodeURIComponent(
          toValue(keywordId),
        )}/snapshot`,
        fetchOptionsForSsr(),
      ),
    { default: () => null, watch: [() => toValue(keywordId)] },
  );

  const refresh = async () => {
    await Promise.all([refreshDetail(), refreshHistory(), refreshSnapshot()]);
  };

  return { detail, history, snapshot, refresh };
}
