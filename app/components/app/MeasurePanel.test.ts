import { describe, expect, it, beforeAll, vi } from "vitest";

import type { MeasureDto, MeasureEffect } from "~~/shared/types/measures";

import { vue } from "../../test/load-sfc";
import {
  loadMeasureSfc,
  measure,
  measureKit,
  warmMeasureView,
} from "../../test/measure-view";
import {
  click,
  findAll,
  mount,
  settle,
  textOf,
  type TestNode,
} from "../../test/mount";

const evidence: NonNullable<MeasureDto["evidence"]> = {
  source: "page_comparison",
  comparisonId: "cmp1",
  trackedKeywordId: "k1",
  gapKey: "wordCount",
  area: "content",
  comparedAt: "2026-12-14T09:00:00.000Z",
  pages: [
    { domain: "beispiel-studio.de", rank: 7 },
    { domain: "a.de", rank: 1 },
    { domain: "b.de", rank: 2 },
  ],
  values: [420, 1840, 1260],
};

const effect = (clicks: Partial<MeasureEffect["clicks"]>): MeasureEffect => ({
  basis: "pages",
  clicks: {
    status: "complete",
    before: 40,
    after: 47,
    deltaPercent: 17.5,
    ...clicks,
  },
  position: { before: 11, after: 8 },
  completeFrom: "2026-12-29",
});

const planned = measure({
  id: "m1",
  title: "Hauptinhalt auf rund 1.500 Wörter ausbauen",
  description: "Die Seite hat 420 Wörter.\nAbschnitte ergänzen.",
  status: "in_progress",
  priority: "high",
  keywords: [{ text: "hochzeitsfotograf jena", trackedId: "k1" }],
  pages: [{ url: "https://beispiel-studio.de/jena/", pageId: "pg1" }],
  evidence,
});

async function setup(item: MeasureDto, over: Record<string, unknown> = {}) {
  const component = await loadMeasureSfc("app/MeasurePanel.vue");
  const kit = await measureKit();
  const failures = vue.ref(0);
  const events: unknown[][] = [];
  const emit =
    (name: string) =>
    (...args: unknown[]) =>
      events.push([name, ...args]);
  const root = mount(
    component,
    () => ({
      measure: item,
      projectId: "p1",
      domain: "beispiel-studio.de",
      today: "2026-12-15",
      saving: false,
      failures: failures.value,
      onStatus: emit("status"),
      onPriority: emit("priority"),
      onDoneOn: emit("doneOn"),
      onEdit: emit("edit"),
      ...over,
    }),
    kit,
  );
  return { root, events, failures };
}

const buttons = (root: TestNode) => findAll(root, (n) => n.tag === "button");
const button = (root: TestNode, label: string) =>
  buttons(root).find((entry) => textOf(entry) === label);
const links = (root: TestNode) =>
  findAll(root, (n) => n.tag === "a").map((a) => [textOf(a), a.props.href]);

beforeAll(warmMeasureView, 30_000);

