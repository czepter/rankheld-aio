/* Test-only: the Select of the UI kit as a `select-stub` that shows its value
   and takes a pick through `onPick`. */
import type { App } from "vue";

import { vue } from "./load-sfc";

export function selectKit(app: Pick<App, "component">) {
  app.component("Select", {
    props: { modelValue: { type: String, default: "" } },
    emits: ["update:modelValue"],
    setup:
      (
        props: { modelValue?: string },
        {
          emit,
          slots,
        }: {
          emit: (name: "update:modelValue", value: string) => void;
          slots: { default?: () => unknown };
        },
      ) =>
      () =>
        vue.h(
          "select-stub",
          {
            value: props.modelValue,
            onPick: (value: string) => emit("update:modelValue", value),
          },
          slots.default?.() as never,
        ),
  });
  for (const name of [
    "SelectTrigger",
    "SelectValue",
    "SelectContent",
    "SelectItem",
  ]) {
    app.component(name, {
      setup:
        (_props: unknown, { slots }: { slots: { default?: () => unknown } }) =>
        () =>
          vue.h("div", slots.default?.() as never),
    });
  }
}
