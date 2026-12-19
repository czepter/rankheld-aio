import type { MaybeRefOrGetter } from "vue";
import {
  defaultSearchPerformanceSource,
  resolveSearchPerformanceSource,
  sourceIncludesBing,
  sourceIncludesGoogle,
  type SearchPerformanceSource,
} from "~~/shared/utils/search-performance-sources";
import { useBingStatus } from "~/composables/useBingStatus";
import { bingSourceInput, needsBingReconnect } from "~/utils/bing-state";

/**
 * The source (`google`, `bing`, `all`) of a Search Performance page. It lives
 * in the URL as `?source=` and is dropped from it while it equals the default,
 * so a project without Bing keeps today's URLs. Without a Bing site the source
 * is `google` whatever the URL says and the switch stays hidden.
 */
export function useSearchPerformanceSource(
  projectId: MaybeRefOrGetter<string | undefined>,
) {
  const route = useRoute();
  const router = useRouter();
  const { data: status, connected } = useBingStatus(projectId);

  const input = computed(() => bingSourceInput(status.value));

  const source = computed<SearchPerformanceSource>({
    get: () => resolveSearchPerformanceSource(route.query.source, input.value),
    set: (next) => {
      const isDefault = next === defaultSearchPerformanceSource(input.value);
      const { source: _previous, ...rest } = route.query;
      void router.replace({
        query: isDefault ? rest : { ...rest, source: next },
      });
    },
  });

  return {
    source,
    /** The switch shows. */
    available: connected,
    includeGoogle: computed(() => sourceIncludesGoogle(source.value)),
    includeBing: computed(
      () => connected.value && sourceIncludesBing(source.value),
    ),
    /** Access expired: show the stored data under the reconnect banner. */
    needsReconnect: computed(() => needsBingReconnect(status.value)),
    status,
  };
}
