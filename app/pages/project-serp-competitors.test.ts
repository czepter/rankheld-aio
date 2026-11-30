import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL(
      "./project/[project]/serp-tracking/competitors/index.vue",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("competitors page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("forwards SSR cookies so a direct/refresh load doesn't 401 into empty data", () => {
    expect(source).toContain('useRequestHeaders(["cookie"])');
  });

  it("offers add, remove, and decline actions", () => {
    expect(source).toContain('method: "POST"');
    expect(source).toContain('method: "DELETE"');
    expect(source).toContain("declineSuggestion");
  });

  it("uses i18n for all page copy, not hardcoded German", () => {
    expect(source).toMatch(/\$t\(|t\(/);
    expect(source).not.toContain("Wettbewerber-Tracking folgt in Kürze");
  });
});

describe("competitors page layout", () => {
  it("uses the shared date-range filter in the header, not a bespoke picker", () => {
    expect(source).toContain("AppPrototypeDateRangeFilter");
    expect(source).toContain("PROJECT_PERFORMANCE_PERIOD_OPTIONS");
    expect(source).not.toContain("90 T");
  });

  it("fetches the whole board from one endpoint", () => {
    expect(source).toContain("/competitors/board");
    expect(source.match(/\$fetch</g)?.length).toBeLessThanOrEqual(5);
  });

  it("rebuilds the board when the date range changes", () => {
    expect(source).toContain("`competitor-board:${projectId}:${");
    expect(source).toContain("watch");
  });

  it("renders the four zones in order", () => {
    const chart = source.indexOf("AppCompetitorTrendChart");
    const ranking = source.indexOf("AppCompetitorRankingTable");
    const matrix = source.indexOf("AppCompetitorMatrix");
    const discovery = source.indexOf("AppCompetitorSuggestionsPanel");
    expect(chart).toBeGreaterThan(-1);
    expect(ranking).toBeGreaterThan(chart);
    expect(matrix).toBeGreaterThan(ranking);
    expect(discovery).toBeGreaterThan(-1);
  });

  it("teaches the page instead of rendering an empty board when nothing is tracked", () => {
    expect(source).toContain("hasCompetitors");
    expect(source).toContain("serp.competitors.emptyStateTitle");
    expect(source).toContain("topSuggestions");
  });

  it("shows neither board nor empty state while the board is not ready", () => {
    expect(source).toContain("sectionState(boardStatus.value, board.value)");
    expect(source).toContain(
      "v-if=\"boardState === 'ready' && !hasCompetitors\"",
    );
    expect(source).toContain("v-else-if=\"boardState === 'ready'\"");
    expect(source).toContain("<p v-if=\"boardState === 'ready'\"");
  });

  it("hides the suggestions badge rather than rendering a zero", () => {
    expect(source).toContain("suggestionCount > 0");
  });

  it("keeps exactly one primary button on the page", () => {
    expect(source.match(/<Button>\s/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});

describe("competitors page diagnosis", () => {
  it("explains a low visibility score with the volume behind unranked keywords", () => {
    // Coverage counts keywords, visibility weights them: the page has to
    // reconcile the two, or the reader is left with two numbers that look
    // contradictory.
    expect(source).toContain("competitorCoverageGap");
    expect(source).toContain("serp.competitors.diagnosis.headline");
    expect(source).toContain("missingVolumeShare");
  });

  it("hides the diagnosis when the project ranks for every keyword", () => {
    expect(source).toContain('v-if="missingCount > 0"');
  });

  it("leads with the standing before the chart", () => {
    const kpi = source.indexOf("serp.competitors.kpi.place");
    const chart = source.indexOf("AppCompetitorTrendChart");
    expect(kpi).toBeGreaterThan(-1);
    expect(chart).toBeGreaterThan(kpi);
  });

  it("names the keyword with the biggest volume-weighted gap", () => {
    expect(source).toContain("biggestGap");
    expect(source).toContain("serp.competitors.kpi.biggestGapDetail");
  });

  it("feeds the ranking table the series and matrix it needs for trend and duels", () => {
    expect(source).toContain(':series="board.series"');
    expect(source).toContain(':matrix="board.matrix"');
  });
});
