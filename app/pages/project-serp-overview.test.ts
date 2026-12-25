import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/index.vue";
const source = () => readFileSync(pagePath, "utf8");
const template = () => source().slice(source().indexOf("<template>"));

describe("SERP Übersicht", () => {
  it("reads from the top: header, strip, extra strip, charts, lists, the rest", () => {
    const order = [
      "<RhPageHeader",
      "<RhKpiStrip",
      ':kpis="extras"',
      "serp.overview.breakdown",
      "serp.overview.distribution.title",
      "serp.overview.visibility.title",
      'v-for="list in moverLists"',
      "serp.overview.featuresTitle",
      "<AppSerpCostForecast",
    ].map((needle) => template().indexOf(needle));

    expect(order.every((index) => index > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(template().match(/<RhChartCard/g)).toHaveLength(2);
    expect(template()).toContain("<RhStackedBarChart");
    expect(template()).toContain("<RhLineChart");
    // The forecast is the last block.
    expect(template().trimEnd()).toMatch(
      /<AppSerpCostForecast [^>]*\/>\s*<\/template>\s*<\/div>\s*<\/template>$/,
    );
  });

  it("reuses the shared date-range filter and no dimension the SERP pipeline lacks", () => {
    const page = source();

    expect(page).toContain("AppPrototypeDateRangeFilter");
    expect(page).toContain("normalizeProjectPerformanceFilters(");
    // device/country/searchType are part of the shared filter shape but the
    // SERP pipeline has no such dimension — they must not become controls.
    expect(page).not.toContain("AppPrototypeSelectFilter");
    expect(page).toContain("startDate: query.startDate,");
    expect(page).toContain("endDate: query.endDate,");
    expect(page).toContain("compare: query.compare,");
  });

  it("fetches rankings, trend and the board, with the project list only", () => {
    const page = source();

    expect(page).toContain("useKeywordRankings(projectId)");
    expect(page).toContain("useSerpTrend(projectId, serpDateFilters)");
    expect(page).toContain('"competitors/board",');
    expect(page).toContain("useSectionResource<CompetitorBoard>(");
    expect(page).toContain("await useProjectData();");
    expect(page).not.toContain("useProjectData(projectId");
    expect(page).not.toContain("useAsyncData");
    expect(page).not.toContain("$fetch");
    expect(page).not.toContain("tracked-keyword-groups");
  });

  it("binds every block to a request state", () => {
    const page = source();

    for (const state of ["rankingsState", "trendState", "boardState"]) {
      expect(page).toContain(
        `const ${state} = computed(() =>\n  sectionState(`,
      );
    }
    expect(page).toContain(
      "combineStates(rankingsState.value, trendState.value)",
    );
    expect(template()).toContain(':state="trendState"');
    expect(template()).toContain(':state="boardState"');
    expect(template()).toContain('v-if="list.notice"');
    expect(template()).toContain('v-if="featuresNotice"');
    // serpCardState speaks of three weeks, which is only true elsewhere.
    expect(page).not.toContain("serpCardState");
  });

  it("shows the empty state only after an answer without keywords", () => {
    const page = source();

    expect(template()).toMatch(/<AppEmptyState\s+v-if="nothingTracked"/);
    expect(page).toContain("() => rankings.value?.summary.trackedCount === 0,");
    expect(page).toContain(
      'rankingsState.value === "ready" ? rankingsRequest.data.value : null',
    );
  });

  it("refreshes everything after keywords were tracked", () => {
    const page = source();

    expect(page).toContain("AppTrackKeywordDialog");
    expect(page).toContain('@tracked="onKeywordsTracked"');
    for (const call of [
      "rankingsRequest.refresh()",
      "trendRequest.refresh()",
      "boardRequest.refresh()",
      "refreshNuxtData(serpCostForecastKey(projectId))",
    ]) {
      expect(page).toContain(call);
    }
  });

  it("shows under each mover list and on the moved tile the days they speak for", () => {
    const page = source();

    expect(page).toContain("movers.value[`${key}AsOf`]");
    expect(template()).toContain(':subtitle="list.asOf"');
    expect(page).toContain("rankingsRequest.data.value.summary.movedOn");
  });

  it("labels the rank distribution and features with the day they were measured", () => {
    const page = source();

    expect(page).toContain("latestDay.value.rankBuckets");
    expect(page).toContain("rankBucketsAsOf");
    expect(page).toContain("latestDay.value.measuredOn");
    expect(page).toContain("serp.overview.featuresAsOf");
    expect(readFileSync("app/utils/serp-section.ts", "utf8")).toContain(
      "serpFeatureLabel(t, feature)",
    );
  });

  it("opens a mover on the 90 days that contain its movement", () => {
    expect(source()).toContain('moverDetailWindow("serp", overviewWindows(');
    expect(source()).toContain("/serp-tracking/rankings/");
    expect(template()).toContain(':to="moverPath(row.id)"');
    // The keyword list, not rankings/, which redirects back here.
    expect(source()).toContain('withFilters("/serp-tracking/keywords")');
  });

  it("takes every visible text from the locale files, in tokens", () => {
    const view = template();

    expect(view).not.toMatch(
      />\s*(Aufschlüsselung|Woche|Datum|Größte|Weitere)\b/,
    );
    expect(source()).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source()).not.toMatch(/\buppercase\b/);
    for (const gone of [
      "AppMetricCard",
      "AppPrototypeTrendChart",
      "AppPrototypeDataTable",
      "AppPrototypePageHeader",
      "AppDistributionBars",
      "AppRankDeltaCell",
      "useChartMetricPreferences",
      "serp.rankings.trend",
      "prototype-screen",
      "prototype-card",
      "prototype-content",
    ]) {
      expect(source()).not.toContain(gone);
    }
  });
});
