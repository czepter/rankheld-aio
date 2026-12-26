/* Test-only: records where the keyboard is sent. The mount renderer has no
   DOM, so `focus()` on its nodes does nothing; these nodes write down that it
   was called, by their text or id. */
import { vue } from "./load-sfc";
import { textOf, type TestNode } from "./mount";

export function focusProbe() {
  const focused: string[] = [];
  const label = (node: TestNode) =>
    textOf(node) || String(node.props.id ?? node.tag);
  /** Records focus on a node that is already rendered. */
  const watchNode = (node: TestNode) => {
    node.focus = () => {
      focused.push(label(node));
    };
  };
  /** A stand-in for `RhButton` whose every new element records its focus. */
  const Button = vue.defineComponent({
    inheritAttrs: false,
    setup(_props, { slots, attrs }) {
      const element = vue.ref<TestNode | null>(null);
      vue.onMounted(() => {
        if (element.value) watchNode(element.value);
      });
      return () =>
        vue.h("button", { ...attrs, ref: element }, slots.default?.());
    },
  });
  return { focused, watchNode, Button };
}
