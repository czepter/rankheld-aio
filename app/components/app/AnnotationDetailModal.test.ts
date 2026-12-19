import { describe, expect, it, vi } from "vitest";
import * as format from "~~/shared/utils/detail-format";
import { germanT } from "../../test/locale-t";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";

const { nextTick, reactive } = vue;
const useI18n = () => ({ locale: vue.ref("de") });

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
    modules: { "~~/shared/utils/detail-format": format },
    globals: {
      computed: vue.computed,
      ref: vue.ref,
      watch: vue.watch,
      useI18n,
    },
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

describe("AnnotationDetailModal save errors", () => {
  async function render(props: { errorText: string; pending: boolean }) {
    const component = await loadSfc(
      "app/components/app/AnnotationDetailModal.vue",
      {
        modules: { "~~/shared/utils/detail-format": format },
        globals: {
          computed: vue.computed,
          ref: vue.ref,
          watch: vue.watch,
          useI18n,
        },
        render: true,
      },
    );
    const app = vue.createSSRApp(component, {
      annotations: [
        {
          date: "2026-03-01",
          id: "one",
          keywords: [],
          note: "Note",
          pages: [],
        },
      ],
      open: true,
      ...props,
    });
    app.config.globalProperties.$t = germanT as never;
    for (const name of [
      "Button",
      "Input",
      "Icon",
      "AppRankDeltaCell",
      "AppAnnotationLinkEditor",
    ]) {
      app.component(name, { render: () => null });
    }
    return renderToString(app);
  }

  /* An error in a region that appears together with it is not announced. */
  const region = (html: string) =>
    /<div aria-live="assertive">([\s\S]*?)<\/div>/.exec(html)?.[1];

  it("keeps the live region mounted without an error", async () => {
    const html = await render({ errorText: "", pending: false });

    expect(region(html)).toBeDefined();
    expect(region(html)).not.toContain("<p");
    expect(html).toContain("01.03.2026");
  });

  it("puts the error inside and empties it while a save runs", async () => {
    const failed = await render({
      errorText: "Fehlgeschlagen",
      pending: false,
    });
    const retrying = await render({
      errorText: "Fehlgeschlagen",
      pending: true,
    });

    expect(region(failed)).toContain("Fehlgeschlagen");
    expect(region(retrying)).not.toContain("Fehlgeschlagen");
  });
});
