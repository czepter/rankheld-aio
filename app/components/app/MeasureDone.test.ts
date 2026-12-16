import { describe, expect, it, vi, beforeAll } from "vitest";

import type { MeasureDto, MeasureEffect } from "~~/shared/types/measures";

import { vue } from "../../test/load-sfc";
import {
  loadMeasureSfc,
  measure,
  measureKit,
  warmMeasureView,
} from "../../test/measure-view";
import { click, findAll, mount, settle, textOf } from "../../test/mount";

const effect = (before: number, after: number): MeasureEffect => ({
  basis: "pages",
  clicks: {
    status: "complete",
    before,
    after,
    deltaPercent: ((after - before) / before) * 100,
  },
  position: { before: 11, after: 8 },
  completeFrom: "2026-12-16",
});

const list: MeasureDto[] = [
  measure({
    id: "a",
    title: "Title auf 58 Zeichen kürzen",
    status: "done",
    doneOn: "2026-12-02",
    pages: [{ url: "https://beispiel-studio.de/portrait/", pageId: null }],
    effect: effect(40, 47),
  }),
  measure({
    id: "b",
    title: "Daten ergänzen",
    status: "done",
    doneOn: "2026-11-21",
  }),
  measure({ id: "old", title: "Altes", status: "done", doneOn: "2026-02-01" }),
  measure({ id: "open", title: "Offenes" }),
];

type ChartProps = {
  startDate: string;
  endDate: string;
  marks: { number: number }[];
};

async function setup(
  trend: { date: string; clicks: number }[] | null,
  measures: MeasureDto[] = list,
) {
  const component = await loadMeasureSfc("app/MeasureDone.vue", {
    useAsyncData: (
      _key: unknown,
      load: () => Promise<unknown>,
      options: { default: () => unknown },
    ) => {
      const data = vue.ref(options.default());
      void load().then((value) => {
        data.value = value;
      });
      return { data };
    },
    $fetch: vi.fn(async (url: string) => {
      if (url.includes("/annotations")) {
        return {
          annotations: [
            {
              id: "n1",
              date: "2026-11-10",
              note: "Notiz",
              keywords: [],
              pages: [],
              kind: "note",
              createdAt: "2026-11-10T08:00:00Z",
            },
            {
              id: "a",
              date: "2026-12-02",
              note: "Title auf 58 Zeichen kürzen",
              keywords: [],
              pages: [],
              kind: "measure",
              createdAt: "2026-12-02T08:00:00Z",
            },
          ],
        };
      }
      if (trend === null) throw new Error("no property");
      return { trend };
    }),
  });
  const kit = await measureKit();
  const selected: string[] = [];
  const charts: ChartProps[] = [];
  const root = mount(
    component,
    () => ({
      projectId: "p1",
      measures,
      selectedId: null,
      today: "2026-12-15",
      domain: "beispiel-studio.de",
      onSelect: (id: string) => selected.push(id),
    }),
    (app) => {
      kit(app);
      app.component(
        "RhLineChart",
        vue.defineComponent({
          props: ["startDate", "endDate", "marks", "series", "summary"],
          setup: (props) => {
            charts.push(props as unknown as ChartProps);
            return () => vue.h("figure");
          },
        }),
      );
    },
  );
  await settle();
  return { root, selected, charts };
}

beforeAll(warmMeasureView, 30_000);

describe("MeasureDone", () => {
  it("lists the measures done in 90 days, newest first, with their numbers", async () => {
    const { root } = await setup(null);
    const rows = findAll(root, (n) => n.tag === "li").map(textOf);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("Title auf 58 Zeichen kürzen");
    expect(rows[1]).toContain("Daten ergänzen");
    expect(textOf(root)).not.toContain("Altes");
    expect(textOf(root)).not.toContain("Offenes");
  });

  it("numbers a measure like the notes everywhere: by its day among all note days", async () => {
    const { root } = await setup(null);
    const first = findAll(root, (n) => n.tag === "li")[0]!;
    expect(textOf(first).startsWith("2 Title")).toBe(true);
  });

  it("shows clicks and position before and after, and the change", async () => {
    const { root } = await setup(null);
    const first = textOf(findAll(root, (n) => n.tag === "li")[0]!);
    expect(first).toContain("02.12.2026");
    expect(first).toContain("/portrait/");
    expect(first).toContain("40 → 47");
    expect(first).toContain("+18 %");
    expect(first).toContain("11 → 8");
  });

  it("shows dashes for a measure without an effect", async () => {
    const { root } = await setup(null);
    const second = textOf(findAll(root, (n) => n.tag === "li")[1]!);
    expect(second).toContain("– – –");
  });

  it("says from when a partial or pending comparison is complete", async () => {
    const partial = measure({
      id: "p",
      title: "Teilweise",
      status: "done",
      doneOn: "2026-12-10",
      effect: {
        ...effect(10, 12),
        clicks: { ...effect(10, 12).clicks, status: "partial" },
        completeFrom: "2026-12-25",
      },
    });
    const pending = measure({
      id: "q",
      title: "Offen",
      status: "done",
      doneOn: "2026-12-14",
      effect: {
        ...effect(10, 12),
        clicks: {
          status: "pending",
          before: null,
          after: null,
          deltaPercent: null,
        },
        completeFrom: "2026-12-29",
      },
    });
    const { root } = await setup(null, [partial, pending]);
    const rows = findAll(root, (n) => n.tag === "li").map(textOf);
    expect(rows[0]).toContain("Offen");
    expect(rows[0]).toContain("ab 29.12.2026");
    expect(rows[1]).toContain("10 → 12");
    expect(rows[1]).toContain("vollständig ab 25.12.2026");
  });

  it("names every number of a row for a narrow screen and a screen reader", async () => {
    const { root } = await setup(null);
    const first = textOf(findAll(root, (n) => n.tag === "li")[0]!);
    for (const label of [
      "Erledigt am",
      "Klicks 14 Tage davor → danach",
      "Veränderung",
      "Position davor → danach",
    ]) {
      expect(first).toContain(`${label}:`);
    }
  });

  it("widens to all done measures", async () => {
    const { root } = await setup(null);
    click(root, "Alle");
    await settle();
    expect(findAll(root, (n) => n.tag === "li")).toHaveLength(3);
    expect(textOf(root)).toContain("Altes");
  });

  it("selects the measure of a row", async () => {
    const { root, selected } = await setup(null);
    const button = findAll(
      root,
      (n) => n.tag === "button" && textOf(n) === "Daten ergänzen",
    )[0]!;
    (button.props.onClick as () => void)();
    expect(selected).toEqual(["b"]);
  });

  it("draws no chart and no error without clicks", async () => {
    const { root, charts } = await setup(null);
    expect(charts).toHaveLength(0);
    expect(textOf(root)).not.toContain("Klicks pro Tag, alle Seiten");
    expect(textOf(root)).not.toContain("nicht geladen");
  });

  it("draws the clicks of all pages over the 90 days with the marks of the notes", async () => {
    const { root, charts } = await setup([
      { date: "2026-12-01", clicks: 20 },
      { date: "2026-12-02", clicks: 25 },
    ]);
    expect(textOf(root)).toContain("Klicks pro Tag, alle Seiten");
    const props = charts.at(-1)!;
    expect(props.startDate).toBe("2026-09-17");
    expect(props.endDate).toBe("2026-12-15");
    expect(props.marks.map((mark) => mark.number)).toEqual([1, 2]);
  });
});
