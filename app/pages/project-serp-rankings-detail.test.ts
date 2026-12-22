import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

const view = read("app/components/app/KeywordDetailView.vue");
const composable = read("app/composables/useKeywordDetailPage.ts");
const model = read("app/utils/keyword-detail-model.ts");
const features = read("app/components/app/KeywordDetailFeatures.vue");
/* Shared with the public keyword page. */
const match = read("shared/utils/serp-presence.ts");

describe("SERP keyword detail page", () => {
  it("draws one chart with a metric switch, open on the position", () => {
    expect(view).toContain(
      'const chartMetric = ref<string | null>("position")',
    );
    expect(view).toContain('v-model:metric="chartMetric"');
  });

  it("still surfaces the SERP snapshot", () => {
    expect(view).toContain("AppSerpSnapshotList");
  });

  it("uses useKeywordRankingDetail for data loading", () => {
    expect(composable).toContain("useKeywordRankingDetail(");
  });

  it("reuses the exact GSC date-range/compare mechanism instead of a second, SERP-only picker", () => {
    expect(view).toContain("AppPrototypeDateRangeFilter");
    expect(composable).toContain("normalizeProjectPerformanceFilters(");
    expect(view).not.toContain("AppSerpRangeSwitcher");
  });

  it("shows a period-over-period avgPosition delta beside the average", () => {
    expect(model).toContain("avgPositionDelta");
  });

  it("shows feature ownership, not just presence", () => {
    expect(features).toContain(":ownership=");
    expect(features).toContain("featureOwnership");
  });

  it("uses the feature block's page position for owned features, not the block-internal item rank", () => {
    // item.rank is a citation/listing index inside its own block, not a SERP
    // position. blockRankAbsolute is the real page position (or null when
    // unknown, in which case no position claim is shown at all).
    expect(match).toContain("byType.set(item.type, item.blockRankAbsolute)");
    expect(match).not.toContain("byType.set(item.type, item.rank)");
    expect(features).toContain("ownedSerpFeatures(");
  });
});
