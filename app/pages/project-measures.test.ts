import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  beforeAll,
} from "vitest";

import type { MeasureDto } from "~~/shared/types/measures";

import { loadSfc, vue } from "../test/load-sfc";
import { germanT } from "../test/locale-t";
import {
  loadMeasureSfc,
  measure,
  measureKit,
  warmMeasureView,
} from "../test/measure-view";
import { findAll, mount, settle, textOf, type TestNode } from "../test/mount";
import * as counts from "../composables/useMeasureCount";
import * as isoDay from "../utils/iso-day";
import * as measures from "../utils/measures";
import * as prototypeFormat from "../utils/prototype-format";
import * as sectionState from "../utils/section-state";

const PAGE = "app/pages/project/[project]/measures.vue";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-15T10:00:00Z") });
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const stored: MeasureDto[] = [
  measure({
    id: "wip",
    title: "Hauptinhalt ausbauen",
    status: "in_progress",
    priority: "high",
    pages: [{ url: "https://beispiel-studio.de/jena/", pageId: null }],
    keywords: [{ text: "fotograf jena", trackedId: null }],
  }),
  measure({ id: "idea", title: "LCP verbessern", status: "suggested" }),
  measure({ id: "open", title: "Fragen ergänzen" }),
  measure({
    id: "done",
    title: "Title kürzen",
    status: "done",
    doneOn: "2026-12-02",
  }),
  measure({ id: "gone", title: "Verworfenes", status: "dismissed" }),
];

type Options = {
  measures?: MeasureDto[];
  query?: Record<string, string>;
  patch?: (id: string, body: Record<string, unknown>) => Promise<MeasureDto>;
  failLoad?: boolean;
  /** Stores and ticks wait for this. */
  hold?: Promise<void>;
  /** Navigations land when the test says so, as behind a slow middleware. */
  deferNavigation?: boolean;
};

