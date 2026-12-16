import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import {
  findAll,
  mount,
  settle,
  textOf,
  typeInto,
  vModelText,
  type TestNode,
} from "../../test/mount";
import { germanT } from "../../test/locale-t";

async function render(
  initial: string[],
  suggestions: string[],
  max?: number,
  extra: Record<string, unknown> = {},
) {
  const vShow = { beforeMount() {}, updated() {} };
  const field = await loadSfc("app/components/app/MeasureTokenField.vue", {
    modules: { vue: { ...vue, vModelText, vShow } },
    globals: {
      ref: vue.ref,
      computed: vue.computed,
      nextTick: vue.nextTick,
      useI18n: () => ({ t: germanT }),
    },
    render: true,
  });
  const state = { values: initial };
  const draw = () =>
    mount(
      field,
      () => ({
        id: "f",
        label: "Keywords",
        placeholder: "Suchen",
        suggestions,
        max,
        ...extra,
        modelValue: state.values,
        "onUpdate:modelValue": (next: string[]) => {
          state.values = next;
        },
      }),
      (app) => {
        (
          app as never as { component: (n: string, c: unknown) => void }
        ).component("Icon", { render: () => null });
      },
    );
  const tree = draw();
  await settle();
  return { tree, state };
}

const input = (tree: TestNode) => findAll(tree, (n) => n.tag === "input")[0]!;
const options = (tree: TestNode) =>
  findAll(tree, (n) => n.props.role === "option");

/** Sends a key to every keydown handler of the field, like the browser does. */
function key(tree: TestNode, name: string) {
  const calls = { prevented: 0, stopped: 0 };
  const event = {
    key: name,
    preventDefault: () => calls.prevented++,
    stopPropagation: () => calls.stopped++,
  };
  const handlers = [input(tree).props.onKeydown].flat() as ((
    e: unknown,
  ) => void)[];
  for (const handler of handlers) handler(event);
  return calls;
}

