import type { MaybeRefOrGetter } from "vue";
import { notesForKeyword } from "~/utils/keyword-detail-match";
import { noteMarks, type OverviewNote } from "~/utils/overview-notes";

export type DetailNotesSource = {
  startDate: string;
  endDate: string;
  /**
   * Only notes linked to this search query. The API compares the exact
   * spelling, so this is filtered here and never sent.
   */
  keyword?: string;
  /** Only notes linked to this page URL. */
  page?: string;
};

/**
 * The notes of a detail page and their numbered chart marks. Null as source
 * means there is nothing to ask for yet.
 */
export function useDetailNotes(
  projectId: string,
  source: MaybeRefOrGetter<DetailNotesSource | null>,
) {
  const headers = import.meta.server
    ? useRequestHeaders(["cookie"])
    : undefined;

  const query = computed(() => {
    const value = toValue(source);
    if (!value) return "";
    const params = new URLSearchParams({
      startDate: value.startDate,
      endDate: value.endDate,
    });
    if (value.page) params.set("page", value.page);
    return params.toString();
  });

  const request = useAsyncData(
    computed(() => `detail-notes:${projectId}:${query.value}`),
    () =>
      query.value
        ? $fetch<{ annotations: OverviewNote[] }>(
            `/api/projects/${encodeURIComponent(projectId)}/annotations?${query.value}`,
            { headers },
          )
        : Promise.resolve({ annotations: [] as OverviewNote[] }),
  );

  const notes = computed(() => {
    const loaded = request.data.value?.annotations ?? [];
    const keyword = toValue(source)?.keyword;
    return keyword === undefined ? loaded : notesForKeyword(loaded, keyword);
  });
  const marks = computed(() => {
    const value = toValue(source);
    return value ? noteMarks(notes.value, [value]) : [];
  });
  const failed = computed(() => Boolean(request.error.value));

  return { request, notes, marks, failed, refresh: () => request.refresh() };
}
