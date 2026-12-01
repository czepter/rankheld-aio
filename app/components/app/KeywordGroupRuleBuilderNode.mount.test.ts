/*
 * Mounts the real rule builder with the real Input component. The project has
 * no DOM library for tests, so both files are compiled here and rendered with
 * a Vue renderer over plain objects. `v-model` on the <input> is Vue's own
 * directive, which is what decides what the field shows.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as vueuse from "@vueuse/core";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import { compileScript, parse } from "vue/compiler-sfc";
import * as pageMatch from "../../../shared/utils/page-group-match";
import { germanT } from "../../test/locale-t";

function loadComponent(path: string, modules: Record<string, unknown>) {
  const file = resolve(import.meta.dirname, path);
  const { descriptor } = parse(readFileSync(file, "utf8"), { filename: file });
  const { content } = compileScript(descriptor, {
    id: path,
    inlineTemplate: true,
  });
  const { outputText } = ts.transpileModule(content, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const exports: { default?: vue.Component } = {};
  const load = (id: string) => {
    if (id in modules) return modules[id];
    throw new Error(`unexpected import in ${path}: ${id}`);
  };
  /* `ref` and `computed` are auto-imported by Nuxt. */
  new Function("require", "exports", "ref", "computed", outputText)(
    load,
    exports,
    vue.ref,
    vue.computed,
  );
  return exports.default!;
}

type FakeNode = {
  tag: string;
  value: string;
  props: Record<string, unknown>;
  children: FakeNode[];
  parent: FakeNode | null;
  listeners: Record<string, Array<(event: { target: FakeNode }) => void>>;
  addEventListener: (
    name: string,
    listener: (event: { target: FakeNode }) => void,
  ) => void;
  getRootNode: () => object;
};

function fakeNode(tag: string): FakeNode {
  const node: FakeNode = {
    tag,
    value: "",
    props: {},
    children: [],
    parent: null,
    listeners: {},
    addEventListener(name, listener) {
      (node.listeners[name] ??= []).push(listener);
    },
    getRootNode: () => ({}),
  };
  return node;
}

function detach(child: FakeNode) {
  const siblings = child.parent?.children;
  if (siblings) siblings.splice(siblings.indexOf(child), 1);
  child.parent = null;
}

const renderer = vue.createRenderer<FakeNode, FakeNode>({
  createElement: (tag) => fakeNode(tag),
  createText: () => fakeNode("#text"),
  createComment: () => fakeNode("#comment"),
  setText: () => {},
  setElementText: () => {},
  insert(child, parent, anchor) {
    detach(child);
    const index = anchor ? parent.children.indexOf(anchor) : -1;
    if (index < 0) parent.children.push(child);
    else parent.children.splice(index, 0, child);
    child.parent = parent;
  },
  remove: detach,
  parentNode: (node) => node.parent,
  nextSibling: (node) =>
    node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  patchProp(element, key, _previous, next) {
    /* As in the browser, a value attribute writes the field's value. */
    if (key === "value") element.value = String(next ?? "");
    else element.props[key] = next;
  },
});

const findInputs = (node: FakeNode): FakeNode[] => [
  ...(node.tag === "input" && node.props["data-slot"] === "input"
    ? [node]
    : []),
  ...node.children.flatMap(findInputs),
];

const Input = loadComponent("../ui/input/Input.vue", {
  vue,
  "@vueuse/core": vueuse,
});
const RuleBuilderNode = loadComponent("./KeywordGroupRuleBuilderNode.vue", {
  vue,
  "~/components/ui/input": { Input },
  "~~/shared/utils/page-group-match": pageMatch,
});

describe("the rule term field", () => {
  beforeEach(() => {
    /* The v-model directive checks the field's root for the focus. */
    for (const name of ["Document", "ShadowRoot"]) {
      vi.stubGlobal(
        name,
        class {
          readonly activeElement = null;
        },
      );
    }
  });
  afterEach(() => vi.unstubAllGlobals());

  function mount(term: string) {
    const node = vue.reactive({
      kind: "rule" as const,
      id: "rule-1",
      mode: "contains" as const,
      term,
      not: false,
    });
    const setRuleTerm = vi.fn((_path: number[], next: string) => {
      node.term = next;
    });
    const app = renderer.createApp({
      render: () =>
        vue.h(RuleBuilderNode, {
          node,
          path: [0],
          depth: 1,
          simpleMode: true,
          canDelete: false,
          actions: { setRuleTerm },
        }),
    });
    /* `cn` is a global property in the app; Nuxt types it as read-only. */
    Object.assign(app.config.globalProperties, {
      cn: (...classes: unknown[]) => classes.filter(Boolean).join(" "),
      $t: germanT,
    });
    /* Selects and icons play no part here. */
    for (const name of [
      "Select",
      "SelectTrigger",
      "SelectValue",
      "SelectContent",
      "SelectItem",
      "Button",
      "Icon",
      "AppRuleJoinSeparator",
    ]) {
      app.component(name, { render: () => null });
    }
    const root = fakeNode("root");
    app.mount(root);
    const inputs = findInputs(root);
    expect(inputs).toHaveLength(1);

    return { node, setRuleTerm, field: inputs[0]! };
  }

  it("shows the term the rule already has", () => {
    expect(mount("tool").field.value).toBe("tool");
  });

  it("writes typing back to the rule and keeps showing it", async () => {
    const { node, setRuleTerm, field } = mount("tool");

    field.value = "tools";
    for (const listener of field.listeners.input ?? []) {
      listener({ target: field });
    }
    await vue.nextTick();
    await vue.nextTick();

    expect(setRuleTerm).toHaveBeenLastCalledWith([0], "tools");
    expect(node.term).toBe("tools");
    expect(field.value).toBe("tools");
  });

  it("follows a term that changes from outside", async () => {
    const { node, field } = mount("");

    node.term = "jena";
    await vue.nextTick();
    await vue.nextTick();

    expect(field.value).toBe("jena");
  });
});
