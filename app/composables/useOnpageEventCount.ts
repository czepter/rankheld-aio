import { toValue, type MaybeRefOrGetter } from "vue";
import type { OnpageEventsResponse } from "~~/shared/types/onpage-events";

/**
 * How many OnPage events the last 7 days hold, for the sidebar. `limit=0`
 * asks for the counts alone. It loads in the browser and without blocking: a
 * number next to a menu entry is not worth holding a page back, and until it
 * arrives (or if it fails) the entry shows no number.
 */
export function useOnpageEventCount(
  projectId: MaybeRefOrGetter<string | undefined>,
) {
  const { data } = useAsyncData(
    () => `onpage-event-count:${toValue(projectId) ?? "none"}`,
    async () => {
      const id = toValue(projectId);
      if (!id) return null;
      return $fetch<OnpageEventsResponse>(
        `/api/projects/${encodeURIComponent(id)}/onpage-events?days=7&limit=0`,
      );
    },
    {
      server: false,
      lazy: true,
      default: () => null,
      watch: [() => toValue(projectId)],
    },
  );

  return computed(() => data.value?.counts.total ?? null);
}
