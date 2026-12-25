import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorRankingTable.vue"),
  "utf8",
);

describe("CompetitorRankingTable", () => {
  it("pins the project's own row to the top of every sort state", () => {
    expect(source).toContain(":row-sorts-first=");
    expect(source).toContain("row.own");
  });

  it("keeps the real standing visible on the pinned row", () => {
    expect(source).toContain("serp.competitors.ranking.placeOf");
  });

  it("labels the delta with the active comparison mode rather than a fixed window", () => {
    expect(source).toMatch(/compare === ['"]year['"]/);
    expect(source).toContain("serp.competitors.ranking.deltaPrevious");
    expect(source).toContain("serp.competitors.ranking.deltaYear");
  });

  it("shows the delta sign, so colour is not the only carrier", () => {
    expect(source).toContain("formatDelta");
    expect(source).toContain("formatTrendChange");
  });

  it("offers no remove action on the project's own row", () => {
    expect(source).toContain('v-if="!row.own"');
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });

  it("links a competitor row to its detail page, own row excluded", () => {
    expect(source).toContain("competitorDetailHref");
    expect(source).toContain("!row.own && row.id");
  });
});

describe("CompetitorRankingTable density", () => {
  it("scales visibility bars against the leader, not against 100%", () => {
    // Visibility is a volume-weighted score, not a percentage of anything:
    // single-digit values are normal, so a bar out of 100 would be a sliver.
    expect(source).toContain("maxVisibility");
  });

  it("shows each domain's trend inline rather than only in the chart", () => {
    expect(source).toContain("sparklineFor");
  });

  it("reuses the chart's competitor greys so a row and its line match", () => {
    expect(source).toContain("COMPETITOR_STROKES");
  });

  it("derives head-to-head from the shared helper, not an inline threshold", () => {
    expect(source).toContain("headToHeadRecord");
    expect(source).not.toMatch(/[<>]=?\s*2\b.*\bdiff\b/);
  });

  it("shows the day's ranked count instead of the coverage percentage", () => {
    expect(source).toContain("row.rankedCount");
  });
});

describe("CompetitorRankingTable similar-sites block column", () => {
  it("places the column after coverage and before the duel column", () => {
    const coverage = source.indexOf('{ key: "coverage"');
    const compareSites = source.indexOf('{ key: "compareSites"');
    const duel = source.indexOf('{ key: "duel"');
    expect(coverage).toBeGreaterThan(-1);
    expect(compareSites).toBeGreaterThan(coverage);
    expect(duel).toBeGreaterThan(compareSites);
    expect(source).toContain("serp.competitors.columns.compareSites");
  });

  it("sorts the column by the count, not by its text", () => {
    expect(source).toMatch(
      /columnKey === 'compareSites'\s*\? \(row\.compareSitesDays as number\)/,
    );
  });

  it("says there is no measurement instead of printing zero of zero", () => {
    expect(source).toContain('v-if="row.measuredDays === 0"');
    expect(source).toContain("serp.competitors.compareSites.noMeasurements");
    expect(source).toContain("serp.competitors.compareSites.count");
  });

  it("scrolls sideways instead of clipping a wide table", () => {
    expect(source).toContain("overflow-x-auto");
    expect(source).not.toContain("prototype-card overflow-hidden");
  });
});

/* RANKH-137 point 16: "unbekannt" ran into the grey bar beside it. */
describe("CompetitorRankingTable with an unknown value", () => {
  const BAR = "h-1.5 min-w-8 flex-1";

  async function renderRows(rows: Array<Record<string, unknown>>) {
    const { loadSfc, renderToString, vue } =
      await import("../../test/load-sfc");
    const component = await loadSfc(
      "app/components/app/CompetitorRankingTable.vue",
      {
        modules: {
          "~~/shared/utils/competitor-board": {
            headToHeadRecord: () => ({ won: 0, tied: 0, lost: 0, duels: 0 }),
          },
          "~/utils/prototype-format": { formatTrendChange: String },
          "~/utils/unknown-rank": {
            unknownRankLabel: () => "unbekannt",
          },
          "~/utils/rh-chart": { lineSegments: () => [] },
        },
        globals: {
          computed: vue.computed,
          useI18n: () => ({ t: (key: string) => key }),
          useLocalePath: () => (path: string) => path,
        },
        render: true,
      },
    );
    /* The table renders one cell slot per column, as the real one does. */
    const Table = vue.defineComponent({
      props: { columns: Array, rows: Array },
      setup(props, { slots }) {
        return () =>
          vue.h(
            "table",
            (props.rows as Record<string, unknown>[]).map((row) =>
              vue.h(
                "tr",
                (props.columns as { key: string }[]).map((column) =>
                  vue.h(
                    "td",
                    { "data-column": column.key },
                    slots[`cell-${column.key}`]?.({ row, column }),
                  ),
                ),
              ),
            ),
          );
      },
    });
    const base = {
      id: "c1",
      label: null,
      own: false,
      rank: 1,
      visibilityDelta: null,
      avgPosition: null,
      coveragePct: 40,
      overlapCount: 2,
      rankedCount: 2,
      keywordCount: 5,
      compareSites: { compareSitesDays: 0, measuredDays: 0 },
    };
    const app = vue.createSSRApp(component, {
      rows: rows.map((row) => ({ ...base, ...row })),
      series: [],
      matrix: { domains: [], cells: [], unknown: [] },
      compare: "previous",
      projectId: "p1",
    });
    app.component("AppPrototypeDataTable", Table);
    app.component(
      "NuxtLink",
      vue.defineComponent(() => () => vue.h("a")),
    );
    app.component(
      "AppCapabilityGate",
      vue.defineComponent(() => () => vue.h("span")),
    );
    app.config.globalProperties.$t = (key: string) => key;
    const html = await renderToString(app);
    const cell = (column: string) =>
      [...html.matchAll(/<td data-column="([^"]+)">([\s\S]*?)<\/td>/g)]
        .filter((match) => match[1] === column)
        .map((match) => match[2]!);
    return { cell };
  }

  it("draws no bar beside an unknown visibility or coverage", async () => {
    const { cell } = await renderRows([
      {
        domain: "own.example",
        own: true,
        visibility: null,
        rankedCount: null,
        coveragePct: null,
      },
    ]);
    const [visibility] = cell("visibility");
    const [coverage] = cell("coverage");
    expect(visibility).toContain("unbekannt");
    expect(visibility).not.toContain(BAR);
    /* No fixed width the word could run out of. */
    expect(visibility).not.toContain("w-12");
    expect(visibility).toContain("whitespace-nowrap");
    expect(coverage).toContain("unbekannt");
    expect(coverage).not.toContain(BAR);
  });

  it("keeps the bars of known values, 0 % included", async () => {
    const { cell } = await renderRows([
      { domain: "own.example", own: true, visibility: 4.2 },
      { domain: "rival.example", visibility: 0, rankedCount: 0 },
    ]);
    const visibility = cell("visibility");
    const coverage = cell("coverage");
    expect(visibility[0]).toContain("4.2 %");
    expect(visibility[1]).toContain("0.0 %");
    for (const html of [...visibility, ...coverage]) {
      expect(html).toContain(BAR);
    }
    expect(visibility[1]).toContain("w-12");
    expect(visibility[1]).toContain("width:0%");
  });
});
