import { describe, expect, it } from "vitest";

import { loadSfc, renderToString, vue } from "../../test/load-sfc";

async function render(props: Record<string, unknown>) {
  const component = await loadSfc("app/components/rh/RhMeter.vue", {
    globals: { computed: vue.computed },
    render: true,
  });
  return renderToString(vue.createSSRApp(component, props));
}

describe("RhMeter", () => {
  it("fills in the series colours, grey included", async () => {
    expect(await render({ pct: 40 })).toContain("bg-blue");
    expect(await render({ pct: 40, color: "orange" })).toContain("bg-orange");
    expect(await render({ pct: 40, color: "grey" })).toContain(
      "bg-grey-series",
    );
  });

  it("clamps the width and draws nothing for zero", async () => {
    expect(await render({ pct: 140 })).toContain("width:100%");
    expect(await render({ pct: -3 })).not.toContain("width:");
  });
});
