import { describe, expect, it } from "vitest";

describe("useKeywordRankings composable cache keys", () => {
  it("embeds the range filter in the history cache key (query-filter trap)", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync("app/composables/useKeywordRankings.ts", "utf8"),
    );
    // The history key MUST vary with range, or switching 7d/90d/1y would serve
    // stale cached data — the exact bug useProjectData.ts:363-368 documents.
    expect(source).toMatch(/history:\$\{projectId\}:\$\{[^}]*keywordId[^}]*\}:\$\{[^}]*range/);
  });
});
