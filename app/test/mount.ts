/* Test-only: mounts a component on plain objects, so a test can click it. No
   DOM library is installed; this covers text, attributes and listeners. */
import { vue } from "./load-sfc";

export type TestNode = {
  tag: string;
  text: string;
  props: Record<string, unknown>;
  children: TestNode[];
  parent: TestNode | null;
  focus: () => void;
  /** How often `focus()` was called on this node. */
  focused: number;
  /** `v-model` on a native field listens here; a test calls the props instead. */
  addEventListener: () => void;
  getRootNode: () => object;
};

const node = (tag: string, text = ""): TestNode => {
  const created: TestNode = {
    tag,
    text,
    props: {},
    children: [],
    parent: null,
    focus: () => {
      created.focused += 1;
    },
    focused: 0,
    addEventListener: () => {},
    getRootNode: () => ({}),
  };
  return created;
};

const remove = (child: TestNode) => {
  const siblings = child.parent?.children;
  if (siblings) siblings.splice(siblings.indexOf(child), 1);
  child.parent = null;
};

const { createApp } = vue.createRenderer<TestNode, TestNode>({
  createElement: (tag) => node(tag),
  createText: (text) => node("#text", text),
  createComment: () => node("#comment"),
  setText: (target, text) => {
    target.text = text;
  },
  setElementText: (target, text) => {
    target.children = [{ ...node("#text", text), parent: target }];
  },
  insert: (child, parent, anchor) => {
    remove(child);
    const at = anchor ? parent.children.indexOf(anchor) : -1;
    parent.children.splice(at < 0 ? parent.children.length : at, 0, child);
    child.parent = parent;
  },
  remove,
  /* Markup the compiler keeps as one string, such as an inline drawing. It has
     nothing a test reads or clicks. */
  insertStaticContent: (_content, parent, anchor) => {
    const child = node("#static");
    const at = anchor ? parent.children.indexOf(anchor) : -1;
    parent.children.splice(at < 0 ? parent.children.length : at, 0, child);
    child.parent = parent;
    return [child, child];
  },
  patchProp: (element, key, _previous, value) => {
    element.props[key] = value;
  },
  parentNode: (target) => target.parent,
  nextSibling: (target) =>
    target.parent?.children[target.parent.children.indexOf(target) + 1] ?? null,
});

export function mount(
  component: unknown,
  props: () => Record<string, unknown>,
  setup?: (app: ReturnType<typeof createApp>) => void,
) {
  const root = node("root");
  const app = createApp({
    render: () => vue.h(component as never, props()),
  });
  setup?.(app);
  app.mount(root);
  return root;
}

export function findAll(
  from: TestNode,
  matches: (node: TestNode) => boolean,
): TestNode[] {
  return [
    ...(matches(from) ? [from] : []),
    ...from.children.flatMap((child) => findAll(child, matches)),
  ];
}

/** What a reader sees, with the spacing of the markup collapsed. */
export function textOf(from: TestNode): string {
  const raw = (target: TestNode): string =>
    target.tag === "#comment"
      ? ""
      : target.text + target.children.map(raw).join(" ");
  return raw(from).replace(/\s+/g, " ").trim();
}

/* A bare `disabled` in a template arrives as "". */
export const isDisabled = (button: TestNode) =>
  button.props.disabled !== undefined && button.props.disabled !== false;

/** Clicks the button with this label, unless it is disabled. */
export function click(from: TestNode, label: string) {
  const button = findAll(from, (entry) => entry.tag === "button").find(
    (entry) => textOf(entry) === label,
  );
  if (!button) throw new Error(`No button "${label}" in: ${textOf(from)}`);
  if (isDisabled(button)) return;
  (button.props.onClick as () => void)();
}

/* `v-model` on a text field reaches for the DOM. This stands in for it: the
   value is kept on the node and `typeInto` writes back. Hand it to `loadSfc`
   as `modules: { vue: { ...vue, vModelText } }`. */
type Bound = { value: unknown };
const keepValue = (element: TestNode, { value }: Bound) => {
  element.props.value = value;
};
export const vModelText = { mounted: keepValue, updated: keepValue };

export const typeInto = (input: TestNode, value: string) =>
  (input.props["onUpdate:modelValue"] as (next: string) => void)(value);

/** Lets resolved requests and the re-render behind them finish. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
