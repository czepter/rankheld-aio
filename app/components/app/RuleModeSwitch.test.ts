/* The drawer's "Einfach | Verschachtelt" switch, rendered with the real
   segment control. */
import { describe, expect, it } from "vitest";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";

async function renderSwitch(simpleBlocked: boolean) {
  const modules = { vue };
  const Segments = await loadSfc("app/components/rh/RhMetricSeg.vue", {
    modules,
    render: true,
  });
  const Switch = await loadSfc("app/components/app/RuleModeSwitch.vue", {
    modules,
    globals: { useId: vue.useId },
    render: true,
  });
  const app = vue.createSSRApp(Switch, { simple: false, simpleBlocked });
  app.component("RhMetricSeg", Segments);
  app.config.globalProperties.$t = germanT as never;
  const html = await renderToString(app);
  const buttons = [...html.matchAll(/<button[^>]*>/g)].map(([tag]) => tag);
  return { html, simple: buttons[0]!, nested: buttons[1]! };
}

const isDisabled = (tag: string) => /\sdisabled(?=[\s=>])/.test(tag);

describe("RuleModeSwitch", () => {
  it("turns 'Einfach' off for rules with subgroups and says why", async () => {
    const { html, simple, nested } = await renderSwitch(true);

    expect(isDisabled(simple)).toBe(true);
    expect(isDisabled(nested)).toBe(false);
    const reason = /aria-describedby="([^"]+)"/.exec(simple)![1]!;
    expect(html).toMatch(
      new RegExp(`<p id="${reason}"[^>]*>[^<]*haben Untergruppen`),
    );
  });

  it("offers both without a note otherwise", async () => {
    const { html, simple, nested } = await renderSwitch(false);

    expect(isDisabled(simple)).toBe(false);
    expect(isDisabled(nested)).toBe(false);
    expect(html).not.toContain("Untergruppen");
    expect(simple).not.toContain("aria-describedby");
  });
});
