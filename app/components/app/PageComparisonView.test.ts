/* The page of one comparison: which parts each state shows, and what the
   buttons in the header and in the bars do. */
import { describe, expect, it, vi } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import {
  comparisonOf,
  pageOf,
  scoreOf,
} from "../../test/page-comparison-fixture";
import {
  findAll,
  mount,
  settle,
  textOf,
  type TestNode,
} from "../../test/mount";
import * as columns from "~~/shared/utils/page-comparison-columns";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as errors from "../../utils/page-comparison-errors";
import * as problems from "~~/shared/utils/page-comparison-page-state";
import type {
  PageComparisonDto,
  PageComparisonListItemDto,
} from "../../../shared/types/page-comparison";

const SECTIONS = [
  "Score",
  "Gaps",
  "PositionChart",
  "Search",
  "Content",
  "Headings",
  "Terms",
  "Lighthouse",
  "Trust",
  "Links",
] as const;

const listItem = (id: string): PageComparisonListItemDto => ({
  id,
  createdAt: "2026-12-14T09:40:00.000Z",
  finishedAt: null,
  status: "done",
  scoreVersion: 1,
  pages: [],
});

const three = (over: Partial<PageComparisonDto> = {}): PageComparisonDto => ({
  ...comparisonOf([
    pageOf(0, { score: scoreOf({ content: 9 }) }),
    pageOf(1),
    pageOf(2),
  ]),
  ...over,
});

type Fake = ReturnType<typeof fakeComparison>;
function fakeComparison(
  state: string,
  cmp: PageComparisonDto | null,
  over: { isLatest?: boolean } = {},
) {
  return {
    list: vue.ref([listItem("c1")]),
    listState: vue.ref("ready"),
    selectedId: vue.ref(cmp?.id ?? null),
    isLatest: vue.ref(over.isLatest ?? true),
    comparison: vue.ref(cmp),
    state: vue.ref(state),
    polling: vue.ref(false),
    pollFailed: vue.ref(false),
    select: vi.fn(async () => {}),
    reload: vi.fn(async () => {}),
    loadAllTerms: vi.fn(async () => {}),
    positions: vue.ref(null),
    positionsState: vue.ref("ready"),
    reloadPositions: vi.fn(async () => {}),
    stop: vi.fn(),
  };
}

const slotted = (tag: string, name?: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, name ? { "data-name": name } : {}, slots.default?.()),
  });

