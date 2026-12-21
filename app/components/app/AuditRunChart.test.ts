import { describe, expect, it } from "vitest";

import * as auditOverview from "../../utils/audit-overview";
import type { HistoryChart } from "../../utils/audit-overview";
import * as rhChart from "../../utils/rh-chart";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";

const series = (
  key: string,
  color: HistoryChart["series"][number]["color"],
  values: Array<number | null>,
  format: (value: number) => string = String,
) => ({ key, label: key, color, values, format });

const chart = (
  runCount: number,
  lines: HistoryChart["series"],
  extra: Partial<HistoryChart> = {},
): HistoryChart => ({
  key: "c",
  title: "Ø Score je Lauf",
  kind: "line",
  runs: Array.from({ length: runCount }, (_, index) => ({
    key: `r${index}`,
    label: `0${index + 1}.12.`,
  })),
  series: lines,
  ...extra,
});

async function render(
  given: HistoryChart,
  props: Record<string, unknown> = {},
) {
  const component = await loadSfc("app/components/app/AuditRunChart.vue", {
    modules: {
      "@vueuse/core": { useElementSize: () => ({ width: vue.ref(520) }) },
      "~/utils/audit-overview": auditOverview,
      "~/utils/rh-chart": rhChart,
    },
    globals: { ref: vue.ref, computed: vue.computed },
    render: true,
  });
  const app = vue.createSSRApp(component, { chart: given, ...props });
  app.component(
    "AppAuditPanelCaption",
    await loadSfc("app/components/app/AuditPanelCaption.vue", { render: true }),
  );
  app.component("RhStackedBarChart", {
    props: ["categories"],
    setup: (given: Record<string, unknown>) => () =>
      vue.h("div", { "data-stack": (given.categories as unknown[]).length }),
  });
  return renderToString(app);
}

const labels = (html: string) =>
  [...html.matchAll(/data-point-label[^>]*>\s*([^<]+?)\s*</g)].map((m) => m[1]);
const circles = (html: string) => html.match(/<circle/g)?.length ?? 0;
const lines = (html: string) => html.match(/<polyline/g)?.length ?? 0;

describe("AuditRunChart", () => {
  it("labels every point when there are few runs", async () => {
    const html = await render(
      chart(
        3,
        [series("a", "blue", [52, 55, 58]), series("b", "green", [90, 91, 93])],
        {
          domain: { min: 0, max: 100 },
        },
      ),
    );
    expect(labels(html)).toEqual(["52", "90", "55", "91", "58", "93"]);
    expect(circles(html)).toBe(6);
  });

  it("keeps only the last label of a line over many runs", async () => {
    const values = Array.from({ length: 9 }, (_, index) => 50 + index);
    const html = await render(chart(9, [series("a", "blue", values)]));
    expect(labels(html)).toEqual([]);
    expect(html).toContain("58");
    expect(circles(html)).toBe(9);
  });

  it("breaks the line at a run without a value and labels only known points", async () => {
    const html = await render(
      chart(4, [series("a", "blue", [50, null, 55, 56])]),
    );
    expect(circles(html)).toBe(3);
    /* One segment of a single point draws no line; the other has two points. */
    expect(lines(html)).toBe(1);
    expect(labels(html)).toEqual(["50", "55", "56"]);
  });

  it("draws a single run as one point without a line", async () => {
    const html = await render(chart(1, [series("a", "blue", [58])]));
    expect(circles(html)).toBe(1);
    expect(lines(html)).toBe(0);
    expect(labels(html)).toEqual(["58"]);
  });

  it("starts the score axis under the lowest value and ends it at 100", async () => {
    const html = await render(
      chart(2, [series("a", "blue", [52, 58])], {
        domain: { min: 0, max: 100 },
      }),
    );
    const ticks = [
      ...html.matchAll(/text-anchor="end"[^>]*>\s*([^<]+?)\s*</g),
    ].map((m) => m[1]);
    expect(ticks).toEqual(["40", "60", "80", "100"]);
  });

  it("pushes labels of the same run apart", async () => {
    const html = await render(
      chart(
        2,
        [series("a", "blue", [58, 58]), series("b", "green", [58, 59])],
        {
          domain: { min: 0, max: 100 },
        },
      ),
    );
    const ys = [
      ...html.matchAll(/<text x="[\d.]+" y="([\d.]+)"[^>]*data-point-label/g),
    ].map((m) => Number(m[1]));
    expect(ys).toHaveLength(4);
    expect(Math.abs(ys[0]! - ys[1]!)).toBeGreaterThanOrEqual(14);
  });

  it("draws bars side by side per run in a group chart", async () => {
    const html = await render(
      chart(
        2,
        [series("m", "blue", [3, 4]), series("d", "orange", [8, null])],
        {
          kind: "group",
        },
      ),
    );
    expect(html.match(/<path/g)).toHaveLength(3);
    expect(circles(html)).toBe(0);
    expect(html).toContain("m, 01.12.: 3");
  });

  it("hands a stacked chart to the stacked bars", async () => {
    const html = await render(
      chart(3, [series("a", "red", [1, 2, 3])], { kind: "stack" }),
    );
    expect(html).toContain('data-stack="3"');
  });

  it("can leave out its title when the card names the picture", async () => {
    const given = chart(2, [series("a", "blue", [1, 2])]);
    expect(await render(given)).toContain("Ø Score je Lauf");
    const quiet = await render(given, { showTitle: false });
    expect(quiet).not.toContain(">Ø Score je Lauf<");
  });
});
