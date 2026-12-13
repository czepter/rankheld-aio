/* Test-only: plain stand-ins for the UI kit and what Nuxt registers globally, so
   a compiled component renders with its text, buttons and links. */
import type { App, Component } from "vue";

import { germanT } from "./locale-t";
import { vue } from "./load-sfc";

const box = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

export function uiKit(app: Pick<App, "component" | "config">) {
  /* Only the key and the named values are used by the templates. */
  app.config.globalProperties.$t = germanT as never;
  app.component("Icon", { render: () => null });
  app.component("RhButton", box("button"));
  app.component("RhCard", {
    props: ["title", "subtitle"],
    setup:
      (
        props: { title?: string; subtitle?: string },
        { slots }: { slots: { default?: () => unknown } },
      ) =>
      () =>
        vue.h("section", [
          props.title,
          props.subtitle,
          slots.default?.() as never,
        ]),
  });
  app.component("NuxtLink", {
    props: ["to"],
    setup:
      (props: unknown, { slots }: { slots: { default?: () => unknown } }) =>
      () =>
        vue.h(
          "a",
          { href: (props as { to: string }).to },
          slots.default?.() as never,
        ),
  } as Component);
  for (const name of ["Sheet", "SheetContent", "SheetTitle"]) {
    app.component(name, box("div"));
  }
  app.component("SheetDescription", box("p"));
  app.component("Switch", box("button"));
}