async function setup(
  fake: Fake,
  post: (body: unknown) => unknown = () => ({ id: "neu" }),
) {
  const calls: { target: string; options?: Record<string, unknown> }[] = [];
  const $fetch = vi.fn(
    async (target: string, options?: Record<string, unknown>) => {
      calls.push({ target, options });
      return post(options?.body);
    },
  );
  const component = await loadSfc("app/components/app/PageComparisonView.vue", {
    modules: {
      "~/composables/usePageComparison": { usePageComparison: () => fake },
      "~~/shared/utils/page-comparison-columns": columns,
      "~/utils/page-comparison-errors": errors,
    },
    globals: {
      $fetch,
      ref: vue.ref,
      computed: vue.computed,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      useLocalePath: () => (path: string) => path,
      useMarketNames: () => ({ market: () => "Jena" }),
      useRequestHeaders: () => ({}),
      useAsyncData: () => ({ data: vue.ref(null) }),
    },
    render: true,
  });
  const stateBars = await loadSfc(
    "app/components/app/PageComparisonStateBars.vue",
    {
      modules: {
        "~~/shared/utils/detail-format": detailFormat,
        "~~/shared/utils/page-comparison-page-state": problems,
      },
      globals: {
        computed: vue.computed,
        useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      },
      render: true,
    },
  );
  const pickers: Record<string, unknown>[] = [];
  const root = mount(
    component,
    () => ({ projectId: "p1", trackedId: "k1" }),
    (app) => {
      app.config.globalProperties.$t = germanT as never;
      app.component("AppDetailPage", slotted("main"));
      app.component("RhDetailHeader", {
        props: ["title"],
        setup:
          (
            props: { title: string },
            { slots }: { slots: Record<string, (() => unknown) | undefined> },
          ) =>
          () =>
            vue.h("header", [
              vue.h("h1", props.title),
              slots.chips?.() as never,
              slots.actions?.() as never,
            ]),
      } as never);
      app.component("RhChip", slotted("em"));
      app.component("RhButton", slotted("button"));
      app.component("AppDetailState", {
        props: ["kind"],
        emits: ["retry"],
        setup: (props: { kind: string }) => () =>
          vue.h("aside", { "data-kind": props.kind }),
      } as never);
      app.component("AppPageComparisonAnalysisSelect", slotted("select"));
      app.component("AppPageComparisonAgentMenu", {
        props: ["positions"],
        setup: (props: { positions: unknown }) => () =>
          vue.h("menu", { "data-positions": props.positions ? "1" : "0" }),
      } as never);
      app.component("AppPageComparisonStateBars", stateBars);
      app.component("AppPageComparisonHeads", {
        props: ["columns", "running"],
        setup: (props: { columns: unknown[]; running?: boolean }) => () =>
          vue.h("nav", {
            "data-columns": props.columns.length,
            "data-running": props.running ? "1" : "0",
          }),
      } as never);
      app.component("AppPageComparisonCard", slotted("section", "card"));
      app.component("AppPageComparisonPicker", {
        props: ["open", "initial"],
        setup: (props: Record<string, unknown>) => () => {
          pickers.push({ open: props.open, initial: props.initial });
          return vue.h("dialog", {});
        },
      });
      for (const name of SECTIONS) {
        app.component(`AppPageComparison${name}`, slotted("section", name));
      }
    },
  );
  await settle();
  const names = () =>
    findAll(root, (n) => n.tag === "section").map((n) => n.props["data-name"]);
  const buttons = () =>
    findAll(root, (n) => n.tag === "button").map((n) => textOf(n));
  const button = (label: string) =>
    findAll(root, (n) => n.tag === "button").find(
      (n) => textOf(n) === label,
    ) as TestNode;
  const press = async (label: string) => {
    (button(label).props.onClick as () => void)();
    await settle();
  };
  return { root, calls, names, buttons, button, press, pickers, fake };
}

