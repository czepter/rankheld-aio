import { describe, expect, it } from "vitest";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";

async function render(items: Record<string, unknown>[]) {
  const facts = await loadSfc("app/components/rh/RhFacts.vue", {
    globals: { resolveComponent: vue.resolveComponent },
    render: true,
  });
  const app = vue.createSSRApp({ render: () => vue.h(facts, { items }) });
  return renderToString(app);
}

describe("RhFacts", () => {
  // RANKH-137: a phone has no hover, so the reason must be on the page.
  it("prints a value's note as a visible line, not as hover text", async () => {
    const html = await render([
      {
        key: "short.com",
        label: "short.com",
        value: "unbekannt",
        note: "nur bis Platz 30 geprüft",
        muted: true,
      },
    ]);

    expect(html).toMatch(/<span class="[^"]*block[^"]*">nur bis Platz 30/);
    expect(html).not.toContain('title="nur bis Platz 30');
  });

  // RANKH-123: fg-3 stays below 4.5:1 on a card, light and dark.
  it("draws a muted value in fg-2", async () => {
    const html = await render([
      { key: "a", label: "a", value: "nicht hier", muted: true },
    ]);

    expect(html).toMatch(/<dd class="[^"]*text-fg-2[^"]*"/);
    expect(html).not.toContain("text-fg-3");
  });
});