describe("MeasureTokenField", () => {
  it("suggests known values that match and are not taken yet", async () => {
    const { tree } = await render(
      ["fotograf jena"],
      ["fotograf jena", "fotograf weimar", "hochzeit"],
    );
    typeInto(input(tree), "foto");
    await settle();
    expect(options(tree).map(textOf)).toEqual([
      "fotograf weimar",
      "„foto“ hinzufügen",
    ]);
  });

  it("adds a suggestion on click and a free entry as typed, commas included", async () => {
    const { tree, state } = await render([], ["fotograf weimar"]);
    typeInto(input(tree), "weimar");
    await settle();
    (options(tree)[0]!.props.onMousedown as (e: unknown) => void)({
      preventDefault: () => {},
    });
    expect(state.values).toEqual(["fotograf weimar"]);

    const second = await render([], []);
    typeInto(input(second.tree), "https://a.de/x,y/");
    await settle();
    (input(second.tree).props.onBlur as () => void)();
    expect(second.state.values).toEqual(["https://a.de/x,y/"]);
  });

  it("never adds a value twice, ignoring case", async () => {
    const { tree, state } = await render(["Hochzeit"], []);
    typeInto(input(tree), "hochzeit");
    await settle();
    (input(tree).props.onBlur as () => void)();
    expect(state.values).toEqual(["Hochzeit"]);
  });

  it("removes a value with a named button", async () => {
    const { tree, state } = await render(["a", "b"], []);
    const remove = findAll(tree, (n) => n.tag === "button")[0]!;
    expect(remove.props["aria-label"]).toBe("a entfernen");
    (remove.props.onClick as () => void)();
    expect(state.values).toEqual(["b"]);
  });

  it("stops at the maximum", async () => {
    const { tree } = await render(["a", "b"], ["c"], 2);
    expect(input(tree).props.disabled).toBe(true);
  });

  describe("pages shown as paths", () => {
    const url = "https://a.de/galerie/";
    const path = (value: string) => value.replace("https://a.de", "");
    const resolve = (typed: string) =>
      typed.startsWith("/") ? `https://a.de${typed}` : typed;

    it("takes a typed path for the page that shows it, on Enter and on leaving", async () => {
      const first = await render([], [url], undefined, {
        format: path,
        resolve,
      });
      typeInto(input(first.tree), "/galerie/");
      await settle();
      expect(options(first.tree).map(textOf)).toEqual(["/galerie/"]);
      key(first.tree, "Enter");
      expect(first.state.values).toEqual([url]);

      const second = await render([], [url], undefined, {
        format: path,
        resolve,
      });
      typeInto(input(second.tree), "/Galerie/");
      await settle();
      (input(second.tree).props.onBlur as () => void)();
      expect(second.state.values).toEqual([url]);
    });

    it("takes a typed slash for the home page shown with its host", async () => {
      const home = "https://a.de/";
      const { tree, state } = await render([], [home], undefined, {
        format: (value: string) => (value === home ? "a.de/" : path(value)),
        resolve,
      });
      typeInto(input(tree), "/");
      await settle();
      expect(options(tree).map(textOf)).toEqual(["a.de/"]);
      key(tree, "Enter");
      expect(state.values).toEqual([home]);
    });

    it("reads a free path against the domain and offers it under its path", async () => {
      const { tree, state } = await render([], [url], undefined, {
        format: path,
        resolve,
      });
      typeInto(input(tree), "/preise/");
      await settle();
      expect(options(tree).map(textOf)).toEqual(["„/preise/“ hinzufügen"]);
      (input(tree).props.onBlur as () => void)();
      expect(state.values).toEqual(["https://a.de/preise/"]);
    });
  });

  describe("the key Escape", () => {
    beforeEach(() => {
      vi.stubGlobal("document", {
        getElementById: () => ({ scrollIntoView: () => {} }),
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("closes an open list and keeps the key from the drawer", async () => {
      const { tree } = await render([], ["fotograf weimar"]);
      (input(tree).props.onFocus as () => void)();
      typeInto(input(tree), "foto");
      await settle();
      expect(input(tree).props["aria-expanded"]).toBe(true);

      const calls = key(tree, "Escape");
      await settle();
      expect(calls).toEqual({ prevented: 1, stopped: 1 });
      expect(input(tree).props["aria-expanded"]).toBe(false);
    });

    it("does not let Enter add the option that was highlighted before", async () => {
      const { tree, state } = await render([], ["fotograf weimar"]);
      (input(tree).props.onFocus as () => void)();
      typeInto(input(tree), "foto");
      await settle();
      key(tree, "ArrowDown");
      await settle();
      expect(options(tree)[0]!.props["aria-selected"]).toBe(true);

      key(tree, "Escape");
      await settle();
      key(tree, "Enter");
      await settle();
      expect(state.values).toEqual(["foto"]);
    });

    it("brings the list back with an arrow key, without an option chosen", async () => {
      const { tree } = await render([], ["fotograf weimar"]);
      (input(tree).props.onFocus as () => void)();
      typeInto(input(tree), "foto");
      await settle();
      key(tree, "ArrowDown");
      key(tree, "Escape");
      await settle();
      expect(input(tree).props["aria-expanded"]).toBe(false);
      key(tree, "ArrowDown");
      await settle();
      expect(input(tree).props["aria-expanded"]).toBe(true);
    });

    it("lands on the last option with ArrowUp from no selection", async () => {
      const { tree } = await render([], ["foto a", "foto b", "foto c"]);
      (input(tree).props.onFocus as () => void)();
      typeInto(input(tree), "foto");
      await settle();
      key(tree, "ArrowUp");
      await settle();
      expect(options(tree).map((o) => o.props["aria-selected"])).toEqual([
        false,
        false,
        false,
        true,
      ]);
    });

    it("lets the key through when no list is open", async () => {
      const { tree } = await render([], ["fotograf weimar"]);
      expect(key(tree, "Escape")).toEqual({ prevented: 0, stopped: 0 });
    });
  });

  it("scrolls the option of the arrow keys into view", async () => {
    const scrolled: string[] = [];
    vi.stubGlobal("document", {
      getElementById: (id: string) => ({
        scrollIntoView: () => scrolled.push(id),
      }),
    });
    try {
      const { tree } = await render(
        [],
        Array.from({ length: 9 }, (_, i) => `keyword ${i}`),
      );
      (input(tree).props.onFocus as () => void)();
      typeInto(input(tree), "keyword");
      await settle();
      key(tree, "ArrowDown");
      await settle();
      key(tree, "ArrowDown");
      await settle();
      expect(scrolled).toEqual(["f-option-0", "f-option-1"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