async function setup(options: Options = {}) {
  const route = vue.reactive({
    params: { project: "p1" },
    query: { ...options.query } as Record<string, string>,
  });
  const replaced: { query: Record<string, string> }[] = [];
  const arriving: (() => void)[] = [];
  const router = {
    replace: async (to: { query: Record<string, string> }) => {
      replaced.push(to);
      if (options.deferNavigation) {
        arriving.push(() => {
          route.query = to.query;
        });
        return;
      }
      route.query = to.query;
    },
  };
  /** Lands the oldest started navigation, or the one at `index`. */
  const land = (index = 0) => arriving.splice(index, 1)[0]?.();
  const toasts = { error: vi.fn(), success: vi.fn() };
  const patches: [string, Record<string, unknown>][] = [];
  const completed: string[] = [];
  const rows = options.measures ?? stored;
  const patch =
    options.patch ??
    (async (id: string, body: Record<string, unknown>) =>
      ({
        ...rows.find((item) => item.id === id)!,
        ...body,
      }) as MeasureDto);

  const component = await loadSfc(PAGE, {
    render: true,
    modules: {
      "~/composables/useMeasureCount": counts,
      "~/utils/iso-day": isoDay,
      "~/utils/measures": measures,
      "~/utils/prototype-format": prototypeFormat,
      "~/utils/section-state": sectionState,
    },
    globals: {
      ref: vue.ref,
      computed: vue.computed,
      watch: vue.watch,
      nextTick: vue.nextTick,
      definePageMeta: () => {},
      useRoute: () => route,
      useRouter: () => router,
      useLocalePath: () => (path: string) => path,
      useI18n: () => ({ t: germanT }),
      useNuxtApp: () => ({ $toast: toasts }),
      useHead: () => {},
      useRequestHeaders: () => ({}),
      createError: (error: unknown) => error,
      useProjectData: async () => ({
        projects: vue.ref([{ id: "p1", domain: "beispiel-studio.de" }]),
      }),
      $fetch: async () => ({ measures: rows }),
      useAsyncData: async (_key: string, load: () => Promise<unknown>) => {
        try {
          if (options.failLoad) throw new Error("down");
          return {
            data: vue.ref(await load()),
            status: vue.ref("success"),
            refresh: () => {},
          };
        } catch {
          return {
            data: vue.ref(null),
            status: vue.ref("error"),
            refresh: () => {},
          };
        }
      },
      useMeasureActions: () => ({
        patch: async (id: string, body: Record<string, unknown>) => {
          await options.hold;
          patches.push([id, body]);
          return patch(id, body);
        },
        /* The real helper's contract: store, tell, offer undo. */
        complete: async (
          item: MeasureDto,
          onChange: (next: MeasureDto) => void,
        ) => {
          await options.hold;
          completed.push(item.id);
          onChange({ ...item, status: "done", doneOn: "2026-12-15" });
          return true;
        },
      }),
    },
  });

  const kit = await measureKit();
  const list = await loadMeasureSfc("app/MeasureList.vue");
  const panel: {
    props?: Record<string, unknown>;
    emit?: (...a: unknown[]) => void;
  } = {};
  const drawer: {
    props?: Record<string, unknown>;
    emit?: (...a: unknown[]) => void;
  } = {};
  const filterBar: {
    emit?: (...a: unknown[]) => void;
    props?: { filters: { search: string } };
  } = {};
  const shown = (name: string) =>
    vue.defineComponent({
      props: ["open", "counts", "measures", "filters", "measure", "canOpen"],
      emits: ["update:search", "change"],
      setup: (props, { emit }) => {
        if (name === "filters") {
          filterBar.emit = emit as never;
          filterBar.props = props as never;
        }
        return () =>
          vue.h(
            "div",
            { "data-stub": name, "data-can-open": props.canOpen },
            name === "tiles" ? JSON.stringify(props.counts) : "",
          );
      },
    });
  /* The page waits for its data, so it needs a boundary to render in. */
  const suspended = vue.defineComponent({
    render: () =>
      vue.h(vue.Suspense, null, { default: () => vue.h(component) }),
  });
  const root = mount(
    suspended,
    () => ({}),
    (app) => {
      kit(app);
      /* A button with a destination is a link, as the real one makes it. */
      app.component(
        "RhButton",
        vue.defineComponent({
          props: ["to"],
          setup:
            (props: { to?: string }, { slots }) =>
            () =>
              props.to
                ? vue.h("a", { href: props.to }, slots.default?.())
                : vue.h("button", slots.default?.()),
        }),
      );
      app.component(
        "RhPageHeader",
        vue.defineComponent({
          props: ["title", "description"],
          setup:
            (props, { slots }) =>
            () =>
              vue.h("header", [
                vue.h("h1", props.title),
                vue.h("p", props.description ?? ""),
                slots.actions?.() as never,
              ]),
        }),
      );
      app.component(
        "AppChanceState",
        vue.defineComponent({
          props: ["title"],
          setup:
            (props, { slots }) =>
            () =>
              vue.h("section", { "data-state": props.title }, [
                props.title,
                slots.default?.() as never,
              ]),
        }),
      );
      app.component("AppMeasureTiles", shown("tiles"));
      app.component("AppMeasureDone", shown("done"));
      app.component("AppMeasureFilters", shown("filters"));
      app.component(
        "AppMeasureDrawer",
        vue.defineComponent({
          props: ["open", "measure", "projectId", "domain"],
          emits: ["saved"],
          setup: (props, { emit }) => {
            drawer.props = props;
            drawer.emit = emit as never;
            return () => vue.h("aside");
          },
        }),
      );
      app.component("AppMeasureList", list);
      app.component(
        "AppMeasurePanel",
        vue.defineComponent({
          props: ["measure", "saving", "failures"],
          emits: ["status", "priority", "doneOn", "edit"],
          setup: (props, { emit }) => {
            panel.props = props;
            panel.emit = emit as never;
            return () => vue.h("article", { "data-panel": props.measure.id });
          },
        }),
      );
    },
  );
  await settle();
  return {
    root,
    route,
    replaced,
    land,
    toasts,
    patches,
    completed,
    panel,
    drawer,
    filterBar,
  };
}

const heading = (root: TestNode) =>
  findAll(root, (n) => n.tag === "h3").map(textOf);
const section = (root: TestNode, title: string) =>
  findAll(root, (n) => n.tag === "section").find((entry) =>
    textOf(entry).startsWith(title),
  )!;
const ticks = (from: TestNode) =>
  findAll(from, (n) => n.props.role === "checkbox");
const stop = { stopPropagation: () => {} };
const tick = (root: TestNode, title: string) => {
  const row = findAll(root, (n) => n.tag === "li").find((entry) =>
    textOf(entry).includes(title),
  )!;
  (ticks(row)[0]!.props.onClick as (e: unknown) => void)(stop);
};
beforeAll(warmMeasureView, 30_000);

