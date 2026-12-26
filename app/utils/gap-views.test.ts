import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import type { SerpGapDay } from "~~/shared/types/serp-rankings";
import { positionSeries } from "./overview-position";
import { visibilityLines } from "./serp-section";

// RANKH-160: every view of the visibility history links its gaps and says
// why: competitors, SERP overview, project overview, a competitor's page and
// the shared overview. No other chart does.

const read = (path: string) =>
  readFileSync(resolve(process.cwd(), path), "utf8");

const gap = (date: string): SerpGapDay => ({
  date,
  reasons: [
    {
      kind: "missed",
      count: 1,
      checkedDepth: null,
      measuredOn: null,
      of: "own",
    },
  ],
});

const board = {
  ownDomain: "own.de",
  meta: { lastMeasuredAt: "2026-12-18" },
  series: [
    {
      domain: "own.de",
      own: true,
      points: [
        {
          date: "2026-12-17",
          visibility: null,
          avgPosition: null,
          coverage: null,
        },
        { date: "2026-12-18", visibility: 4, avgPosition: 6, coverage: 50 },
      ],
      gaps: [gap("2026-12-17")],
    },
    {
      domain: "rival.de",
      own: false,
      points: [
        {
          date: "2026-12-17",
          visibility: null,
          avgPosition: null,
          coverage: null,
        },
        { date: "2026-12-18", visibility: 8, avgPosition: 3, coverage: 50 },
      ],
      gaps: [gap("2026-12-17")],
    },
  ],
  ranking: [
    { domain: "rival.de", own: false, label: null },
    { domain: "own.de", own: true, label: null },
  ],
} as unknown as CompetitorBoard;

describe("the board's lines", () => {
  it("carry their reasons into the SERP overview", () => {
    const { series } = visibilityLines(board, {
      startDate: "2026-12-17",
      endDate: "2026-12-18",
    });

    expect(series.map((line) => [line.name, line.own, line.gaps])).toEqual([
      ["own.de", true, [gap("2026-12-17")]],
      ["rival.de", false, [gap("2026-12-17")]],
    ]);
  });

  it("carry their reasons into the project overview", () => {
    const { series } = positionSeries(board);

    expect(series.map((line) => [line.key, line.own, line.gaps])).toEqual([
      ["own", true, [gap("2026-12-17")]],
      ["competitor", false, [gap("2026-12-17")]],
    ]);
  });
});

describe("the views of the visibility history", () => {
  it.each([
    "app/pages/project/[project]/serp-tracking/index.vue",
    "app/components/app/OverviewPositionCard.vue",
    "app/components/share/ShareOverviewView.vue",
  ])("ask %s's line chart to link gaps", (path) => {
    const chart = /<RhLineChart[\s\S]*?\/>/.exec(read(path))?.[0] ?? "";
    expect(chart).toMatch(/\sbridge-gaps\s/);
  });

  it.each([
    "app/pages/project/[project]/serp-tracking/index.vue",
    "app/components/app/OverviewPositionCard.vue",
    "app/components/share/ShareOverviewView.vue",
  ])("give %s's line chart the chosen language for its dates", (path) => {
    const chart = /<RhLineChart[\s\S]*?\/>/.exec(read(path))?.[0] ?? "";
    expect(chart).toMatch(/\s:locale="locale"\s/);
  });

  it("link the gaps on a competitor's page", () => {
    expect(read("app/components/app/CompetitorDuelChart.vue")).toContain(
      "bridgeGaps: true",
    );
    expect(read("app/components/app/DetailChartCard.vue")).toContain(
      ':bridge-gaps="active.bridgeGaps"',
    );
    expect(
      read(
        "app/pages/project/[project]/serp-tracking/competitors/[competitor].vue",
      ),
    ).toContain(':series-gaps="detail.seriesGaps ?? []"');
  });

  it("leave every other line chart as it was", () => {
    const linked = new Set([
      "app/pages/project/[project]/serp-tracking/index.vue",
      "app/components/app/OverviewPositionCard.vue",
      "app/components/share/ShareOverviewView.vue",
      "app/components/app/DetailChartCard.vue",
    ]);
    const charts = [
      "app/components/app/PageComparisonPositionChart.vue",
      "app/components/share/ShareKeywordView.vue",
      "app/components/app/ChanceSerpPanel.vue",
      "app/components/app/ChanceQueryPanel.vue",
      "app/components/app/BrandSplitCard.vue",
      "app/pages/project/[project]/onpage/index.vue",
      "app/components/app/MeasureDone.vue",
      "app/components/app/CompetitorDomains.vue",
      "app/components/app/OverviewAnalyticsCard.vue",
      "app/components/research/BacklinkGrowthCard.vue",
      "app/pages/project/[project]/search-console/index.vue",
      "app/pages/project/[project]/annotations.vue",
      "app/pages/project/[project]/analytics.vue",
      "app/pages/project/[project]/search-console/crawl.vue",
      "app/components/share/ShareOnpageView.vue",
    ];
    for (const path of charts) {
      expect(linked.has(path)).toBe(false);
      expect(read(path)).not.toMatch(/bridge-gaps|bridgeGaps/);
    }
  });
});
