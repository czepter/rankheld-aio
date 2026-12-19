/*
 * The API key section of the MCP account page. The project has no DOM library
 * for tests, so the two components are compiled here and rendered with a Vue
 * renderer over plain objects, with the surrounding UI kit stubbed.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import { compileScript, parse } from "vue/compiler-sfc";
import ts from "typescript";

import { germanT } from "../test/locale-t";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as apiKeyUtils from "../utils/mcp-api-keys";

const NOW = new Date("2026-07-01T12:00:00.000Z");
const SECRET = `rh_7Kd2${"x".repeat(39)}`;

type Node = {
  tag: string;
  text: string;
  value: string;
  _value?: unknown;
  checked?: boolean;
  props: Record<string, unknown>;
  children: Node[];
  parent: Node | null;
  listeners: Record<string, Array<(event: { target: Node }) => void>>;
  addEventListener: (
    name: string,
    listener: (event: { target: Node }) => void,
  ) => void;
};

function node(tag: string, text = ""): Node {
  const created: Node = {
    tag,
    text,
    value: "",
    props: {},
    children: [],
    parent: null,
    listeners: {},
    addEventListener(name, listener) {
      (created.listeners[name] ??= []).push(listener);
    },
  };
  return created;
}

function detach(child: Node) {
  const siblings = child.parent?.children;
  if (siblings) siblings.splice(siblings.indexOf(child), 1);
  child.parent = null;
}

const renderer = vue.createRenderer<Node, Node>({
  createElement: (tag) => node(tag),
  createText: (text) => node("#text", text),
  createComment: () => node("#comment"),
  setText: (target, text) => {
    target.text = text;
  },
  setElementText: (target, text) => {
    target.children = [];
    const child = node("#text", text);
    child.parent = target;
    target.children.push(child);
  },
  insert(child, parent, anchor) {
    detach(child);
    const index = anchor ? parent.children.indexOf(anchor) : -1;
    if (index < 0) parent.children.push(child);
    else parent.children.splice(index, 0, child);
    child.parent = parent;
  },
  remove: detach,
  parentNode: (target) => target.parent,
  nextSibling: (target) =>
    target.parent?.children[target.parent.children.indexOf(target) + 1] ?? null,
  patchProp(element, key, _previous, next) {
    if (key === "value") {
      element._value = next;
      element.value = String(next ?? "");
    } else element.props[key] = next;
  },
});

const all = (root: Node, match: (n: Node) => boolean): Node[] => [
  ...(match(root) ? [root] : []),
  ...root.children.flatMap((child) => all(child, match)),
];
const textOf = (root: Node): string =>
  (root.text + root.children.map(textOf).join("")).replace(/\s+/g, " ").trim();
const byTag = (root: Node, tag: string) => all(root, (n) => n.tag === tag);
const button = (root: Node, label: string) => {
  const found = byTag(root, "button").find((n) => textOf(n) === label);
  if (!found) throw new Error(`no button "${label}"`);
  return found;
};

/* Runs a listener the component put on an element. */
const fire = (target: Node, listener: string, ...args: unknown[]) =>
  (target.props[listener] as (...given: unknown[]) => void)(...args);

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await vue.nextTick();
};

function loadComponent(path: string, globals: Record<string, unknown>) {
  const { descriptor } = parse(readFileSync(path, "utf8"), { filename: path });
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
  const modules: Record<string, unknown> = {
    vue,
    "~~/shared/utils/detail-format": detailFormat,
    "~/utils/mcp-api-keys": apiKeyUtils,
  };
  const exports: { default?: vue.Component } = {};
  const scope = {
    require: (id: string) => {
      if (id in modules) return modules[id];
      throw new Error(`unexpected import in ${path}: ${id}`);
    },
    exports,
    ref: vue.ref,
    computed: vue.computed,
    watch: vue.watch,
    nextTick: vue.nextTick,
    ...globals,
  };
  new Function(...Object.keys(scope), outputText)(...Object.values(scope));
  return exports.default!;
}

const passthrough = (tag: string) =>
  vue.defineComponent({
    inheritAttrs: false,
    setup:
      (_, { slots, attrs }) =>
      () =>
        vue.h(tag, { ...attrs }, slots.default?.()),
  });

function mount(
  component: vue.Component,
  props: Record<string, unknown> = {},
  stubs: Record<string, vue.Component> = {},
) {
  const app = renderer.createApp({ render: () => vue.h(component, props) });
  Object.assign(app.config.globalProperties, { $t: germanT });
  const kit: Record<string, vue.Component> = {
    Button: passthrough("button"),
    Input: passthrough("input"),
    ...Object.fromEntries(
      [
        "AppTableScroll",
        "AppMcpApiKeyCreateDialog",
        "Card",
        "CardContent",
        "CardHeader",
        "CardTitle",
        "Dialog",
        "DialogContent",
        "DialogDescription",
        "DialogFooter",
        "DialogHeader",
        "DialogTitle",
        "Icon",
        "Popover",
        "PopoverContent",
        "PopoverTrigger",
        "RhChip",
        "Select",
        "SelectContent",
        "SelectItem",
        "SelectTrigger",
        "SelectValue",
        "Spinner",
      ].map((name) => [name, passthrough(name)]),
    ),
    ...stubs,
  };
  for (const [name, stub] of Object.entries(kit)) app.component(name, stub);
  const root = node("root");
  app.mount(root);
  return root;
}

