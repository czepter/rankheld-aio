import { describe, expect, it } from "vitest";

describe("useKeywordRankings composable cache keys", () => {
  it("embeds the date-range filter in the history cache key (query-filter trap)", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync("app/composables/useKeywordRankings.ts", "utf8"),
    );
    // The history key MUST vary with the selected date range, or switching
    // periods would serve stale cached data — the exact bug
    // useProjectData.ts:363-368 documents.
    expect(source).toMatch(
      /history:\$\{projectId\}:\$\{[^}]*keywordId[^}]*\}:\$\{f\.startDate\}:\$\{f\.endDate\}/,
    );
  });

  it("uses the shared GSC date-range/compare filter shape, not a SERP-only range type", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync("app/composables/useKeywordRankings.ts", "utf8"),
    );
    expect(source).toContain("SerpDateFilters");
    expect(source).toContain("ProjectPerformanceFilters");
  });

  it("hands out status and error for rankings, whose default reads as empty", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync("app/composables/useKeywordRankings.ts", "utf8"),
    );
    const rankings = source.slice(
      source.indexOf("export function useKeywordRankings("),
      source.indexOf("export type SerpDateFilters"),
    );
    expect(rankings).toContain("const { data, refresh, error, status } =");
    expect(rankings).toContain("return { data, refresh, error, status };");
  });
});
