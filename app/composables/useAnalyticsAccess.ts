import type { MaybeRefOrGetter } from "vue";
import { computed, toValue } from "vue";

import { useProjectList } from "~/composables/useProjectData";

/**
 * Whether the analytics areas of a property are drawn and whether they offer
 * to connect (RANKH-111), for the interface only; the server decides. It comes
 * with the project list, so it is there on the server render. Without it
 * nothing is shown and nothing can be connected.
 */
export function useAnalyticsAccess(
  projectId?: MaybeRefOrGetter<string | undefined>,
) {
  const route = useRoute();
  const list = useProjectList();

  const access = computed(() => {
    const id =
      toValue(projectId) ?? (route.params.project as string | undefined);
    return list.data.value?.projects.find((item) => item.id === id)?.analytics;
  });

  return {
    /** Await before deciding about a request that must not be sent. */
    ready: list,
    visible: computed(() => access.value?.visible ?? false),
    canConnect: computed(() => access.value?.canConnect ?? false),
    connected: computed(() => access.value?.connected ?? false),
  };
}
