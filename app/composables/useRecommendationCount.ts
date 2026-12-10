import { toValue, type MaybeRefOrGetter } from "vue";
import type { RecommendationsCountResponse } from "~~/shared/types/recommendations";

/**
 * Fix rows plus open cards, for the sidebar. Loaded in the browser and
 * without blocking, like the OnPage event count: until it arrives (or if it
 * fails) the entry shows no number.
 */
export function useRecommendationCount(
  projectId: MaybeRefOrGetter<string | undefined>,
) {
  const { data } = useAsyncData(
    () => `recommendation-count:${toValue(projectId) ?? "none"}`,
    async () => {
      const id = toValue(projectId);
      if (!id) return null;
      return $fetch<RecommendationsCountResponse>(
        `/api/projects/${encodeURIComponent(id)}/recommendations/count`,
      );
    },
    {
      server: false,
      lazy: true,
      default: () => null,
      watch: [() => toValue(projectId)],
    },
  );

  return computed(() => data.value?.count ?? null);
}
