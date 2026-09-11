import { describe, expect, it } from "vitest";

import {
  defaultUserPropertyValue,
  normalizeUserPropertyValue,
  parseUserPropertyKey,
} from "#server/services/users/properties";
import {
  PROJECT_ONPAGE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_ONPAGE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_ONPAGE_TREND_LINE_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_TREND_LINE_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_TREND_LINE_PROPERTY_KEY,
  PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
} from "~~/shared/utils/project-performance-chart";

describe("user properties", () => {
  it("accepts only known user property keys", () => {
    expect(
      parseUserPropertyKey(PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY),
    ).toBe(PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY);
    expect(
      parseUserPropertyKey(PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY),
    ).toBe(PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY);
    expect(
      parseUserPropertyKey(PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY),
    ).toBe(PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY);
    expect(
      parseUserPropertyKey(PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY),
    ).toBe(PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY);
    expect(
      parseUserPropertyKey(
        PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
      ),
    ).toBe(PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY);
    expect(
      parseUserPropertyKey(
        PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
      ),
    ).toBe(PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY);
    expect(parseUserPropertyKey("unknown")).toBeNull();
  });

  it("accepts and normalizes the overview board keys", () => {
    for (const key of [
      PROJECT_ONPAGE_SELECTED_METRICS_PROPERTY_KEY,
      PROJECT_SEARCH_CONSOLE_SELECTED_METRICS_PROPERTY_KEY,
      PROJECT_SERP_OVERVIEW_SELECTED_METRICS_PROPERTY_KEY,
      PROJECT_ONPAGE_CHART_SCALE_PROPERTY_KEY,
      PROJECT_SEARCH_CONSOLE_CHART_SCALE_PROPERTY_KEY,
      PROJECT_SERP_OVERVIEW_CHART_SCALE_PROPERTY_KEY,
      PROJECT_ONPAGE_TREND_LINE_PROPERTY_KEY,
      PROJECT_SEARCH_CONSOLE_TREND_LINE_PROPERTY_KEY,
      PROJECT_SERP_OVERVIEW_TREND_LINE_PROPERTY_KEY,
    ]) {
      expect(parseUserPropertyKey(key)).toBe(key);
    }
    expect(
      normalizeUserPropertyValue(
        PROJECT_SERP_OVERVIEW_TREND_LINE_PROPERTY_KEY,
        "yes",
      ),
    ).toBe(false);
    expect(
      defaultUserPropertyValue(PROJECT_ONPAGE_SELECTED_METRICS_PROPERTY_KEY),
    ).toBeNull();
  });

  it("normalizes the persisted performance metric selection", () => {
    expect(
      normalizeUserPropertyValue(
        PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY,
        ["ctr", "invalid", "clicks", "ctr"],
      ),
    ).toEqual(["clicks", "ctr"]);

    expect(
      defaultUserPropertyValue(
        PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY,
      ),
    ).toEqual(["clicks", "impressions"]);
    expect(
      defaultUserPropertyValue(
        PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
      ),
    ).toEqual(["clicks", "impressions"]);
    expect(
      defaultUserPropertyValue(
        PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
      ),
    ).toEqual(["clicks", "impressions"]);
    expect(
      normalizeUserPropertyValue(
        PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
        ["position", "impressions", "position"],
      ),
    ).toEqual(["impressions", "position"]);
  });

  it("normalizes the persisted performance chart scale", () => {
    expect(
      defaultUserPropertyValue(PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY),
    ).toBeNull();
    expect(
      normalizeUserPropertyValue(
        PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY,
        "week",
      ),
    ).toBe("week");
    expect(
      normalizeUserPropertyValue(
        PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY,
        "invalid",
      ),
    ).toBe("day");
  });

  it("normalizes the persisted SERP keyword detail chart scale", () => {
    expect(
      defaultUserPropertyValue(
        PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
      ),
    ).toBeNull();
    expect(
      normalizeUserPropertyValue(
        PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
        "week",
      ),
    ).toBe("week");
    expect(
      normalizeUserPropertyValue(
        PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
        "invalid",
      ),
    ).toBe("day");
  });

  it("defaults the SERP keyword detail metric selection to null, not the shared default", () => {
    // Deliberately null, not DEFAULT_SELECTED_PERFORMANCE_METRICS: the
    // keyword detail page's own readStoredMetrics helper only applies its
    // ["exactRank"] default when the server hands back nothing stored yet.
    expect(
      defaultUserPropertyValue(
        PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
      ),
    ).toBeNull();
    expect(
      normalizeUserPropertyValue(
        PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
        ["exactRank", "invalid", "avgRankRolling", "exactRank"],
      ),
    ).toEqual(["exactRank", "avgRankRolling"]);
  });
});