describe("Meine Maßnahmen page", () => {
  it("lists what is still to do in groups, with the number of active ones in the header", async () => {
    const { root } = await setup();
    expect(heading(root)).toEqual([
      "In Arbeit 1",
      "Vorgeschlagen 1",
      "Offen 1",
    ]);
    expect(textOf(findAll(root, (n) => n.tag === "header")[0]!)).toContain(
      "3 aktiv · 1 erledigt in 90 Tagen",
    );
    expect(textOf(root)).toContain("3 Maßnahmen");
    expect(textOf(root)).not.toContain("Title kürzen");
  });

  it("shows the tiles and the filter bar once there are measures", async () => {
    const { root } = await setup();
    const stubs = findAll(root, (n) => "data-stub" in n.props).map(
      (n) => n.props["data-stub"],
    );
    expect(stubs).toEqual(["tiles", "filters"]);
  });

  it("keeps a ticked measure in its former group, ticked, and counts it in the footer", async () => {
    const { root, completed } = await setup();
    tick(root, "Fragen ergänzen");
    await settle();

    expect(completed).toEqual(["open"]);
    /* The row stays; the heading counts like the tile does. */
    expect(heading(root)).toEqual([
      "In Arbeit 1",
      "Vorgeschlagen 1",
      "Offen 0",
    ]);
    const open = section(root, "Offen");
    expect(ticks(open)[0]!.props["aria-checked"]).toBe(true);
    expect(textOf(root)).toContain("2 aktiv · 1 gerade erledigt");
  });

  it("reopens a ticked measure to Offen through its tick", async () => {
    const { root, patches } = await setup({
      measures: stored.map((item) =>
        item.id === "done" ? { ...item, status: "done" } : item,
      ),
      query: { status: "done" },
    });
    tick(root, "Title kürzen");
    await settle();
    expect(patches).toEqual([["done", { status: "planned" }]]);
  });

  it("shows the old value and says so when a save fails", async () => {
    const { root, toasts, panel } = await setup({
      patch: async () => {
        throw new Error("500");
      },
    });
    const before = textOf(root);
    panel.emit!("status", "in_progress");
    await settle();

    expect(toasts.error).toHaveBeenCalledWith(
      "Die Änderung konnte nicht gespeichert werden.",
    );
    expect(panel.props!.failures).toBe(1);
    expect(textOf(root)).toBe(before);
  });

  it("stores a priority and a day through the panel", async () => {
    const { panel, patches } = await setup();
    panel.emit!("priority", null);
    await settle();
    panel.emit!("doneOn", "2026-12-10");
    await settle();
    expect(patches).toEqual([
      ["wip", { priority: null }],
      ["wip", { doneOn: "2026-12-10" }],
    ]);
  });

  it("selects a measure from the address even where the status filter hides it", async () => {
    const { root, replaced, panel } = await setup({
      query: { measure: "done" },
    });
    expect(panel.props!.measure).toMatchObject({ id: "done" });
    expect(replaced).toEqual([{ query: { status: "all", measure: "done" } }]);
    expect(heading(root)).toContain("Erledigt 1");
  });

  it("does not touch the address for a measure the filter already shows", async () => {
    const { replaced, panel } = await setup({ query: { measure: "idea" } });
    expect(panel.props!.measure).toMatchObject({ id: "idea" });
    expect(replaced).toEqual([]);
  });

  it("filters from the address and offers a reset when nothing is left", async () => {
    const { root } = await setup({ query: { priority: "low" } });
    expect(textOf(root)).toContain("Keine Maßnahme passt zu diesen Filtern.");
    expect(textOf(root)).toContain("Filter zurücksetzen");
  });

  it("shows the empty board with two ways on", async () => {
    const { root } = await setup({ measures: [] });
    const empty = section(root, "Noch keine Maßnahmen.");
    expect(textOf(empty)).toContain("Maßnahme anlegen");
    const link = findAll(empty, (n) => n.tag === "a")[0]!;
    expect(link.props.href).toBe("/project/p1/serp-tracking/keywords");
    expect(textOf(link)).toBe("Keywords öffnen");
    expect(textOf(findAll(root, (n) => n.tag === "header")[0]!)).not.toContain(
      "aktiv",
    );
  });

  it("says when loading failed", async () => {
    const { root } = await setup({ failLoad: true });
    expect(textOf(root)).toContain(
      "Die Maßnahmen konnten nicht geladen werden.",
    );
    expect(textOf(root)).toContain("Erneut versuchen");
  });

  describe("changes in a row", () => {
    const gate = () => {
      let release = () => {};
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { hold, release };
    };

    it("sends the ticks of two measures side by side and a second tick of one only once", async () => {
      const { hold, release } = gate();
      const { root, completed } = await setup({ hold });
      tick(root, "Fragen ergänzen");
      tick(root, "Hauptinhalt ausbauen");
      tick(root, "Fragen ergänzen");
      release();
      await settle();
      expect(completed.sort()).toEqual(["open", "wip"]);
    });

    it("sends the changes of one measure one after the other, none dropped", async () => {
      const { hold, release } = gate();
      const { panel, patches } = await setup({ hold });
      panel.emit!("status", "planned");
      panel.emit!("priority", "low");
      panel.emit!("doneOn", "2026-12-10");
      await vue.nextTick();
      expect(panel.props!.saving).toBe(true);
      release();
      await settle();
      expect(patches).toEqual([
        ["wip", { status: "planned" }],
        ["wip", { priority: "low" }],
        ["wip", { doneOn: "2026-12-10" }],
      ]);
      expect(panel.props!.saving).toBe(false);
    });
  });

  describe("the measure in the detail", () => {
    const two = [
      measure({ id: "a", title: "Hoch", priority: "high" }),
      measure({ id: "b", title: "Mittel", priority: "medium" }),
    ];

    it("is the first row shown, not the first of the sort", async () => {
      const { panel } = await setup({
        measures: [
          measure({ id: "plan", title: "Hoch", priority: "high" }),
          measure({
            id: "wip",
            title: "Arbeit",
            status: "in_progress",
            priority: "low",
          }),
        ],
      });
      expect(panel.props!.measure).toMatchObject({ id: "wip" });
    });

    it("stays the same measure when its change moves it in the list", async () => {
      const { panel } = await setup({ measures: two });
      expect(panel.props!.measure).toMatchObject({ id: "a" });
      panel.emit!("priority", "low");
      await settle();
      expect(panel.props!.measure).toMatchObject({ id: "a", priority: "low" });
    });

    it("is written into the address when a row is picked", async () => {
      const { root, replaced } = await setup({ measures: two });
      const select = findAll(
        root,
        (n) => n.tag === "button" && textOf(n) === "Mittel",
      )[0]!;
      (select.props.onClick as () => void)();
      await settle();
      expect(replaced.at(-1)).toEqual({ query: { measure: "b" } });
    });

    it("is not selected again from the address when the list grows", async () => {
      const { panel, drawer, replaced } = await setup({
        measures: two,
        query: { measure: "b" },
      });
      expect(panel.props!.measure).toMatchObject({ id: "b" });

      drawer.emit!("saved", {
        measure: measure({ id: "c", title: "Neu" }),
        created: true,
      });
      await settle();
      expect(panel.props!.measure).toMatchObject({ id: "c" });
      expect(replaced.at(-1)).toEqual({ query: { measure: "c" } });
    });

    it("keeps the filter when a measure is edited, and widens it for a new one", async () => {
      const { drawer, replaced, panel } = await setup({
        query: { status: "done", measure: "done" },
      });
      drawer.emit!("saved", {
        measure: { ...stored[3]!, title: "Title gekürzt" },
        created: false,
      });
      await settle();
      expect(replaced).toEqual([]);
      expect(panel.props!.measure).toMatchObject({ title: "Title gekürzt" });

      drawer.emit!("saved", {
        measure: measure({ id: "fresh", title: "Neu" }),
        created: true,
      });
      await settle();
      expect(replaced.at(-1)).toEqual({
        query: { status: "all", measure: "fresh" },
      });
    });
  });

  it("forgets a just ticked measure when the search changes", async () => {
    const { root, filterBar } = await setup();
    tick(root, "Fragen ergänzen");
    await settle();
    expect(textOf(root)).toContain("1 gerade erledigt");

    filterBar.emit!("update:search", "xyz");
    await settle();
    expect(textOf(root)).toContain("Keine Maßnahme passt zu diesen Filtern.");
    expect(textOf(root)).not.toContain("Fragen ergänzen");
  });

  it("keeps a measure created during a search in the detail", async () => {
    const { filterBar, drawer, panel } = await setup();
    filterBar.emit!("update:search", "zzz");
    await settle();
    drawer.emit!("saved", {
      measure: measure({ id: "fresh", title: "Neu" }),
      created: true,
    });
    await settle();
    expect(panel.props!.measure).toMatchObject({ id: "fresh" });
  });

  it("has one button to create in the empty board and nothing to open under Erledigt", async () => {
    const { root } = await setup({ measures: [] });
    const creates = findAll(
      root,
      (n) => n.tag === "button" && textOf(n) === "Maßnahme anlegen",
    );
    expect(creates).toHaveLength(1);
    const tiles = findAll(root, (n) => n.props["data-stub"] === "tiles")[0]!;
    expect(tiles.props["data-can-open"]).toBe(false);

    const filled = await setup();
    expect(
      findAll(filled.root, (n) => n.props["data-stub"] === "tiles")[0]!.props[
        "data-can-open"
      ],
    ).toBe(true);
  });

  describe("the address and the detail", () => {
    const two = [
      measure({ id: "a", title: "Hoch", priority: "high" }),
      measure({ id: "b", title: "Mittel", priority: "medium" }),
    ];
    const select = (root: TestNode, title: string) =>
      (
        findAll(root, (n) => n.tag === "button" && textOf(n) === title)[0]!
          .props.onClick as () => void
      )();
    const backShown = (root: TestNode) =>
      findAll(
        root,
        (n) =>
          n.tag === "button" && textOf(n) === germanT("measures.list.back"),
      ).length > 0;

    it("keeps a measure created while the address still names another one", async () => {
      const { route, replaced, land, drawer, panel } = await setup({
        query: { measure: "done" },
        deferNavigation: true,
      });
      expect(panel.props!.measure).toMatchObject({ id: "done" });
      const started = replaced.length;

      drawer.emit!("saved", {
        measure: measure({ id: "fresh", title: "Neu" }),
        created: true,
      });
      await settle();
      expect(panel.props!.measure).toMatchObject({ id: "fresh" });
      expect(replaced.slice(started)).toEqual([
        { query: { measure: "fresh" } },
      ]);

      land(0);
      land(0);
      await settle();
      expect(route.query).toEqual({ measure: "fresh" });
      expect(panel.props!.measure).toMatchObject({ id: "fresh" });
    });

    it("ignores an older own navigation that lands while a newer one is on its way", async () => {
      const { root, route, land, panel } = await setup({
        measures: two,
        deferNavigation: true,
      });
      select(root, "Hoch");
      select(root, "Mittel");
      await settle();
      land(0);
      await settle();
      expect(route.query).toEqual({ measure: "a" });
      expect(panel.props!.measure).toMatchObject({ id: "b" });
      land(0);
      await settle();
      expect(panel.props!.measure).toMatchObject({ id: "b" });
    });

    it("drops the measure from the address when searching, once, and keeps the search", async () => {
      const { filterBar, replaced, route } = await setup({
        query: { measure: "idea" },
      });
      filterBar.emit!("update:search", "Fra");
      await settle();
      expect(replaced).toEqual([{ query: {} }]);
      expect(route.query).toEqual({});
      expect(filterBar.props!.filters.search).toBe("Fra");

      filterBar.emit!("update:search", "Frag");
      await settle();
      expect(replaced).toHaveLength(1);
    });

    it("closes the detail and starts the list over when the address loses its measure from outside", async () => {
      const { root, route, filterBar, panel } = await setup();
      filterBar.emit!("update:search", "Fragen");
      await settle();
      select(root, "Fragen ergänzen");
      await settle();
      expect(route.query).toEqual({ measure: "open" });
      expect(backShown(root)).toBe(true);

      route.query = {};
      await settle();
      expect(backShown(root)).toBe(false);
      expect(filterBar.props!.filters.search).toBe("");
      expect(panel.props!.measure).toMatchObject({ id: "wip" });
    });

    it("keeps the search when the page itself changes the filters", async () => {
      const { root, filterBar } = await setup();
      filterBar.emit!("update:search", "Fragen");
      await settle();
      select(root, "Fragen ergänzen");
      await settle();

      filterBar.emit!("change", { status: "all" });
      await settle();
      expect(filterBar.props!.filters.search).toBe("Fragen");
    });
  });
});
