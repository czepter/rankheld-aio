import { describe, expect, it, beforeAll } from "vitest";

import { vue } from "../../test/load-sfc";
import { loadMeasureSfc, warmMeasureView } from "../../test/measure-view";
import { mount } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import { DEFAULT_MEASURE_FILTERS } from "../../utils/measures";

type Option = { value: string; label: string };
type Select = {
  props: {
    label: string;
    allLabel?: string;
    options: Option[];
    modelValue: string;
  };
  emit: (event: "update:modelValue", value: string) => void;
};

async function setup() {
  const component = await loadMeasureSfc("app/MeasureFilters.vue");
  const changes: unknown[] = [];
  const selects: Select[] = [];
  const searchFields: { label: string }[] = [];
  mount(
    component,
    () => ({
      filters: { ...DEFAULT_MEASURE_FILTERS, keyword: "fotograf jena" },
      keywords: [{ value: "fotograf jena", label: "Fotograf Jena" }],
      pages: [{ value: "https://x.de/a", label: "/a" }],
      search: "",
      "onUpdate:search": () => {},
      onChange: (change: unknown) => changes.push(change),
    }),
    (app) => {
      uiKit(app);
      app.component(
        "AppFilterSelect",
        vue.defineComponent({
          props: ["label", "allLabel", "options", "modelValue"],
          emits: ["update:modelValue"],
          setup: (props, { emit }) => {
            selects.push({ props, emit } as unknown as Select);
            return () => vue.h("div");
          },
        }),
      );
      app.component(
        "RhSearchField",
        vue.defineComponent({
          props: ["label", "modelValue"],
          setup: (props) => {
            searchFields.push(props as { label: string });
            return () => vue.h("input");
          },
        }),
      );
    },
  );
  const select = (label: string) =>
    selects.find((s) => s.props.label === label)!;
  return { changes, selects, searchFields, select };
}

beforeAll(warmMeasureView, 30_000);

describe("MeasureFilters", () => {
  it("has search, status, keyword, page, priority and the sort, in that order", async () => {
    const { selects, searchFields } = await setup();
    expect(searchFields.map((field) => field.label)).toEqual([
      "Maßnahmen durchsuchen",
    ]);
    expect(selects.map((s) => s.props.label)).toEqual([
      "Status",
      "Keyword",
      "Seite",
      "Priorität",
      "Sortierung",
    ]);
  });

  it("offers every status, the open ones first and as the default", async () => {
    const { select } = await setup();
    expect(select("Status").props.options.map((o) => o.label)).toEqual([
      "Alle offenen",
      "Offen",
      "In Arbeit",
      "Vorgeschlagen",
      "Erledigt",
      "Verworfen",
      "Alle",
    ]);
    expect(select("Status").props.modelValue).toBe("open");
  });

  it("lets the other filters clear to all", async () => {
    const { select } = await setup();
    for (const label of ["Keyword", "Seite", "Priorität"]) {
      expect(select(label).props.allLabel).toBe("Alle");
    }
    expect(select("Sortierung").props.allLabel).toBeUndefined();
  });

  it("lists priorities from critical down, then measures without one", async () => {
    const { select } = await setup();
    expect(select("Priorität").props.options.map((o) => o.label)).toEqual([
      "Kritisch",
      "Hoch",
      "Mittel",
      "Niedrig",
      "Keine",
    ]);
    expect(select("Sortierung").props.options.map((o) => o.label)).toEqual([
      "Priorität",
      "Neueste",
      "Älteste",
    ]);
  });

  it("passes the keyword filter and the options on", async () => {
    const { select } = await setup();
    expect(select("Keyword").props.modelValue).toBe("fotograf jena");
    expect(select("Keyword").props.options).toEqual([
      { value: "fotograf jena", label: "Fotograf Jena" },
    ]);
  });

  it("reports each change under the name of its filter", async () => {
    const { select, changes } = await setup();
    select("Status").emit("update:modelValue", "done");
    select("Keyword").emit("update:modelValue", "");
    select("Seite").emit("update:modelValue", "https://x.de/a");
    select("Priorität").emit("update:modelValue", "high");
    select("Sortierung").emit("update:modelValue", "oldest");
    expect(changes).toEqual([
      { status: "done" },
      { keyword: "" },
      { page: "https://x.de/a" },
      { priority: "high" },
      { sort: "oldest" },
    ]);
  });
});
