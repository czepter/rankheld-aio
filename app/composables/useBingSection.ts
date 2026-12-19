import { toValue, type MaybeRefOrGetter } from "vue";

/**
 * One Bing read of a Search Performance page. It asks only while `enabled` is
 * true, so a page on the Google source (or a project without a Bing site)
 * sends no Bing request at all.
 *
 * The result is the one of `useAsyncData` and is read in the browser: the Bing
 * status that decides `enabled` is not known on the server. A failed request
 * leaves `error` set and never throws, so a page can fall back to its Google
 * view.
 */
export function useBingSection<T>(
  projectId: string,
  resource: string,
  query: MaybeRefOrGetter<string> = "",
  enabled: MaybeRefOrGetter<boolean> = true,
) {
  const key = computed(
    () =>
      `section:${projectId}:bing/${resource}?${toValue(enabled) ? toValue(query) : "off"}`,
  );

  return useAsyncData(
    key,
    async () => {
      if (!toValue(enabled)) return null;
      const search = toValue(query);
      return await $fetch<T>(
        `/api/projects/${encodeURIComponent(projectId)}/bing/${resource}${search ? `?${search}` : ""}`,
      );
    },
    { server: false, lazy: true, default: () => null as T | null },
  );
}
