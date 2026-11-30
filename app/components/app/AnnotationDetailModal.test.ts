import { describe, expect, it, vi } from "vitest";
import * as format from "../../utils/detail-format";
import { loadSfc, vue } from "../../test/load-sfc";

const { nextTick, reactive } = vue;

type AnnotationDetailModalSetup = {
  cancelEditing: () => void;
  draftDate: { value: string };
  draftKeywords: { value: string[] };
  draftNote: { value: string };
  draftPages: { value: string[] };
  isEditing: { value: boolean };
  saveDraft: () => void;
  selectedAnnotationId: { value: string | null };
  selectedAnnotation: { value: { id: string; note: string } | undefined };
  startEditing: () => void;
};

type EmittedEvent = {
  event: string;
  payload: unknown;
};

async function loadAnnotationDetailModal() {
  return (await loadSfc("app/components/app/AnnotationDetailModal.vue", {
    modules: { "~/utils/detail-format": format },
    globals: { computed: vue.computed, ref: vue.ref, watch: vue.watch },
  })) as unknown as {
    setup: (props: object, context: object) => unknown;
  };
}

async function setupModal(
  props: {
    annotations: Array<{
      date: string;
      id: string;
      keywords: string[];
      note: string;
      pages: string[];
    }>;
    open: boolean;
    selectedAnnotationId?: string | null;
  },
  emitted: EmittedEvent[] = [],
) {
  const component = await loadAnnotationDetailModal();
  const reactiveProps = reactive({
    errorText: "",
    pending: false,
    selectedAnnotationId: null,
    ...props,
  });

  const setup = component.setup(reactiveProps, {
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
      if (event === "update:selectedAnnotationId") {
        reactiveProps.selectedAnnotationId = payload as string | null;
      }
    },
    expose: vi.fn(),
  }) as AnnotationDetailModalSetup;

  await nextTick();

  return setup;
}

describe("AnnotationDetailModal", () => {
  it("selects a different annotation and resets the editable draft", async () => {
    const emitted: EmittedEvent[] = [];
    const setup = await setupModal(
      {
        annotations: [
          {
            date: "2026-01-10",
            id: "annotation-one",
            keywords: ["ranking"],
            note: "First annotation",
            pages: ["/first"],
          },
          {
            date: "2026-01-11",
            id: "annotation-two",
            keywords: ["visibility"],
            note: "Second annotation",
            pages: ["/second"],
          },
        ],
        open: true,
        selectedAnnotationId: "annotation-one",
      },
      emitted,
    );

    setup.startEditing();
    setup.draftNote.value = "Unsaved local change";

    setup.selectedAnnotationId.value = "annotation-two";
    await nextTick();

    expect(emitted).toContainEqual({
      event: "update:selectedAnnotationId",
      payload: "annotation-two",
    });
    expect(setup.selectedAnnotation.value?.id).toBe("annotation-two");
    expect(setup.isEditing.value).toBe(false);
    expect(setup.draftNote.value).toBe("Second annotation");
    expect(setup.draftKeywords.value).toEqual(["visibility"]);
    expect(setup.draftPages.value).toEqual(["/second"]);
  });

  it("emits the edited annotation payload when saving", async () => {
    const emitted: EmittedEvent[] = [];
    const setup = await setupModal(
      {
        annotations: [
          {
            date: "2026-02-20",
            id: "annotation-save",
            keywords: ["old keyword"],
            note: "Original note",
            pages: ["/old-page"],
          },
        ],
        open: true,
        selectedAnnotationId: "annotation-save",
      },
      emitted,
    );

    setup.startEditing();
    setup.draftDate.value = "2026-02-21";
    setup.draftNote.value = "  Updated note  ";
    setup.draftKeywords.value = ["new keyword"];
    setup.draftPages.value = ["/new-page"];

    setup.saveDraft();

    expect(emitted).toContainEqual({
      event: "save",
      payload: {
        date: "2026-02-21",
        id: "annotation-save",
        keywords: ["new keyword"],
        note: "Updated note",
        pages: ["/new-page"],
      },
    });
  });
});
