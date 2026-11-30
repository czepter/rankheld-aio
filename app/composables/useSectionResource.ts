import { toValue, type MaybeRefOrGetter } from "vue";

/**
 * One request of a section overview. The default is null, so a request that is
 * running or has failed can never pass for an empty answer: pages ask
 * `sectionState(status, data)` before they show anything.
 *
 * The query is part of the key. A filter change fetches under a new key and
 * cannot serve an answer fetched for another period. The result is the one of
 * `useAsyncData`, so a page may await several of them together.
 */
export function useSectionResource<T>(
  projectId: string,
  resource: string,
  query: MaybeRefOrGetter<string> = "",
) {
  const headers = import.meta.server
    ? useRequestHeaders(["cookie"])
    : undefined;
  const key = computed(
    () => `section:${projectId}:${resource}?${toValue(query)}`,
  );

  return useAsyncData(
    key,
    () => {
      const search = toValue(query);
      return $fetch<T>(
        `/api/projects/${encodeURIComponent(projectId)}/${resource}${search ? `?${search}` : ""}`,
        { headers },
      ) as Promise<T>;
    },
    { default: () => null as T | null },
  );
}
