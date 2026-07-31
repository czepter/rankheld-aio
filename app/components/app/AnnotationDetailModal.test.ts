import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { transform } from "esbuild";
import { parse, compileScript } from "vue/compiler-sfc";
import { describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";

const require = createRequire(import.meta.url);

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
  const filename = resolve(import.meta.dirname, "AnnotationDetailModal.vue");
  const source = readFileSync(filename, "utf8");
  const { descriptor } = parse(source, { filename });
  const compiled = compileScript(descriptor, { id: "annotation-detail-modal" });
  const vueModuleUrl = pathToFileURL(require.resolve("vue")).href;
  const transformed = await transform(
    `import { computed, defineComponent as _defineComponent, ref, watch } from ${JSON.stringify(vueModuleUrl)};\n${compiled.content.replace(
      /import \{ defineComponent as _defineComponent \} from 'vue'\n/,
      "",
    )}`,
    { format: "esm", loader: "ts" },
  );

  return import(
    `data:text/javascript;charset=utf-8,${encodeURIComponent(transformed.code)}`
    // The component is compiled at runtime from a data: URL, so there is no
    // static module to derive `setup`'s real signature/return shape from.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  ) as Promise<{ default: { setup: Function } }>;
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
  const component = (await loadAnnotationDetailModal()).default;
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
