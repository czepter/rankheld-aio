import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/search-console/index.vue";
const source = () => readFileSync(pagePath, "utf8");
const template = () => source().slice(source().indexOf("<template>"));
const helper = () =>
  readFileSync("app/utils/search-console-section.ts", "utf8");

describe("Search Console Übersicht", () => {
  it("reads from the top: header, strip, extra strip, charts, lists, the rest", () => {
    const order = [
      "<RhPageHeader",
      "<RhKpiStrip",
      'v-if="extras.length > 0"',
      "Aufschlüsselung",
      'title="Klicks pro Tag"',
      'title="Klicks nach Position"',
      'title="Größte Rückgänge"',
      'title="Top-Seiten"',
      "Viele Impressionen, schwache CTR",
    ].map((needle) => template().indexOf(needle));

    expect(order.every((index) => index > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(template().match(/<RhChartCard/g)).toHaveLength(2);
    expect(template()).toContain("<RhLineChart");
    expect(template()).toContain("<RhStackedBarChart");
  });

  it("puts the further counts into a compact second strip", () => {
    expect(template()).toMatch(
      /<RhKpiStrip\s+v-if="extras\.length > 0"[^>]*:kpis="extras"\s+compact\s*\/>/,
    );
    expect(template()).not.toContain("Weitere Kennzahlen");
    expect(readFileSync("app/components/rh/RhKpiStrip.vue", "utf8")).toContain(
      "compact",
    );
  });

  it("offers Zeitraum and Land only, kept in the URL", () => {
    const page = source();

    expect(page).toContain("AppPrototypeDateRangeFilter");
    expect(page).toContain("PROJECT_PERFORMANCE_COUNTRY_OPTIONS");
    // searchType/device are in the shared filter shape but nothing reads them
    // server-side, so they must not be rendered as controls.
    expect(page).not.toContain("PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS");
    expect(page).not.toContain("PROJECT_PERFORMANCE_DEVICE_OPTIONS");
    expect(page).toContain("normalizeProjectPerformanceFilters(");
    expect(page).toContain(
      "router.replace({ query: visibleFilterQuery(filters) })",
    );
    for (const key of ["country", "startDate", "endDate", "compare"]) {
      expect(page).toContain(`    ${key}: query.${key},`);
    }
  });

  it("fetches through useSectionResource and keeps the 404", () => {
    const page = source();

    for (const resource of [
      '"overview"',
      '"queries"',
      '"pages"',
      '"query-insights"',
      '"annotations"',
    ]) {
      expect(page).toContain(resource);
    }
    expect(page).toContain("useProjectDataFreshness(projectId)");
    expect(page).toContain("await useProjectData();");
    expect(page).not.toContain("useProjectData(projectId");
    expect(page).not.toContain("useAsyncData");
    expect(page).not.toContain("$fetch");
    expect(page).toContain("statusCode: 404");
    expect(page).toContain("useHead(");
  });

  it("binds every block to a request state", () => {
    const page = source();

    for (const state of [
      "overviewState",
      "queriesState",
      "pagesState",
      "insightsState",
    ]) {
      expect(page).toContain(
        `const ${state} = computed(() =>\n  sectionState(`,
      );
    }
    expect(page).toContain("combineStates(\n    queriesState.value,");
    expect(template()).toContain(':state="overviewState"');
    expect(template()).toContain(':state="insightsState"');
    for (const notice of ["lossNotice", "pagesNotice", "opportunitiesNotice"]) {
      expect(template()).toContain(`v-if="${notice}"`);
    }
    expect(template()).toContain("Die Notizen konnten nicht geladen werden.");
  });

  it("shows only the connect card without Search Console", () => {
    const view = template();

    expect(view).toContain('v-if="!connected"');
    expect(view).toContain("Search Console nicht verbunden.");
    expect(view).toContain("`${projectBase}/settings/search-console`");
    expect(view.indexOf("<template v-else>")).toBeLessThan(
      view.indexOf("<RhKpiStrip"),
    );
  });

  it("takes both diagnoses from the server-side aggregation", () => {
    const page = source();

    // Bucketing the capped queries list client-side would describe only its
    // top 500 rows by clicks — biased high, and missing the long tail the
    // opportunities card exists to surface.
    expect(page).toContain('"query-insights",');
    expect(page).toContain("insights.value?.positionBuckets");
    expect(page).toContain("insights.value?.opportunities");
    expect(helper()).not.toContain("positionBuckets.filter");
    expect(page).not.toMatch(/queries\.filter\(\(\w+\) => \w+\.position/);
  });

  it("leaves an opportunity row unlinked when it has no keyword_queries row", () => {
    expect(template()).toContain(
      '<NuxtLink\n                    v-if="row.id"',
    );
    expect(template()).toContain("<template v-else>{{ row.query }}</template>");
  });

  it("uses tokens and none of the old blocks or invented numbers", () => {
    const page = source();

    expect(page).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(page).not.toMatch(/\buppercase\b/);
    expect(page).not.toContain("Annotation");
    for (const gone of [
      "AppMetricCard",
      "AppPrototypeTrendChart",
      "AppPrototypeDataTable",
      "AppPrototypePageHeader",
      "AppDistributionBars",
      "useChartMetricPreferences",
      "performanceSummary",
      "Keyword-Gruppen",
      "prototype-screen",
      "prototype-card",
      "prototype-content",
      "Gerät",
      "Suchanfragen mit Klicks</",
    ]) {
      expect(page).not.toContain(gone);
    }
  });

  it("shows no click change for a top page", () => {
    const rows = helper().slice(
      helper().indexOf("export function topPageRows"),
    );
    expect(rows).not.toContain("page.change}");
    expect(rows).not.toContain("value:");
  });
});