const toast = { success: vi.fn(), error: vi.fn() };
const nuxt = {
  useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
  useNuxtApp: () => ({ $toast: toast }),
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  toast.success.mockClear();
  toast.error.mockClear();
});
afterEach(() => vi.useRealTimers());

const OPTIONS = {
  scopes: [
    { scope: "rankheld:project:read", paid: false },
    { scope: "rankheld:analysis:read", paid: false },
    { scope: "rankheld:annotation:write", paid: false },
    { scope: "rankheld:keyword:write", paid: true },
  ],
  projects: [{ cuid: "p1", name: "One", rootUrl: "https://one.example" }],
  defaultExpiryDays: 90,
  maxExpiryDays: 365,
  maxNameLength: 100,
};

describe("create API key dialog", () => {
  async function openDialog(
    post: () => Promise<unknown> = async () => ({ key: SECRET }),
  ) {
    const $fetch = vi.fn(async (url: string, _request?: unknown) =>
      url.endsWith("/options") ? OPTIONS : post(),
    );
    let dialogAttrs: Record<string, unknown> = {};
    let content: Record<string, unknown> = {};
    const requestOpen = async (next: boolean) => {
      (dialogAttrs["onUpdate:open"] as (given: boolean) => void)(next);
      await flush();
    };
    const component = loadComponent(
      "app/components/app/McpApiKeyCreateDialog.vue",
      { ...nuxt, $fetch },
    );
    const created = vi.fn();
    const root = mount(
      component,
      { onCreated: created },
      {
        /* Keeps its content after closing, as during the fade-out. */
        Dialog: vue.defineComponent({
          inheritAttrs: false,
          setup:
            (_, { slots, attrs }) =>
            () => {
              dialogAttrs = { ...attrs };
              return slots.default?.();
            },
        }),
        DialogTrigger: passthrough("DialogTrigger"),
        DialogContent: vue.defineComponent({
          inheritAttrs: false,
          setup:
            (_, { slots, attrs }) =>
            () => {
              content = attrs;
              return vue.h("div", slots.default?.());
            },
        }),
      },
    );
    await requestOpen(true);

    const checkboxes = () =>
      byTag(root, "input").filter((n) => n.props.type === "checkbox");
    const typeName = async (value: string) => {
      fire(byTag(root, "input")[0]!, "onUpdate:modelValue", value);
      await flush();
    };
    const submit = async () => {
      fire(byTag(root, "form")[0]!, "onSubmit", { preventDefault() {} });
      await flush();
    };
    const clickOutside = () => {
      const event = { preventDefault: vi.fn() };
      (content.onInteractOutside as (given: typeof event) => void)(event);
      return event.preventDefault.mock.calls.length > 0;
    };
    return {
      root,
      isOpen: () => dialogAttrs.open,
      $fetch,
      created,
      checkboxes,
      typeName,
      submit,
      clickOutside,
      requestOpen,
    };
  }

  const secretShown = (root: Node) =>
    all(root, (n) => n.props["model-value"] === SECRET).length > 0;

  it("preselects the read scopes, marks the paid one and sends them", async () => {
    const dialog = await openDialog();

    expect(dialog.checkboxes().map((n) => n.checked)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    const paid = byTag(dialog.root, "label").filter((label) =>
      textOf(label).includes("kostenpflichtig"),
    );
    expect(paid.map(textOf)).toEqual(["keyword:writekostenpflichtig"]);

    await dialog.submit();
    expect(dialog.$fetch).toHaveBeenCalledTimes(1);

    await dialog.typeName(" Bericht ");
    await dialog.submit();
    expect(dialog.$fetch).toHaveBeenLastCalledWith("/api/account/mcp/keys", {
      method: "POST",
      body: {
        name: "Bericht",
        scopes: ["rankheld:project:read", "rankheld:analysis:read"],
        projects: "all",
        expiresInDays: 90,
      },
    });
    expect(dialog.created).toHaveBeenCalledOnce();
  });

  it("keeps the key through an outside click and drops it on Fertig", async () => {
    const dialog = await openDialog();
    expect(dialog.clickOutside()).toBe(false);

    await dialog.typeName("Bericht");
    await dialog.submit();

    expect(textOf(dialog.root)).toContain(
      "Der Schlüssel wird nur jetzt angezeigt.",
    );
    expect(secretShown(dialog.root)).toBe(true);
    expect(dialog.clickOutside()).toBe(true);

    fire(button(dialog.root, "Fertig"), "onClick");
    await flush();
    expect(dialog.isOpen()).toBe(false);
    expect(secretShown(dialog.root)).toBe(false);

    await dialog.requestOpen(true);
    expect(secretShown(dialog.root)).toBe(false);
    expect(byTag(dialog.root, "form")).toHaveLength(1);
  });

  it("drops the key when the dialog is closed any other way", async () => {
    const dialog = await openDialog();
    await dialog.typeName("Bericht");
    await dialog.submit();

    await dialog.requestOpen(false);

    expect(secretShown(dialog.root)).toBe(false);
  });

  it("does not close while the key is on its way", async () => {
    let answer: (value: unknown) => void = () => {};
    const dialog = await openDialog(
      () => new Promise((resolve) => (answer = resolve)),
    );
    await dialog.typeName("Bericht");
    await dialog.submit();

    await dialog.requestOpen(false);
    expect(dialog.isOpen()).toBe(true);

    answer({ key: SECRET });
    await flush();
    expect(secretShown(dialog.root)).toBe(true);
  });

  it("says when creating failed and stays on the form", async () => {
    const dialog = await openDialog(async () => {
      throw new Error("500");
    });
    await dialog.typeName("Bericht");
    await dialog.submit();

    expect(textOf(dialog.root)).toContain(
      "Schlüssel konnte nicht erstellt werden.",
    );
    expect(byTag(dialog.root, "form")).toHaveLength(1);
  });
});

const key = (patch: Record<string, unknown>) => ({
  id: "k1",
  name: "Wochenbericht",
  keyHint: "7Kd2",
  scopes: ["rankheld:project:read", "rankheld:analysis:read"],
  allProjects: true,
  projects: [],
  createdAt: "2026-06-01T12:00:00.000Z",
  expiresAt: "2026-12-01T12:00:00.000Z",
  lastUsedAt: "2026-06-30T06:00:00.000Z",
  expired: false,
  ...patch,
});

describe("API key table", () => {
  async function mountTable(data: unknown, error: unknown = null) {
    const refresh = vi.fn(async () => {});
    const $fetch = vi.fn(async () => ({ ok: true }));
    const component = loadComponent("app/components/app/McpApiKeys.vue", {
      ...nuxt,
      $fetch,
      useFetch: () => ({
        data: vue.ref(data),
        error: vue.ref(error),
        refresh,
      }),
    });
    const root = mount(component);
    await flush();
    return { root, refresh, $fetch };
  }

  it("lists hint, projects, permissions, last use and expiry", async () => {
    const { root } = await mountTable({
      keys: [
        key({}),
        key({
          id: "k2",
          name: "Import",
          allProjects: false,
          projects: [
            { cuid: "p1", name: "One" },
            { cuid: "p2", name: "Two" },
          ],
          lastUsedAt: null,
          expiresAt: "2026-07-07T12:00:00.000Z",
        }),
        key({
          id: "k3",
          expiresAt: "2026-06-01T12:00:00.000Z",
          expired: true,
        }),
      ],
    });
    const [first, second, third] = byTag(root, "tr").slice(1);

    expect(textOf(first!)).toContain("rh_7Kd2…");
    expect(textOf(first!)).toContain("alle");
    expect(textOf(first!)).not.toContain("Tagen");
    expect(textOf(second!)).toContain("One, Two");
    expect(textOf(second!)).toContain("nie");
    expect(byTag(second!, "RhChip")[0]!.props.tone).toBe("warn");
    expect(textOf(byTag(second!, "RhChip")[0]!)).toBe("in 6 Tagen");
    expect(byTag(third!, "RhChip")[0]!.props.tone).toBe("bad");
    expect(textOf(byTag(third!, "RhChip")[0]!)).toBe("abgelaufen");

    const permissions = button(first!, "2");
    expect(permissions.props.title).toBe(
      "rankheld:project:read, rankheld:analysis:read",
    );
    expect(permissions.props["aria-label"]).toBe(
      "2 Berechtigungen: rankheld:project:read, rankheld:analysis:read",
    );
  });

  it("revokes a key and reloads the list", async () => {
    const { root, refresh, $fetch } = await mountTable({ keys: [key({})] });

    fire(button(root, "Widerrufen"), "onClick");
    await flush();

    expect($fetch).toHaveBeenCalledWith("/api/account/mcp/keys/k1", {
      method: "DELETE",
    });
    expect(refresh).toHaveBeenCalledOnce();
    expect(toast.success).toHaveBeenCalledWith("Zugriff widerrufen");
  });

  it("has loading, empty and error states", async () => {
    const loading = await mountTable(undefined);
    expect(byTag(loading.root, "Spinner")).toHaveLength(1);

    const empty = await mountTable({ keys: [] });
    expect(textOf(empty.root)).toContain("Noch keine API-Schlüssel.");
    expect(byTag(empty.root, "table")).toHaveLength(0);

    const failed = await mountTable(undefined, new Error("500"));
    expect(textOf(failed.root)).toContain(
      "API-Schlüssel konnten nicht geladen werden.",
    );
    fire(button(failed.root, "Erneut versuchen"), "onClick");
    expect(failed.refresh).toHaveBeenCalledOnce();
  });

  it("sits below the connected clients on the MCP page", () => {
    const page = readFileSync("app/pages/account/mcp/index.vue", "utf8");

    expect(page.indexOf("<AppMcpApiKeys")).toBeGreaterThan(
      page.indexOf('$t("account.mcp.clients")'),
    );
  });
});
