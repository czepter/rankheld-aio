import { describe, expect, it } from "vitest";

import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";

const Icon = vue.defineComponent({
  props: { name: { type: String, required: true } },
  setup: (props) => () => vue.h("i", { "data-icon": props.name }),
});

const globals = { computed: vue.computed, useI18n: () => ({ t: germanT }) };
const load = (file: string) =>
  loadSfc(`app/components/app/${file}.vue`, { globals, render: true });

async function render(file: string, props: Record<string, unknown>) {
  const app = vue.createSSRApp(await load(file), props);
  app.config.globalProperties.$t = germanT as never;
  app.component("Icon", Icon);
  app.component("AppWebsiteCheckLight", await load("WebsiteCheckLight"));
  return renderToString(app);
}

const STATES = [
  ["red", "lucide:octagon-x", "Rot"],
  ["yellow", "lucide:triangle-alert", "Gelb"],
  ["green", "lucide:circle-check", "Grün"],
  ["unchecked", "lucide:circle-dashed", "Nicht geprüft"],
] as const;

describe("WebsiteCheckLight", () => {
  it.each(STATES)("draws %s as its own shape", async (state, icon, name) => {
    const html = await render("WebsiteCheckLight", { state, shaped: true });
    expect(html).toContain(`data-icon="${icon}"`);
    expect(html).toContain('role="img"');
    expect(html).toContain(`aria-label="${name}"`);
    expect(html).toContain(`data-light="${state}"`);
  });

  it("keeps the dot without `shaped`", async () => {
    const html = await render("WebsiteCheckLight", { state: "red" });
    expect(html).toContain("rounded-full");
    expect(html).toContain('aria-label="Rot"');
    expect(html).not.toContain("data-icon");
  });

  it("names the history once and shapes each entry", async () => {
    const html = await render("WebsiteCheckDots", {
      states: ["red", "green"],
      shaped: true,
    });
    expect(html.match(/role="img"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Rot, Grün"');
    expect(html).toContain('data-icon="lucide:octagon-x"');
    expect(html).toContain('data-icon="lucide:circle-check"');
  });
});
