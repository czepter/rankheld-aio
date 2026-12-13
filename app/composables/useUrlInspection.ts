/*
 * What the list and the detail share for "check with Google": whether Search
 * Console is connected, how much quota is left, and the check itself.
 */
import type { SyncOverview } from "~/composables/useProjectSyncOverview";
import type {
  InspectionQuotaInfo,
  InspectionTargetResult,
} from "~~/shared/types/inspection";

export type SearchConsoleConnection =
  | { state: "unknown" }
  | { state: "missing" }
  | { state: "connected" | "reauth"; propertyUrl: string };

export function useUrlInspection(projectId: string) {
  const base = `/api/projects/${encodeURIComponent(projectId)}`;

  const syncs = useSectionResource<Pick<SyncOverview, "property">>(
    projectId,
    "syncs",
  );
  const quotaRequest = useSectionResource<InspectionQuotaInfo>(
    projectId,
    "url-inspections/quota",
  );

  const connection = computed<SearchConsoleConnection>(() => {
    const overview = syncs.data.value;
    if (!overview) return { state: "unknown" };
    const property = overview.property;
    if (!property) return { state: "missing" };
    return {
      state: property.reauthRequiredAt ? "reauth" : "connected",
      propertyUrl: property.propertyUrl,
    };
  });

  /** One result per page. A request that fails as a whole fails every page. */
  async function inspect(
    pages: ReadonlyArray<{ id: string; url: string }>,
  ): Promise<InspectionTargetResult[]> {
    try {
      const { results } = await $fetch<{ results: InspectionTargetResult[] }>(
        `${base}/url-inspections`,
        { method: "POST", body: { pageIds: pages.map((page) => page.id) } },
      );
      return results;
    } catch {
      return pages.map((page) => ({
        pageId: page.id,
        url: page.url,
        status: "failed",
        messageKey: "urlInspection.failed",
      }));
    } finally {
      void quotaRequest.refresh();
    }
  }

  return {
    connection,
    quota: computed(() => quotaRequest.data.value ?? null),
    inspect,
  };
}