describe("MeasurePanel", () => {
  it("shows title and description with its line breaks kept", async () => {
    const { root } = await setup(planned);
    expect(findAll(root, (n) => n.tag === "h2").map(textOf)).toEqual([
      "Hauptinhalt auf rund 1.500 Wörter ausbauen",
    ]);
    const description = findAll(root, (n) => n.tag === "p")[0]!;
    expect(String(description.props.class)).toContain("whitespace-pre-line");
  });

  it("offers Offen, In Arbeit, Erledigt with the current one pressed", async () => {
    const { root } = await setup(planned);
    const segment = (label: string) => button(root, label)!;
    expect(segment("Offen").props["aria-pressed"]).toBe(false);
    expect(segment("In Arbeit").props["aria-pressed"]).toBe(true);
    expect(segment("Erledigt").props["aria-pressed"]).toBe(false);
  });

  it("sends the chosen status and the dismissal up", async () => {
    const { root, events } = await setup(planned);
    click(root, "Erledigt");
    click(root, "Verwerfen");
    expect(events).toEqual([
      ["status", "done"],
      ["status", "dismissed"],
    ]);
  });

  it("shows no status for a dismissed measure, and choosing one reopens it", async () => {
    const { root, events } = await setup({ ...planned, status: "dismissed" });
    for (const label of ["Offen", "In Arbeit", "Erledigt"]) {
      expect(button(root, label)!.props["aria-pressed"]).toBe(false);
    }
    expect(button(root, "Verwerfen")).toBeUndefined();
    click(root, "Offen");
    expect(events).toEqual([["status", "planned"]]);
  });

  it("offers Übernehmen and Verwerfen instead of the segments for a suggestion", async () => {
    const { root, events } = await setup({
      ...planned,
      status: "suggested",
      evidence: null,
    });
    expect(button(root, "Offen")).toBeUndefined();
    expect(textOf(root)).toContain(
      "Vom KI-Assistenten vorgeschlagen am 14.12.",
    );
    click(root, "Übernehmen");
    click(root, "Verwerfen");
    expect(events).toEqual([
      ["status", "planned"],
      ["status", "dismissed"],
    ]);
  });

  it("keeps every control usable while it saves, so no focus is lost", async () => {
    const { root, events } = await setup(planned, { saving: true });
    expect(findAll(root, (n) => n.props["aria-busy"] === true)).toHaveLength(1);
    expect(
      findAll(root, (n) => n.tag === "button").some((n) => n.props.disabled),
    ).toBe(false);
    click(root, "Erledigt");
    click(root, "Verwerfen");
    expect(events).toEqual([
      ["status", "done"],
      ["status", "dismissed"],
    ]);
  });

  it("asks for the day only when the measure is done, and never after today", async () => {
    const open = await setup(planned);
    expect(findAll(open.root, (n) => n.tag === "input")).toHaveLength(0);

    const done = await setup({
      ...planned,
      status: "done",
      doneOn: "2026-12-10",
    });
    const input = findAll(done.root, (n) => n.tag === "input")[0]!;
    expect(input.props.type).toBe("date");
    expect(input.props.max).toBe("2026-12-15");
    expect(input.props["model-value"] ?? input.props.modelValue).toBe(
      "2026-12-10",
    );
    expect(textOf(done.root)).toContain("Erledigt am");
  });

  describe("the day of a done measure", () => {
    const done = { ...planned, status: "done" as const, doneOn: "2026-12-10" };
    const field = async () => {
      const { root, events } = await setup(done);
      const input = findAll(root, (n) => n.tag === "input")[0]!;
      const call = (name: string, value: string) => {
        const target = { value };
        (input.props[name] as (e: unknown) => void)({ target, key: "Enter" });
        return target;
      };
      return { events, call, input };
    };

    it("does not send what is typed on the way, only the pause or leaving the field", async () => {
      vi.useFakeTimers();
      try {
        const { events, call } = await field();
        /* Typing a year passes through 0002 and 0020. */
        for (const value of ["0002-12-10", "0020-12-10", "0202-12-10"]) {
          call("onChange", value);
          vi.advanceTimersByTime(2000);
        }
        expect(events).toEqual([]);

        call("onChange", "2026-12-12");
        vi.advanceTimersByTime(300);
        expect(events).toEqual([]);
        vi.advanceTimersByTime(500);
        expect(events).toEqual([["doneOn", "2026-12-12"]]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("sends on leaving the field and on Enter, once", async () => {
      vi.useFakeTimers();
      try {
        const { events, call } = await field();
        call("onChange", "2026-12-11");
        call("onBlur", "2026-12-11");
        vi.advanceTimersByTime(2000);
        expect(events).toEqual([["doneOn", "2026-12-11"]]);

        call("onKeydown", "2026-12-12");
        expect(events).toEqual([
          ["doneOn", "2026-12-11"],
          ["doneOn", "2026-12-12"],
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("puts the stored day back into the field's own value, not only the DOM", async () => {
      const { root } = await setup(done);
      const input = () => findAll(root, (n) => n.tag === "input")[0]!;
      const model = () =>
        input().props["model-value"] ?? input().props.modelValue;
      (input().props["onUpdate:modelValue"] as (v: string) => void)(
        "2026-12-16",
      );
      await settle();
      expect(model()).toBe("2026-12-16");
      (input().props.onBlur as (e: unknown) => void)({
        target: { value: "2026-12-16" },
      });
      await settle();
      expect(model()).toBe("2026-12-10");
    });

    it("puts the stored day back in the field after a failed save", async () => {
      const { root, failures } = await setup(done);
      const input = () => findAll(root, (n) => n.tag === "input")[0]!;
      const model = () =>
        input().props["model-value"] ?? input().props.modelValue;
      (input().props["onUpdate:modelValue"] as (v: string) => void)(
        "2026-12-12",
      );
      await settle();
      expect(model()).toBe("2026-12-12");
      failures.value += 1;
      await settle();
      expect(model()).toBe("2026-12-10");
    });

    it("ignores an unchanged, empty, early or future day and puts the stored one back", async () => {
      vi.useFakeTimers();
      try {
        const { events, call } = await field();
        expect(call("onBlur", "2026-12-10").value).toBe("2026-12-10");
        expect(call("onBlur", "").value).toBe("2026-12-10");
        expect(call("onBlur", "0002-12-10").value).toBe("2026-12-10");
        expect(call("onBlur", "1999-12-31").value).toBe("2026-12-10");
        expect(call("onBlur", "2026-12-16").value).toBe("2026-12-10");
        expect(events).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("says when the effect arrives while the 14 days run", async () => {
    const { root } = await setup({
      ...planned,
      status: "done",
      doneOn: "2026-12-15",
      effect: effect({
        status: "pending",
        before: null,
        after: null,
        deltaPercent: null,
      }),
    });
    const text = textOf(root);
    expect(text).toContain("Klicks der Seite, 14 Tage danach ab 29.12.2026");
    expect(text).toContain("Position, 14 Tage danach ab 29.12.2026");
  });

  it("writes the effect of a complete window and names its basis", async () => {
    const { root } = await setup({
      ...planned,
      status: "done",
      doneOn: "2026-11-20",
      effect: { ...effect({}), basis: "keywords" },
    });
    const text = textOf(root);
    expect(text).toContain("Klicks des Keywords, 14 Tage danach 40 → 47 +18 %");
    expect(text).toContain("11 → 8");
  });

  it("has no effect block for an open measure or one without an effect", async () => {
    expect(
      textOf((await setup({ ...planned, effect: effect({}) })).root),
    ).not.toContain("Wirkung");
    expect(
      textOf((await setup({ ...planned, status: "done", effect: null })).root),
    ).not.toContain("Wirkung");
  });

  it("links the keyword and the page where they are known, else prints them", async () => {
    const { root } = await setup(planned);
    expect(links(root)).toContainEqual([
      "hochzeitsfotograf jena",
      "/project/p1/serp-tracking/rankings/k1",
    ]);
    expect(links(root)).toContainEqual([
      "/jena/",
      "/project/p1/onpage/pages/pg1",
    ]);

    const plain = await setup({
      ...planned,
      keywords: [{ text: "ohne id", trackedId: null }],
      pages: [{ url: "https://beispiel-studio.de/x/", pageId: null }],
    });
    expect(textOf(plain.root)).toContain("ohne id");
    expect(links(plain.root).map(([text]) => text)).not.toContain("ohne id");
    expect(links(plain.root).map(([text]) => text)).not.toContain("/x/");
  });

  it("names the comparison by its date, with the values of every page and a link", async () => {
    const { root } = await setup(planned);
    const text = textOf(root);
    expect(text).toContain("Seitenvergleich vom 14.12.2026");
    expect(text).toContain("Wörter im Hauptinhalt");
    expect(text).toContain("Du 420");
    expect(text).toContain("Platz 1 1.840");
    expect(text).toContain("Platz 2 1.260");
    expect(text).not.toContain("Beleg");
    expect(links(root)).toContainEqual([
      "Seitenvergleich öffnen",
      "/project/p1/serp-tracking/rankings/k1/page-comparison?analysis=cmp1",
    ]);
  });

  it("has no comparison block for a measure without one", async () => {
    const { root } = await setup({ ...planned, evidence: null });
    expect(textOf(root)).not.toContain("Seitenvergleich");
  });

  it("tells how it came about, then that it was done", async () => {
    const made = await setup(planned);
    expect(textOf(made.root)).toContain(
      "14.12. Angelegt aus dem Seitenvergleich",
    );

    const done = await setup({
      ...planned,
      evidence: null,
      status: "done",
      doneOn: "2026-12-15",
    });
    expect(textOf(done.root)).toContain("14.12. Angelegt");
    expect(textOf(done.root)).toContain("15.12. Erledigt");
  });

  it("opens the editor", async () => {
    const { root, events } = await setup(planned);
    click(root, "Bearbeiten");
    expect(events).toEqual([["edit"]]);
  });
});
