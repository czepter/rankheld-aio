import { describe, expect, it } from "vitest";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";

async function render(props: Record<string, unknown>) {
  const modules = { vue };
  const Segmented = await loadSfc("app/components/rh/RhSegmented.vue", {
    modules,
    render: true,
  });
  const Switch = await loadSfc("app/components/app/SourceSwitch.vue", {
    modules,
    render: true,
  });
  const app = vue.createSSRApp(Switch, props);
  app.component("RhSegmented", Segmented);
  app.config.globalProperties.$t = germanT as never;
  return renderToString(app);
}

describe("SourceSwitch", () => {
  it("offers Google, Bing and Beide with the current one pressed", async () => {
    const html = await render({ modelValue: "all" });
    expect(html).toMatch(/Google[\s\S]*Bing[\s\S]*Beide/);
    const pressed = [...html.matchAll(/aria-pressed="true"[^>]*>\s*([^<]+)/g)];
    expect(pressed.map((m) => m[1]!.trim())).toEqual(["Beide"]);
  });

  it("renders nothing without a Bing site", async () => {
    const html = await render({ modelValue: "google", available: false });
    expect(html).not.toContain("<button");
  });
});
