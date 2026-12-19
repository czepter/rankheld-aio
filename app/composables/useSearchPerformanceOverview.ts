import { toValue, type MaybeRefOrGetter } from "vue";
import type { SearchPerformanceOverviewData } from "~~/shared/types/search-performance";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

/**
 * The Search Performance overview of a source that includes Bing. It asks
 * only while `source` is `bing` or `all`, so a project on Google sends no
 * request of this kind. Read in the browser, because the Bing connection that
 * decides is not known on the server; a failure sets `error` and never
 * throws, so a page can fall back to its Google figures.
 */
export function useSearchPerformanceOverview(
  projectId: string,
  source: MaybeRefOrGetter<SearchPerformanceSource | null>,
  query: MaybeRefOrGetter<string> = "",
) {
  const key = computed(
    () =>
      `section:${projectId}:search-performance/overview?${toValue(source) ?? "off"}&${toValue(query)}`,
  );

  return useAsyncData(
    key,
    async () => {
      const chosen = toValue(source);
      if (!chosen) return null;
      const search = new URLSearchParams(toValue(query));
      search.set("source", chosen);
      return await $fetch<SearchPerformanceOverviewData>(
        `/api/projects/${encodeURIComponent(projectId)}/search-performance/overview?${search}`,
      );
    },
    { server: false, lazy: true, default: () => null },
  );
}
