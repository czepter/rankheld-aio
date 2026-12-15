import { describe, expect, it, beforeAll } from "vitest";

import {
  loadMeasureSfc,
  measure,
  measureKit,
  warmMeasureView,
} from "../../test/measure-view";
import { findAll, mount, textOf, type TestNode } from "../../test/mount";
import { groupMeasures } from "../../utils/measures";

const list = [
  measure({
    id: "wip",
    title: "Hauptinhalt ausbauen",
    status: "in_progress",
    priority: "high",
    pages: [{ url: "https://beispiel-studio.de/jena/", pageId: null }],
    keywords: [{ text: "fotograf jena", trackedId: null }],
  }),
  measure({ id: "idea", title: "LCP verbessern", status: "suggested" }),
  measure({ id: "open", title: "Fragen als Zwischenüberschriften" }),
  measure({
    id: "done",
    title: "Title kürzen",
    status: "done",
    doneOn: "2026-12-02",
  }),
  measure({ id: "gone", title: "Verworfenes", status: "dismissed" }),
];

async function setup(over: Record<string, unknown> = {}) {
  const component = await loadMeasureSfc("app/MeasureList.vue");
  const events = { select: [] as string[], tick: [] as string[] };
  const kit = await measureKit();
  const root = mount(
    component,
    () => ({
      groups: groupMeasures(list),
      selectedId: "wip",
      domain: "beispiel-studio.de",
      busyIds: [],
      footer: "5 Maßnahmen",
      onSelect: (id: string) => events.select.push(id),
      onTick: (item: { id: string }) => events.tick.push(item.id),
      ...over,
    }),
    kit,
  );
  return { root, events };
}

const rows = (root: TestNode) => findAll(root, (n) => n.tag === "li");
const row = (root: TestNode, title: string) =>
  rows(root).find((entry) => textOf(entry).includes(title))!;
const ticks = (from: TestNode) =>
  findAll(from, (n) => n.props.role === "checkbox");
const stop = { stopPropagation: () => {} };

beforeAll(warmMeasureView, 30_000);

describe("MeasureList", () => {
  it("draws the groups in order, each with its count", async () => {
    const { root } = await setup();
    const headings = findAll(root, (n) => n.tag === "h3").map(textOf);
    expect(headings).toEqual([
      "In Arbeit 1",
      "Vorgeschlagen 1",
      "Offen 1",
      "Erledigt 1",
      "Verworfen 1",
    ]);
    expect(textOf(root)).toContain("5 Maßnahmen");
  });

  it("shows path, keyword, priority, status and the day since", async () => {
    const { root } = await setup();
    const wip = textOf(row(root, "Hauptinhalt"));
    expect(wip).toContain("/jena/");
    expect(wip).toContain("fotograf jena");
    expect(wip).toContain("Hoch");
    expect(wip).toContain("In Arbeit");
    expect(wip).toContain("14.12.");
    expect(textOf(row(root, "Title kürzen"))).toContain("02.12.");
  });

  it("shows a dash for a missing priority", async () => {
    const { root } = await setup();
    expect(textOf(row(root, "Fragen"))).toContain("–");
  });

  it("has a tick for open, in-work and done measures, none for ideas and dismissed ones", async () => {
    const { root } = await setup();
    expect(ticks(row(root, "Hauptinhalt"))).toHaveLength(1);
    expect(ticks(row(root, "Fragen"))).toHaveLength(1);
    expect(ticks(row(root, "Title kürzen"))[0]!.props["aria-checked"]).toBe(
      true,
    );
    expect(ticks(row(root, "LCP"))).toHaveLength(0);
    expect(ticks(row(root, "Verworfenes"))).toHaveLength(0);
  });

  it("names every tick after its measure", async () => {
    const { root } = await setup();
    expect(ticks(row(root, "Fragen"))[0]!.props["aria-label"]).toBe(
      "Fragen als Zwischenüberschriften erledigt",
    );
  });

  it("ticks without selecting the row", async () => {
    const { root, events } = await setup();
    (ticks(row(root, "Fragen"))[0]!.props.onClick as (e: unknown) => void)(
      stop,
    );
    expect(events.tick).toEqual(["open"]);
    expect(events.select).toEqual([]);
  });

  it("selects through the row's own button", async () => {
    const { root, events } = await setup();
    const button = findAll(
      row(root, "LCP"),
      (n) => n.tag === "button" && n.props.role !== "checkbox",
    )[0]!;
    (button.props.onClick as () => void)();
    expect(events.select).toEqual(["idea"]);
  });

  it("marks the selected row", async () => {
    const { root } = await setup();
    const current = findAll(root, (n) => n.props["aria-current"] === "true");
    expect(current.map(textOf)).toEqual(["Hauptinhalt ausbauen"]);
  });

  it("keeps a held measure in its former group, ticked", async () => {
    const { root } = await setup({
      groups: groupMeasures(list, { done: "planned" }),
    });
    const planned = findAll(root, (n) => n.tag === "section").find((section) =>
      textOf(section).startsWith("Offen"),
    )!;
    expect(textOf(planned)).toContain("Title kürzen");
    /* The heading counts what is still open, as the tile does. */
    expect(textOf(planned)).toMatch(/^Offen 1 /);
    expect(ticks(planned).map((tick) => tick.props["aria-checked"])).toEqual([
      false,
      true,
    ]);
  });

  it("stops a tick while its measure is saved", async () => {
    const { root } = await setup({ busyIds: ["open"] });
    expect(ticks(row(root, "Fragen"))[0]!.props["aria-disabled"]).toBe(true);
    expect(
      ticks(row(root, "Hauptinhalt"))[0]!.props["aria-disabled"],
    ).toBeUndefined();
  });

  it("marks the selected row with the bar and tint of wide screens only", async () => {
    const { root } = await setup();
    const selected = String(row(root, "Hauptinhalt").props.class);
    const other = String(row(root, "Fragen").props.class);
    expect(selected).toContain("xl:border-l-blue");
    expect(selected).toContain("xl:bg-hover");
    /* Unprefixed, the bar's colour would be overruled by the transparent one. */
    expect(selected.split(" ")).not.toContain("border-l-blue");
    expect(selected.split(" ")).not.toContain("bg-hover");
    expect(other).not.toContain("blue");
  });

  it("names priority and day for a screen reader", async () => {
    const { root } = await setup();
    const labels = findAll(
      row(root, "Hauptinhalt"),
      (n) => n.props.class === "sr-only",
    ).map(textOf);
    expect(labels).toEqual(["Priorität", "Seit"]);
  });
});
