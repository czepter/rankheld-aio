/**
 * "Letzte Suchen" of one kind, plus whether the data provider is set up (the
 * same answer carries it, so a page needs no extra request).
 */
import { computed } from "vue";

import type {
  ResearchSearchKind,
  ResearchSearchSummary,
} from "~~/shared/types/research-history";

type Answer = {
  searches: ResearchSearchSummary[];
  providerConfigured?: boolean;
};

export function useResearchHistory(
  projectId: string,
  kind: ResearchSearchKind,
) {
  const headers = import.meta.server
    ? useRequestHeaders(["cookie"])
    : undefined;
  const base = `/api/projects/${encodeURIComponent(projectId)}/research/searches`;
  const { data, refresh } = useAsyncData(
    `research-searches:${projectId}:${kind}`,
    () => $fetch<Answer>(base, { query: { kind }, headers }),
  );

  const searches = computed(() => data.value?.searches ?? []);
  /* Unknown (still loading, or the list failed) counts as set up. */
  const providerConfigured = computed(
    () => data.value?.providerConfigured !== false,
  );

  async function remove(cuid: string) {
    await $fetch(`${base}/${encodeURIComponent(cuid)}`, { method: "DELETE" });
    await refresh();
  }

  return { searches, providerConfigured, remove, refresh };
}
