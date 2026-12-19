/* The scroll hint of the wide tables: shown and focusable only while columns
   are out of sight. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as format from "~~/shared/utils/detail-format";
import { germanT } from "../../test/locale-t";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";

type Box = {
  scrollWidth: number;
  clientWidth: number;
  firstElementChild: object;
};

async function setup() {
  const hooks: Record<string, () => void> = {};
  const observed: unknown[] = [];
  let resize = () => {};
  let disconnected = false;
  const hook = (name: string) => (callback: () => void) => {
    hooks[name] = callback;
  };
  const component = (await loadSfc("app/components/app/TableScroll.vue", {
    modules: { "~~/shared/utils/detail-format": format },
    globals: {
      /* A deep ref would wrap the fake element, which it never does to a
         real one. */
      ref: vue.shallowRef,
      onMounted: hook("mounted"),
      onUpdated: hook("updated"),
      onBeforeUnmount: hook("unmount"),
      ResizeObserver: class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe(element: unknown) {
          observed.push(element);
        }
        disconnect() {
          disconnected = true;
        }
      },
    },
  })) as unknown as {
    setup: (
      props: object,
      context: object,
    ) => {
      box: { value: Box | null };
      overflowing: { value: boolean };
    };
  };
  const state = component.setup({ label: "Tabelle" }, { expose: () => {} });
  const table = {};
  const box: Box = {
    scrollWidth: 744,
    clientWidth: 744,
    firstElementChild: table,
  };
  state.box.value = box;
  hooks.mounted!();
  return {
    state,
    box,
    table,
    hooks,
    observed,
    resize: () => resize(),
    disconnected: () => disconnected,
  };
}

describe("TableScroll", () => {
  it("shows no hint while the table fits", async () => {
    const { state } = await setup();

    expect(state.overflowing.value).toBe(false);
  });

  it("measures again on resize and after a change of rows or view", async () => {
    const { state, box, table, hooks, observed, resize, disconnected } =
      await setup();
    expect(observed[1]).toBe(table);
    expect(observed).toHaveLength(2);

    box.scrollWidth = 1241;
    resize();
    expect(state.overflowing.value).toBe(true);

    box.scrollWidth = 744;
    hooks.updated!();
    expect(state.overflowing.value).toBe(false);

    hooks.unmount!();
    expect(disconnected()).toBe(true);
  });

  it("is a named, focusable region only on overflow", async () => {
    const render = async (overflowing: boolean) => {
      const component = await loadSfc("app/components/app/TableScroll.vue", {
        modules: { "~~/shared/utils/detail-format": format },
        globals: {
          ref: (value: unknown) =>
            vue.ref(value === false ? overflowing : value),
          onMounted: () => {},
          onUpdated: () => {},
          onBeforeUnmount: () => {},
        },
        render: true,
      });
      const app = vue.createSSRApp(component, { label: "Treiber" });
      app.config.globalProperties.$t = germanT as never;
      return renderToString(app);
    };
    const wide = await render(true);
    const fitting = await render(false);

    for (const part of [
      'role="region"',
      'tabindex="0"',
      'aria-label="Treiber"',
    ]) {
      expect(wide).toContain(part);
      expect(fitting).not.toContain(part);
    }
  });
});

describe("the wide detail tables", () => {
  const read = (name: string) =>
    readFileSync(`app/components/app/${name}.vue`, "utf8");

  it.each(["DayDetailDrivers", "GroupMemberTable", "SerpGroupKeywordTable"])(
    "%s scrolls inside the shared wrapper",
    (name) => {
      expect(read(name)).toContain("<AppTableScroll");
    },
  );

  it.each([
    "GroupMemberTable",
    "PageDetailQueries",
    "PageDetailTrackedKeywords",
    "KeywordDetailHistoricalPages",
    "AuditPageTable",
  ])("%s cuts names only when the row is full", (name) => {
    const table = read(name);

    expect(table).toContain("w-full max-w-0 min-w-[150px]");
    expect(table).not.toMatch(/max-w-\[\d+px\] truncate/);
  });

  it("pins the SERP group's action column, header and cells", () => {
    const table = read("SerpGroupKeywordTable");

    expect(table).toContain("!sticky !bg-surface");
    expect(table).toContain("sticky bg-surface");
    expect(table).toContain("right-0 z-10");
    expect(table).toContain('<th :class="PINNED_HEAD_CLASS">');
    expect(table).toContain('<td :class="PINNED_CELL_CLASS">');
    /* It stays the last column. */
    expect(table.indexOf('<th :class="PINNED_HEAD_CLASS">')).toBe(
      table.lastIndexOf("<th"),
    );
    expect(table.indexOf('<td :class="PINNED_CELL_CLASS">')).toBe(
      table.lastIndexOf("<td"),
    );
  });
});