describe("PageComparisonView states", () => {
  it("shows only the compare button without an analysis", async () => {
    const view = await setup(fakeComparison("empty", null));

    expect(view.buttons()).toEqual(["Seiten vergleichen"]);
    expect(view.names()).toEqual([]);
    expect(findAll(view.root, (n) => n.tag === "nav")).toHaveLength(0);
  });

  it("shows a loading and a failed request as such", async () => {
    const loading = await setup(fakeComparison("loading", null));
    expect(
      findAll(loading.root, (n) => n.tag === "aside")[0]!.props["data-kind"],
    ).toBe("loading");

    const error = await setup(fakeComparison("error", null));
    expect(
      findAll(error.root, (n) => n.tag === "aside")[0]!.props["data-kind"],
    ).toBe("error");
  });

  it("shows the running heads, the gaps skeleton and the position chart only", async () => {
    const running = three({
      status: "running",
      pages: [
        pageOf(0, { status: "done", signals: null }),
        pageOf(1, { status: "lighthouse", signals: null }),
        pageOf(2, { status: "queued", signals: null }),
      ],
    });
    const view = await setup(fakeComparison("running", running));

    expect(view.buttons()).toEqual(["Läuft …"]);
    expect(view.button("Läuft …").props.disabled).toBeDefined();
    expect(findAll(view.root, (n) => n.tag === "select")).toHaveLength(0);
    const heads = findAll(view.root, (n) => n.tag === "nav")[0]!;
    expect(heads.props["data-running"]).toBe("1");
    expect(view.names()).toEqual(["card", "PositionChart"]);
    expect(textOf(view.root)).not.toContain("Neu analysieren");
  });

  it("draws every section in order when the analysis is ready", async () => {
    const view = await setup(fakeComparison("ready", three()));

    expect(view.names()).toEqual([...SECTIONS]);
    expect(view.buttons()).toEqual(["Seiten ändern", "Neu analysieren"]);
    expect(findAll(view.root, (n) => n.tag === "select")).toHaveLength(1);
    expect(textOf(view.root)).toContain("Seitenvergleich");
    expect(textOf(view.root)).toContain("Desktop · Jena");
  });

  it("offers the agent menu only while an analysis with a body is at rest", async () => {
    const menus = (view: Awaited<ReturnType<typeof setup>>) =>
      findAll(view.root, (n) => n.tag === "menu").length;
    expect(menus(await setup(fakeComparison("ready", three())))).toBe(1);
    expect(
      menus(await setup(fakeComparison("failed", three({ status: "failed" })))),
    ).toBe(1);
    expect(menus(await setup(fakeComparison("empty", null)))).toBe(0);
    expect(menus(await setup(fakeComparison("loading", null)))).toBe(0);
    expect(
      menus(
        await setup(fakeComparison("running", three({ status: "running" }))),
      ),
    ).toBe(0);
  });

  it("hands the menu positions only when they are loaded for the shown analysis", async () => {
    const history = { weeks: ["2026-12-01"], series: [] };
    const menuPositions = (state: string) => {
      const fake = fakeComparison("ready", three());
      fake.positions.value = history as never;
      fake.positionsState.value = state;
      return setup(fake).then(
        (view) =>
          findAll(view.root, (n) => n.tag === "menu")[0]!.props[
            "data-positions"
          ],
      );
    };
    expect(await menuPositions("ready")).toBe("1");
    expect(await menuPositions("loading")).toBe("0");
    expect(await menuPositions("failed")).toBe("0");
  });

  it("draws two columns for one rival", async () => {
    const cmp = comparisonOf([pageOf(0), pageOf(1)]);
    const view = await setup(fakeComparison("ready", cmp));

    expect(
      findAll(view.root, (n) => n.tag === "nav")[0]!.props["data-columns"],
    ).toBe(2);
  });

  it("keeps the sections and adds a bar for a blocked page", async () => {
    const cmp = comparisonOf(
      [
        pageOf(0),
        pageOf(1),
        pageOf(2, {
          status: "blocked",
          statusReason: "http_403",
          signals: null,
        }),
      ],
      {},
    );
    cmp.status = "partial";
    const view = await setup(fakeComparison("ready", cmp));

    expect(textOf(view.root)).toContain(
      "site-2.de hat den Abruf der Seite blockiert.",
    );
    expect(view.buttons()).toContain("Andere Seite wählen");
    expect(view.buttons()).toContain("Erneut versuchen");
    expect(view.names()).toEqual([...SECTIONS]);
  });

  it("shows one line and a retry for a failed analysis, no sections", async () => {
    const cmp = three({ status: "failed" });
    const view = await setup(fakeComparison("failed", cmp));

    expect(textOf(view.root)).toContain("Die Analyse ist fehlgeschlagen.");
    expect(view.buttons()).toContain("Erneut versuchen");
    expect(view.names()).toEqual([]);
  });

  it("marks an older analysis and goes back to the newest", async () => {
    const fake = fakeComparison("ready", three(), { isLatest: false });
    const view = await setup(fake);

    expect(textOf(view.root)).toContain("Analyse vom 14.12.2026");
    expect(view.buttons()).toContain("Neu analysieren");
    await view.press("Zur neuesten Analyse");

    expect(fake.select).toHaveBeenCalledWith(null);
    expect(fake.reload).toHaveBeenCalled();
  });
});

