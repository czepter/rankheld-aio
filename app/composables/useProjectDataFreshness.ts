import { toValue, type MaybeRefOrGetter } from "vue";

import type { ProjectDataFreshness } from "~~/shared/types/data-freshness";

const NO_DATA: ProjectDataFreshness = { gscDataThrough: null };

/**
 * The newest Search Console data day of a project. The header pill and the
 * overview windows share this one request.
 */
export function useProjectDataFreshness(
  projectId: MaybeRefOrGetter<string | undefined>,
) {
  const headers = import.meta.server
    ? useRequestHeaders(["cookie"])
    : undefined;
  const id = computed(() => toValue(projectId) ?? "");

  return useAsyncData(
    computed(() => `project-data-freshness:${id.value || "none"}`),
    () =>
      id.value
        ? $fetch<ProjectDataFreshness>(
            `/api/projects/${encodeURIComponent(id.value)}/data-freshness`,
            { headers },
          )
        : Promise.resolve(NO_DATA),
    { default: (): ProjectDataFreshness => ({ ...NO_DATA }) },
  );
}
