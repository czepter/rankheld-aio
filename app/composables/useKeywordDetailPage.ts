import type { QueryRow } from "~/composables/useProjectData";
import type { QueryDetailData } from "~/utils/keyword-detail-model";
import {
  findGscQuery,
  findTrackedVariants,
} from "~/utils/keyword-detail-match";
import {
  normalizeProjectPerformanceFilters,
  projectPerformanceFiltersToQuery,
  type ProjectPerformanceFilterQuery,
  type ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";

/** Which route opened the keyword: its tracking or its Search Console query. */
export type KeywordDetailSource = "tracked" | "gsc";

/**
 * Data of the one keyword view behind both routes. The requests depend on each
 * other, and a composable must not be called after an await, so the component
 * awaits the stages in turn: `listsReady`, `useGscDetail()`, `useRanking()`.
 */
export function useKeywordDetailPage(
  projectId: string,
  source: KeywordDetailSource,
  routeId: string,
) {
  const route = useRoute();
  const headers = import.meta.server
    ? useRequestHeaders(["cookie"])
    : undefined;
  const base = `/api/projects/${encodeURIComponent(projectId)}`;

  const filters = computed(() =>
    normalizeProjectPerformanceFilters(
      route.query as ProjectPerformanceFilterQuery,
    ),
  );
  const filterQueryString = computed(() =>
    new URLSearchParams(
      projectPerformanceFiltersToQuery(filters.value),
    ).toString(),
  );

  const updateFilters = async (next: Partial<ProjectPerformanceFilters>) => {
    await navigateTo({
      path: route.path,
      query: {
        ...route.query,
        period: undefined,
        ...projectPerformanceFiltersToQuery({ ...filters.value, ...next }),
      },
    });
  };

  const trackedList = useAsyncData(`detail-tracked:${projectId}`, () =>
    $fetch<{ keywords: TrackedKeywordDto[] }>(`${base}/tracked-keywords`, {
      headers,
    }),
  );
  /* Its own key and no default: a failed list must be told apart from a
     project without queries. */
  const queryList = useAsyncData(
    computed(
      () => `detail-gsc-queries:${projectId}:${filterQueryString.value}`,
    ),
    () =>
      $fetch<{ queries: QueryRow[] }>(
        `${base}/queries?${filterQueryString.value}`,
        { headers },
      ),
  );

  /* A failed refresh empties a list. The rows and the text last seen on this
     route stay, so it cannot drop the tracking the page shows. */
  const trackedRows = computed<TrackedKeywordDto[]>(
    (previous) => trackedList.data.value?.keywords ?? previous ?? [],
  );
  const queries = computed(() => queryList.data.value?.queries ?? []);

  /* Filled by the stages below. */
  const gscDetailData = shallowRef<{ value: QueryDetailData | null }>();
  const rankingKeyword = shallowRef<{ value: string | undefined }>();

  const currentText = () => {
    if (source === "gsc") {
      return (
        queries.value.find((row) => row.id === routeId)?.query ??
        gscDetailData.value?.value?.query ??
        ""
      );
    }
    return (
      rankingKeyword.value?.value ??
      trackedRows.value.find((row) => row.id === routeId)?.keyword ??
      ""
    );
  };

  /** The keyword's text, from whichever source knows it already. */
  const keywordText = computed<string>(
    (previous) => currentText() || previous || "",
  );

  const gscRow = computed(() =>
    source === "gsc"
      ? (queries.value.find((row) => row.id === routeId) ?? null)
      : findGscQuery(queries.value, keywordText.value),
  );
  const gscQueryId = computed(() =>
    source === "gsc" ? routeId : (gscRow.value?.id ?? ""),
  );

  const variants = computed(() =>
    findTrackedVariants(trackedRows.value, keywordText.value),
  );
  const trackedId = computed(() =>
    source === "tracked" ? routeId : (variants.value[0]?.id ?? ""),
  );

  function useGscDetail() {
    const request = useAsyncData(
      computed(
        () =>
          `detail-gsc-query:${projectId}:${gscQueryId.value}:${filterQueryString.value}`,
      ),
      () =>
        gscQueryId.value
          ? $fetch<QueryDetailData | null>(
              `${base}/queries/${encodeURIComponent(gscQueryId.value)}?${filterQueryString.value}`,
              { headers },
            )
          : Promise.resolve(null),
    );
    gscDetailData.value = request.data as { value: QueryDetailData | null };
    return request;
  }

  function useRanking() {
    const ranking = useKeywordRankingDetail(projectId, trackedId, () => ({
      startDate: filters.value.startDate,
      endDate: filters.value.endDate,
      compare: filters.value.compare,
    }));
    rankingKeyword.value = computed(() => ranking.detail.value?.keyword);
    return ranking;
  }

  return {
    filters,
    filterQueryString,
    updateFilters,
    trackedList,
    queryList,
    listsReady: Promise.all([trackedList, queryList]),
    trackedRows,
    queries,
    keywordText,
    gscRow,
    gscQueryId,
    variants,
    trackedId,
    useGscDetail,
    useRanking,
  };
}
