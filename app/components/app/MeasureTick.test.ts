import { describe, expect, it } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { findAll, mount } from "../../test/mount";

async function render(props: Record<string, unknown>) {
  const tick = await loadSfc("app/components/app/MeasureTick.vue", {
    render: true,
  });
  const toggled: number[] = [];
  const tree = mount(
    tick,
    () => ({ ...props, onToggle: () => toggled.push(1) }),
    (app) => {
      (
        app as never as { component: (n: string, c: unknown) => void }
      ).component("Icon", vue.defineComponent({ render: () => vue.h("svg") }));
    },
  );
  const button = findAll(tree, (n) => n.tag === "button")[0]!;
  return { tree, button, toggled };
}

describe("MeasureTick", () => {
  it("is a button named by its label, with the state exposed", async () => {
    const { button } = await render({ done: false, label: "Titel erledigt" });
    expect(button.props["aria-label"]).toBe("Titel erledigt");
    expect(button.props["aria-checked"]).toBe(false);
    expect(button.props.type).toBe("button");
  });

  it("shows the check only when done", async () => {
    const open = await render({ done: false, label: "x" });
    expect(findAll(open.tree, (n) => n.tag === "svg")).toHaveLength(0);
    const done = await render({ done: true, label: "x" });
    expect(findAll(done.tree, (n) => n.tag === "svg")).toHaveLength(1);
    expect(done.button.props["aria-checked"]).toBe(true);
  });

  it("keeps a 24px target", async () => {
    const { button } = await render({ done: false, label: "x" });
    expect(String(button.props.class)).toContain("size-6");
  });

  it("emits toggle and does not let the click reach the row", async () => {
    const { button, toggled } = await render({ done: false, label: "x" });
    let stopped = false;
    (button.props.onClick as (e: unknown) => void)({
      stopPropagation: () => {
        stopped = true;
      },
    });
    expect(toggled).toHaveLength(1);
    expect(stopped).toBe(true);
  });

  it("stays focusable while disabled and ignores the click", async () => {
    const { button, toggled } = await render({
      done: false,
      label: "x",
      disabled: true,
    });
    expect(button.props["aria-disabled"]).toBe(true);
    expect(button.props.disabled).toBeUndefined();
    (button.props.onClick as (e: unknown) => void)({
      stopPropagation: () => {},
    });
    expect(toggled).toHaveLength(0);
  });
});
