import { describe, expect, it } from "vitest";
import * as localeTag from "~~/shared/utils/locale-tag";
import * as chart from "../../utils/rh-chart";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";

const line = (key: string, name: string, value: number) => ({
  key,
  name,
  color: "blue" as const,
  points: chart
    .listDays("2026-08-31", "2026-11-30")
    .map((date) => ({ date, value })),
});

const TWO = [
  line("own", "atelier-lichtbild.example", 3),
  line("rival", "fotostudio.example", 5),
];

/** The chart as it draws once its frame has been measured at `width`. */
async function renderAt(width: number, series = TWO) {
  const component = await loadSfc("app/components/rh/RhLineChart.vue", {
    modules: {
      "@vueuse/core": {
        useElementSize: () => ({ width: vue.ref(width) }),
      },
      "~/utils/rh-chart": chart,
      "~~/shared/utils/locale-tag": localeTag,
    },
    globals: { ref: vue.ref, computed: vue.computed },
    render: true,
  });
  const app = vue.createSSRApp(component, {
    startDate: "2026-08-31",
    endDate: "2026-11-30",
    series,
    summary: "Position",
  });
  app.component("RhNoteMarks", { render: () => null });
  const html = await renderToString(app);
  const dates = [
    ...html.matchAll(/<text x="([\d.]+)"[^>]*text-anchor="middle"/g),
  ].map((match) => Number(match[1]));
  return {
    dates,
    gaps: dates.slice(1).map((x, index) => x - dates[index]!),
    legend: /<ul[\s\S]*<\/ul>/.exec(html)?.[0] ?? null,
    endLabels: html.match(/<path d="M/g)?.length ?? 0,
  };
}

/* "23. Sept." at 12px. */
const DATE_WIDTH = 54;

describe("RhLineChart on a phone", () => {
  /* 314px is the chart's width in a card on a 390px screen. */
  it.each([
    ["two lines", TWO],
    ["one line", TWO.slice(0, 1)],
  ])("keeps the dates apart with %s", async (_label, series) => {
    const { dates, gaps } = await renderAt(314, series);

    expect(dates.length).toBeGreaterThanOrEqual(3);
    expect(Math.min(...gaps)).toBeGreaterThan(DATE_WIDTH);
  });

  it("names the lines under the plot instead of beside it", async () => {
    const { dates, legend, endLabels } = await renderAt(314);

    expect(endLabels).toBe(0);
    expect(legend).toContain("atelier-lichtbild.example");
    expect(legend).toContain("fotostudio.example");
    /* The plot reaches the right edge of the frame. */
    expect(dates.at(-1)).toBeGreaterThan(300);
  });
});

/* The overview's half-width card is about 421px at 1280px and wider above. */
describe("RhLineChart on a desktop", () => {
  it.each([421, 429, 511, 900])(
    "keeps five dates and the names at the line ends at %ipx",
    async (width) => {
      const { dates, legend, endLabels } = await renderAt(width);

      expect(dates).toHaveLength(5);
      expect(legend).toBeNull();
      expect(endLabels).toBe(2);
    },
  );
});