describe("PageComparisonView actions", () => {
  it("analyses the same urls again and shows the newest", async () => {
    const fake = fakeComparison("ready", three());
    const view = await setup(fake);
    await view.press("Neu analysieren");

    expect(view.calls[0]).toMatchObject({
      target: "/api/projects/p1/tracked-keywords/k1/page-comparisons",
      options: {
        method: "POST",
        body: {
          ownUrl: "https://site-0.de/hochzeitsfotograf-jena/",
          rivalUrls: [
            "https://site-1.de/hochzeitsfotograf-jena/",
            "https://site-2.de/hochzeitsfotograf-jena/",
          ],
        },
      },
    });
    expect(fake.select).toHaveBeenCalledWith(null);
  });

  const refusal = (statusCode: number, data: Record<string, unknown>) => () => {
    throw Object.assign(new Error("refused"), { statusCode, data: { data } });
  };

  it("shows a refused start under the header", async () => {
    const view = await setup(
      fakeComparison("ready", three()),
      refusal(429, { code: "daily_cap_reached" }),
    );
    await view.press("Neu analysieren");

    expect(textOf(view.root)).toContain(
      "Das Tageslimit für Vergleiche ist erreicht.",
    );
  });

  it("selects the running analysis on 409 without a message", async () => {
    const fake = fakeComparison("ready", three());
    const view = await setup(
      fake,
      refusal(409, { code: "comparison_running", comparisonId: "lauf" }),
    );
    await view.press("Neu analysieren");

    expect(fake.select).toHaveBeenCalledWith("lauf");
    expect(textOf(view.root)).not.toContain("Tageslimit");
  });

  it("reloads on 409 when the running id is unknown", async () => {
    const fake = fakeComparison("ready", three());
    const view = await setup(
      fake,
      refusal(409, { code: "comparison_running", comparisonId: null }),
    );
    await view.press("Neu analysieren");

    expect(fake.reload).toHaveBeenCalled();
    expect(fake.select).not.toHaveBeenCalled();
  });

  it("opens the picker with the current urls on Seiten ändern", async () => {
    const view = await setup(fakeComparison("ready", three()));
    await view.press("Seiten ändern");

    expect(view.pickers.at(-1)).toMatchObject({
      open: true,
      initial: { ownUrl: "https://site-0.de/hochzeitsfotograf-jena/" },
    });
  });

  it("opens the picker without the problem page on Andere Seite wählen", async () => {
    const cmp = comparisonOf([
      pageOf(0),
      pageOf(1),
      pageOf(2, { status: "blocked", statusReason: "http_403", signals: null }),
    ]);
    cmp.status = "partial";
    const view = await setup(fakeComparison("ready", cmp));
    await view.press("Andere Seite wählen");

    expect(view.pickers.at(-1)).toMatchObject({
      open: true,
      initial: {
        rivalUrls: ["https://site-1.de/hochzeitsfotograf-jena/"],
      },
    });
  });

  it("opens the picker without the own page when it is the problem page", async () => {
    const cmp = comparisonOf([
      pageOf(0, { status: "blocked", statusReason: "http_403", signals: null }),
      pageOf(1),
      pageOf(2),
    ]);
    cmp.status = "partial";
    const view = await setup(fakeComparison("ready", cmp));
    await view.press("Andere Seite wählen");

    expect(view.pickers.at(-1)).toMatchObject({
      open: true,
      initial: {
        ownUrl: null,
        avoidOwnUrl: "https://site-0.de/hochzeitsfotograf-jena/",
        rivalUrls: [
          "https://site-1.de/hochzeitsfotograf-jena/",
          "https://site-2.de/hochzeitsfotograf-jena/",
        ],
      },
    });
  });

  it("retries a blocked page with the same urls", async () => {
    const cmp = comparisonOf([
      pageOf(0),
      pageOf(1),
      pageOf(2, { status: "blocked", statusReason: "http_403", signals: null }),
    ]);
    cmp.status = "partial";
    const view = await setup(fakeComparison("ready", cmp));
    await view.press("Erneut versuchen");

    expect(view.calls[0]!.options?.method).toBe("POST");
  });
});
