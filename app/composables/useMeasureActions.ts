import type {
  EditableMeasureStatus,
  MeasureCreateResponse,
  MeasureDto,
  MeasurePriority,
  MeasureResponse,
} from "~~/shared/types/measures";
import {
  keywordMeasuresKey,
  measureCountKey,
  measureListKey,
} from "~/composables/useMeasureCount";
import { toIsoDay } from "~/utils/iso-day";

export type MeasurePatch = {
  title?: string;
  description?: string;
  status?: EditableMeasureStatus;
  priority?: MeasurePriority | null;
  doneOn?: string;
  keywords?: string[];
  pages?: string[];
};

export type MeasureCreateBody = {
  title: string;
  description?: string;
  status?: Exclude<EditableMeasureStatus, "dismissed">;
  priority?: MeasurePriority | null;
  doneOn?: string;
  keywords?: string[];
  pages?: string[];
  comparison?: { id: string; gapKey: string };
};

/** The writes behind every place that shows measures. */
export function useMeasureActions(projectId: string) {
  const { t } = useI18n();
  const { $toast } = useNuxtApp();
  const api = `/api/projects/${encodeURIComponent(projectId)}/measures`;

  /* The sidebar counts the active ones. */
  const refreshCount = () => void refreshNuxtData(measureCountKey(projectId));

  /* The undo in the toast outlives the page that offered it: when that page is
     gone, the lists that are shown now have to load again. */
  let disposed = false;
  onScopeDispose(() => {
    disposed = true;
  });
  const refreshLists = () =>
    void refreshNuxtData([
      measureListKey(projectId),
      keywordMeasuresKey(projectId),
    ]);

  async function create(body: MeasureCreateBody) {
    const result = await $fetch<MeasureCreateResponse>(api, {
      method: "POST",
      body,
    });
    refreshCount();
    return result;
  }

  async function patch(id: string, body: MeasurePatch) {
    const { measure } = await $fetch<MeasureResponse>(
      `${api}/${encodeURIComponent(id)}`,
      { method: "PATCH", body },
    );
    refreshCount();
    return measure;
  }

  /**
   * Ticks a measure off today and offers the way back. `onChange` gets the
   * stored measure after each of the two. Returns whether it was stored.
   */
  async function complete(
    measure: Pick<MeasureDto, "id" | "title" | "status">,
    onChange: (measure: MeasureDto) => void,
  ) {
    const previous: EditableMeasureStatus =
      measure.status === "in_progress" ? "in_progress" : "planned";
    try {
      onChange(
        await patch(measure.id, {
          status: "done",
          doneOn: toIsoDay(new Date()),
        }),
      );
    } catch (error) {
      console.error("Failed to complete measure", error);
      $toast.error(t("measures.common.saveFailed"));
      return false;
    }
    $toast.success(t("measures.common.completed", { title: measure.title }), {
      action: {
        label: t("measures.common.undo"),
        onClick: async () => {
          try {
            onChange(await patch(measure.id, { status: previous }));
            if (disposed) refreshLists();
          } catch (error) {
            console.error("Failed to reopen measure", error);
            $toast.error(t("measures.common.saveFailed"));
          }
        },
      },
    });
    return true;
  }

  return { create, patch, complete };
}
