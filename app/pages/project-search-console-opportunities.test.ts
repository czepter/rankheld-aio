import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/search-console/opportunities.vue";
const overviewPath = "app/pages/project/[project]/search-console/index.vue";
const page = () => readFileSync(pagePath, "utf8");
const overview = () => readFileSync(overviewPath, "utf8");

describe("Striking-Distance-Seite", () => {
  it("offers Zeitraum and Land only", () => {
    const source = page();

    expect(source).toContain("AppPrototypeDateRangeFilter");
    expect(source).toContain("PROJECT_PERFORMANCE_COUNTRY_OPTIONS");
    // The GSC tables have no device or search-type dimension.
    expect(source).not.toContain("PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS");
    expect(source).not.toContain("PROJECT_PERFORMANCE_DEVICE_OPTIONS");
  });

  it("reads only its own route, not the heavy project bundle", () => {
    const source = page();

    expect(source).toContain("/search-console/opportunities?");
    expect(source).not.toContain("useProjectData");
  });

  it("applies the 28-day default before the shared filter normalizes the query", () => {
    expect(page()).toMatch(
      /normalizeProjectPerformanceFilters\(\s*withStrikingDistanceDefaultRange\(/,
    );
  });

  it("links the query cell to the keyword detail page", () => {
    const source = page();

    expect(source).toContain("projectKeywordQueryPath(projectId");
    expect(source).toContain('link-column-key="query"');
    expect(source).toContain(':row-href="rowHref"');
  });

  it("leaves a row without a keyword id unlinked", () => {
    const source = page();

    // `to` is empty without an id, and rowHref turns an empty `to` into no link.
    expect(source).toContain("row.id\n      ?");
    expect(source).toContain(': "",');
    expect(source).toMatch(
      /typeof row\.to === "string" && row\.to\.length > 0 \? row\.to : undefined/,
    );
  });

  it("names its column the best page, not the target page", () => {
    const source = page();

    expect(source).toContain("opportunities.columns.bestPage");
    expect(source).not.toContain("Ziel-Seite");
  });

  it("shows the freshness line: window, comparison, data-through and sync date", () => {
    const source = page();

    for (const key of [
      "opportunities.window",
      "opportunities.comparison",
      "opportunities.dataThrough",
      "opportunities.lastSync",
    ]) {
      expect(source).toContain(key);
    }
  });

  it("shows the clamp and the country hints only when they apply", () => {
    const source = page();

    expect(source).toContain('v-if="data.windowClamped"');
    expect(source).toContain("performanceFilters.country !== 'all'");
  });

  it("shows a failed request as failed, without a freshness line", () => {
    const source = page();

    expect(source).toContain("sectionState(status.value, data.value)");
    expect(source).toContain(':state="listState"');
    expect(
      source.indexOf(`<template v-if="listState === 'ready'">`),
    ).toBeLessThan(source.indexOf("freshnessParts.join"));
  });

  it("does not call a cut list the total", () => {
    expect(page()).toContain(
      "data.value.totalMatches > data.value.rows.length",
    );
  });

  it("takes every text from the locale files", () => {
    const source = page();

    // Visible German words must not be hard-coded in the template.
    expect(source).not.toMatch(/>\s*(Suchanfrage|Impressionen|Klicks)\s*</);
    expect(source).toContain("useI18n()");
  });
});

describe("Übersicht verlinkt auf Striking Distance", () => {
  it("links with country and comparison only, never with dates", () => {
    const source = overview();

    expect(source).toContain("/search-console/opportunities?");
    expect(source).toContain("strikingDistanceQueryString");
    expect(source).toMatch(
      /new URLSearchParams\(\{\s*country: normalizedFilterQuery\.value\.country,\s*compare: normalizedFilterQuery\.value\.compare,\s*\}\)/,
    );
    expect(source).not.toMatch(
      /opportunities\?\$\{(?:filterQueryString|normalizedFilterQuery)/,
    );
  });

  it("takes the link text from the locale files", () => {
    expect(overview()).toContain('$t("opportunities.linkFromOverview")');
  });
});
