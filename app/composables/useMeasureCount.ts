import { toValue, type MaybeRefOrGetter } from "vue";
import type { MeasureCountResponse } from "~~/shared/types/measures";

export const measureCountKey = (projectId: string | undefined) =>
  `measure-count:${projectId ?? "none"}`;

/** The measures of the list page and of the keyword page's rail. */
export const measureListKey = (projectId: string) => `measures:${projectId}`;
export const keywordMeasuresKey = (projectId: string) =>
  `keyword-measures:${projectId}`;

/**
 * The active measures, for the sidebar. Loaded in the browser and without
 * blocking, like the recommendation count.
 */
export function useMeasureCount(
  projectId: MaybeRefOrGetter<string | undefined>,
) {
  const { data } = useAsyncData(
    () => measureCountKey(toValue(projectId)),
    async () => {
      const id = toValue(projectId);
      if (!id) return null;
      return $fetch<MeasureCountResponse>(
        `/api/projects/${encodeURIComponent(id)}/measures/count`,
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
