import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/onpage/index.vue";
const source = () => readFileSync(pagePath, "utf8");
const template = () => source().slice(source().indexOf("<template>"));

describe("OnPage Übersicht", () => {
  it("reads from the top: header, strip, charts, lists", () => {
    const order = [
      "<RhPageHeader",
      "<RhKpiStrip",
      "<AppOnpageLighthouse",
      't("onpageOverview.breakdown")',
      `:title="t('onpageOverview.notOkTitle')"`,
      'title="Core Web Vitals"',
      `:title="t('onpageOverview.problemsByType')"`,
      'title="Sitemaps"',
    ].map((needle) => template().indexOf(needle));

    expect(order.every((index) => index > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(template().match(/<RhChartCard/g)).toHaveLength(2);
    expect(template()).toContain("<RhStackedBarChart");
    expect(template()).toContain("<RhLineChart");
  });

  it("fetches through useSectionResource, with the project list only", () => {
    const page = source();

    for (const resource of [
      '"onpage-trend"',
      '"pages/technical"',
      '"cwv"',
      '"sitemaps"',
      '"annotations"',
    ]) {
      expect(page).toContain(resource);
    }
    expect(page).toContain("useSectionResource<");
    expect(page).toContain("await useProjectData();");
    expect(page).not.toContain("useProjectData(projectId");
    expect(page).not.toContain("useAsyncData");
    expect(page).not.toContain("$fetch");
    // OnPage does not need Search Console.
    expect(page).not.toContain("gscConnected");
  });

  it("does not await the sitemaps, which can be slow", () => {
    const page = source();

    expect(page.indexOf('"sitemaps",')).toBeLessThan(
      page.indexOf("await Promise.all("),
    );
    expect(page).toContain("const sitemapsRequest = useSectionResource");
  });

  it("binds every block to a request state", () => {
    const page = source();

    for (const state of [
      "trendState",
      "pagesState",
      "cwvState",
      "sitemapsState",
    ]) {
      expect(page).toContain(
        `const ${state} = computed(() =>\n  sectionState(`,
      );
    }
    expect(template().match(/:state="trendState"/g)).toHaveLength(2);
    expect(page).toContain("trendState: trendState.value,");
    expect(page).toContain("pagesState: pagesState.value,");
    expect(template()).toContain('v-if="problemsNotice"');
    expect(template()).toContain('v-if="sitemapsNotice"');
    expect(template()).toContain(
      '{{ t("onpageOverview.shares") }}: {{ stateText(cwvState, t) }}',
    );
    expect(template()).toContain("p75: {{ stateText(trendState, t) }}");
    expect(page).toContain('stateText("failed", t)');
    expect(template()).toContain('{{ t("searchConsole.notesFailed") }}');
  });

  it("uses tokens and none of the old blocks", () => {
    const page = source();

    expect(page).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(page).not.toMatch(/\buppercase\b/);
    expect(page).not.toContain("Annotation");
    for (const gone of [
      "AppMetricCard",
      "AppPrototypeTrendChart",
      "AppPrototypeDataTable",
      "AppPrototypePageHeader",
      "AppCwvDistribution",
      "AppDistributionBars",
      "useChartMetricPreferences",
      "prototype-screen",
      "prototype-card",
      "prototype-content",
      "page-groups",
    ]) {
      expect(page).not.toContain(gone);
    }
  });

  it("keeps the period in the URL and offers no other filter", () => {
    const page = source();

    expect(page).toContain("normalizeProjectPerformanceFilters(");
    expect(page).toContain("AppPrototypeDateRangeFilter");
    expect(page).not.toContain("AppPrototypeSelectFilter");
    expect(page).toContain("router.replace({ query:");
    expect(page).toContain(
      "localePath(`${projectBase}${path}?${filterQueryString.value}`)",
    );
  });

  it("takes the series from the rollup, never from a live event replay", () => {
    expect(source()).toContain("statusStack(onpage.value?.trend ?? [], t)");
    expect(source()).toContain("cwvGoodLine(onpage.value?.trend ?? [])");
    expect(source()).not.toContain("page_state_events");
  });

  it("invents no crawl and claims no device", () => {
    for (const gone of ["Crawl", 'mobil"', ", mobil", "Offene Probleme"]) {
      expect(template()).not.toContain(gone);
    }
  });
});
