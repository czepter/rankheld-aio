import { describe, expect, it } from "vitest";

import { renderPart } from "../../test/page-comparison-render";

const history = {
  weeks: ["2026-11-30", "2026-12-07"],
  series: [
    { slot: 0 as const, ranks: [20, 19] },
    { slot: 1 as const, ranks: [1, null] },
  ],
};
const pages = [
  { slot: 0, domain: "beispiel-studio.de" },
  { slot: 1, domain: "mitbewerber-a.de" },
];

const render = (props: Record<string, unknown>) =>
  renderPart("PageComparisonPositionChart", { pages, ...props });

describe("PageComparisonPositionChart", () => {
  it("draws the chart with the last known rank of each line", async () => {
    const html = await render({ history, state: "ready" });
    expect(html).toContain('id="position"');
    expect(html).toContain('data-series="2"');
    expect(html).toContain("du 19");
    expect(html).toContain("mitbewerber-a.de 1");
  });

  it("shows the loading and the failed state", async () => {
    expect(await render({ history: null, state: "loading" })).toContain(
      'data-state="loading"',
    );
    expect(await render({ history: null, state: "failed" })).toContain(
      'data-state="error"',
    );
  });

  it("draws nothing for a history without weeks", async () => {
    const html = await render({
      history: { weeks: [], series: [] },
      state: "ready",
    });
    expect(html).not.toContain("position");
  });
});
