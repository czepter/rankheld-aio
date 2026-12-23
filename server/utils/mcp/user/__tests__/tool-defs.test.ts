import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import {
  RANKHELD_USER_MCP_INSTRUCTIONS,
  RANKHELD_USER_TOOL_DEFS,
  userAuthFromCtx,
} from "../tool-defs";
import {
  wrapTool,
  type ToolRunContext,
} from "#server/utils/mcp/sdk/tool-wrapper";
import { MCP_SCOPES, type McpScope } from "#server/utils/mcp/metadata";

// Stub the handler factory so the scope-gate table test below can never
// reach the DB: every call should be refused on the missing scope *before*
// the guard looks up a project or touches a handler.
vi.mock("#server/utils/mcp/tools/handlers", () => ({
  createRankheldMcpToolHandlers: () => ({
    rankheld_list_projects: vi.fn().mockResolvedValue({ projects: [] }),
    rankheld_get_project_context: vi.fn().mockResolvedValue({}),
    rankheld_analyze_performance: vi.fn().mockResolvedValue({}),
    rankheld_get_serp_keyword_history: vi
      .fn()
      .mockResolvedValue({ status: "not_found" }),
    rankheld_list_paa_questions: vi.fn().mockResolvedValue({ questions: [] }),
    rankheld_fetch_paa: vi.fn().mockResolvedValue({ questions: [] }),
    rankheld_list_paa_lookups: vi.fn().mockResolvedValue({ lookups: [] }),
    rankheld_search_serp_locations: vi.fn().mockResolvedValue({}),
    rankheld_list_serp_keywords: vi.fn().mockResolvedValue({ keywords: [] }),
    rankheld_add_serp_keywords: vi.fn().mockResolvedValue({}),
    rankheld_list_own_profiles: vi.fn().mockResolvedValue({ urls: [] }),
    rankheld_add_own_profiles: vi.fn().mockResolvedValue({}),
    rankheld_remove_own_profiles: vi.fn().mockResolvedValue({}),
    rankheld_list_recommendations: vi.fn().mockResolvedValue({ cards: [] }),
    rankheld_list_onpage_problem_urls: vi.fn().mockResolvedValue({ urls: [] }),
    rankheld_analytics_report: vi.fn().mockResolvedValue({ rows: [] }),
    rankheld_list_page_opportunities: vi.fn().mockResolvedValue({ rows: [] }),
    rankheld_list_sync_events: vi.fn().mockResolvedValue({ events: [] }),
    rankheld_get_annotation_timeline: vi
      .fn()
      .mockResolvedValue({ annotations: [] }),
    rankheld_get_measure_board: vi.fn().mockResolvedValue({ measures: [] }),
    rankheld_create_annotation: vi.fn().mockResolvedValue({ cuid: "a1" }),
    rankheld_update_annotation: vi.fn().mockResolvedValue({ cuid: "a1" }),
    rankheld_set_project_context: vi.fn().mockResolvedValue({}),
    rankheld_set_keyword_target_page: vi.fn().mockResolvedValue({}),
    rankheld_inspect_urls: vi.fn().mockResolvedValue({ results: [] }),
    rankheld_get_url_inspections: vi.fn().mockResolvedValue({ items: [] }),
  }),
}));

function ctx(scopes: string[]): ToolRunContext {
  return {
    principal: { kind: "user", userId: "u1", clientId: "c1", scopes },
    sessionId: "s1",
    requestId: "r1",
    secret: "x",
    nowMs: () => 0,
  };
}

describe("RANKHELD_USER_TOOL_DEFS", () => {
  // Completeness of the registry is checked by isolation-registry.test.ts.
  it("marks reads non-destructive and writes destructive", () => {
    const byName = Object.fromEntries(
      RANKHELD_USER_TOOL_DEFS.map((d) => [d.name, d]),
    );
    expect(byName.rankheld_list_projects.destructive).toBe(false);
    expect(byName.rankheld_create_annotation.destructive).toBe(true);
  });

  it("asks for confirmation before adding billed SERP keywords", () => {
    const def = RANKHELD_USER_TOOL_DEFS.find(
      (d) => d.name === "rankheld_add_serp_keywords",
    )!;
    expect(def.destructive).toBe(true);
    expect(def.annotations).toMatchObject({ destructiveHint: true });
  });

  it("tells callers which time window the SERP history values cover", () => {
    const def = RANKHELD_USER_TOOL_DEFS.find(
      (d) => d.name === "rankheld_get_serp_keyword_history",
    )!;
    expect(def.description).toContain(
      "gscAvgPosition and gscClicks always cover the last 28 days up to today, independent of date_range; features reflect the latest measurement only.",
    );
  });

  it("userAuthFromCtx maps a user principal to McpRequestAuth", () => {
    const auth = userAuthFromCtx(ctx(["rankheld:project:read"]));
    expect(auth.userId).toBe("u1");
    expect(auth.clientId).toBe("c1");
    expect(auth.scopes).toContain("rankheld:project:read");
  });

  // Minimal valid input per tool, so a rejected run() is due to the scope
  // gate and not to schema validation. `rankheld_analyze_performance` takes
  // a nested `date_range: { from, to }`, not flat `from`/`to`.
  const MINIMAL_INPUT: Record<string, unknown> = {
    rankheld_list_projects: {},
    rankheld_get_project_context: { project_cuid: "p1" },
    rankheld_analyze_performance: {
      project_cuid: "p1",
      date_range: { from: "2026-01-01", to: "2026-01-02" },
    },
    rankheld_get_serp_keyword_history: {
      project_cuid: "p1",
      keyword: "laufschuhe herren",
      date_range: { from: "2026-01-01", to: "2026-01-02" },
    },
    rankheld_search_serp_locations: {},
    rankheld_list_serp_keywords: { project_cuid: "p1" },
    rankheld_add_serp_keywords: { project_cuid: "p1", keywords: ["k"] },
    rankheld_list_own_profiles: { project_cuid: "p1" },
    rankheld_add_own_profiles: { project_cuid: "p1", urls: ["x.com/a"] },
    rankheld_remove_own_profiles: { project_cuid: "p1", urls: ["x.com/a"] },
    rankheld_list_paa_questions: { project_cuid: "p1" },
    rankheld_fetch_paa: { project_cuid: "p1", keyword: "k" },
    rankheld_list_paa_lookups: { project_cuid: "p1" },
    rankheld_list_recommendations: { project_cuid: "p1" },
    rankheld_list_onpage_problem_urls: {
      project_cuid: "p1",
      problem: "httpError",
    },
    rankheld_analytics_report: {
      project_cuid: "p1",
      report: "organic_summary",
      date_range: { from: "2026-01-01", to: "2026-01-31" },
    },
    rankheld_list_page_opportunities: { project_cuid: "p1" },
    rankheld_list_sync_events: { project_cuid: "p1" },
    rankheld_get_annotation_timeline: { project_cuid: "p1" },
    rankheld_get_measure_board: { project_cuid: "p1" },
    rankheld_create_annotation: {
      project_cuid: "p1",
      date: "2026-01-01",
      note: "n",
    },
    rankheld_update_annotation: {
      project_cuid: "p1",
      annotation_cuid: "a1",
    },
    rankheld_set_project_context: {
      project_cuid: "p1",
      context_key: "k",
      content: "c",
    },
    rankheld_submit_indexnow: {
      project_cuid: "p1",
      urls: ["https://example.com/a"],
    },
    rankheld_get_indexnow_status: { project_cuid: "p1" },
    rankheld_get_bing_performance: { project_cuid: "p1", dimension: "query" },
    rankheld_get_bing_crawl: { project_cuid: "p1" },
    rankheld_submit_urls_bing: {
      project_cuid: "p1",
      urls: ["https://example.com/a"],
    },
    rankheld_set_keyword_target_page: {
      project_cuid: "p1",
      target_page_cuid: "t1",
    },
    rankheld_inspect_urls: {
      project_cuid: "p1",
      urls: ["https://example.com/a"],
    },
    rankheld_get_url_inspections: { project_cuid: "p1" },
    rankheld_list_page_comparisons: {
      project_cuid: "p1",
      tracked_keyword_cuid: "k1",
    },
    rankheld_get_page_comparison: {
      project_cuid: "p1",
      page_comparison_cuid: "c1",
    },
    rankheld_get_page_comparison_candidates: {
      project_cuid: "p1",
      tracked_keyword_cuid: "k1",
    },
    rankheld_start_page_comparison: {
      project_cuid: "p1",
      tracked_keyword_cuid: "k1",
      own_url: "https://example.com/a",
      rival_urls: ["https://rival.example/b"],
    },
    rankheld_fetch_page_comparison_backlinks: {
      project_cuid: "p1",
      page_comparison_cuid: "c1",
    },
    rankheld_create_comparison_measure: {
      project_cuid: "p1",
      page_comparison_cuid: "c1",
      gap_key: "wordCount",
      title: "Mehr Text",
    },
  };

  // Expected scope→tool mapping. This test locks each def's `scope` so a
  // copy-paste scope swap between tool defs fails.
  const EXPECTED_SCOPE: Record<string, McpScope> = {
    rankheld_list_projects: "rankheld:project:read",
    rankheld_get_project_context: "rankheld:project:read",
    rankheld_analyze_performance: "rankheld:analysis:read",
    rankheld_get_serp_keyword_history: "rankheld:analysis:read",
    rankheld_list_paa_questions: "rankheld:analysis:read",
    rankheld_fetch_paa: "rankheld:keyword:write",
    rankheld_list_paa_lookups: "rankheld:analysis:read",
    rankheld_search_serp_locations: "rankheld:analysis:read",
    rankheld_list_serp_keywords: "rankheld:analysis:read",
    rankheld_add_serp_keywords: "rankheld:keyword:write",
    rankheld_list_own_profiles: "rankheld:analysis:read",
    rankheld_add_own_profiles: "rankheld:keyword:write",
    rankheld_remove_own_profiles: "rankheld:keyword:write",
    rankheld_list_recommendations: "rankheld:analysis:read",
    rankheld_list_onpage_problem_urls: "rankheld:analysis:read",
    rankheld_analytics_report: "rankheld:analytics:read",
    rankheld_list_page_opportunities: "rankheld:analytics:read",
    rankheld_list_sync_events: "rankheld:analysis:read",
    rankheld_get_annotation_timeline: "rankheld:analysis:read",
    rankheld_get_measure_board: "rankheld:analysis:read",
    rankheld_create_annotation: "rankheld:annotation:write",
    rankheld_update_annotation: "rankheld:annotation:write",
    rankheld_set_project_context: "rankheld:context:write",
    rankheld_set_keyword_target_page: "rankheld:keyword:write",
    rankheld_inspect_urls: "rankheld:indexing:write",
    rankheld_get_url_inspections: "rankheld:project:read",
    rankheld_submit_indexnow: "rankheld:indexing:write",
    rankheld_get_indexnow_status: "rankheld:project:read",
    rankheld_get_bing_performance: "rankheld:project:read",
    rankheld_get_bing_crawl: "rankheld:project:read",
    rankheld_submit_urls_bing: "rankheld:indexing:write",
    rankheld_list_page_comparisons: "rankheld:analysis:read",
    rankheld_get_page_comparison: "rankheld:analysis:read",
    rankheld_get_page_comparison_candidates: "rankheld:analysis:read",
    rankheld_start_page_comparison: "rankheld:keyword:write",
    rankheld_fetch_page_comparison_backlinks: "rankheld:keyword:write",
    rankheld_create_comparison_measure: "rankheld:annotation:write",
  };

  it.each(RANKHELD_USER_TOOL_DEFS.map((def) => [def.name, def] as const))(
    "%s rejects when its required scope is the only one missing",
    async (name, def) => {
      const requiredScope = EXPECTED_SCOPE[name];
      expect(requiredScope).toBeDefined();
      const scopesWithoutRequired = MCP_SCOPES.filter(
        (s) => s !== requiredScope,
      );
      expect(scopesWithoutRequired).toHaveLength(MCP_SCOPES.length - 1);

      const input = MINIMAL_INPUT[name];
      expect(input).toBeDefined();
      expect(def.scope).toBe(requiredScope);

      const result = await wrapTool(def, {
        audit: { insert: async () => {} },
      })(input, ctx(scopesWithoutRequired));
      expect(result).toEqual({
        content: [
          { type: "text", text: `Missing required scope: ${requiredScope}` },
        ],
        isError: true,
      });
    },
  );
});

describe("texts about the analytics scope", () => {
  const consentPage = readFileSync(
    new URL("../../../../../app/pages/oauth-consent.vue", import.meta.url),
    "utf8",
  );
  const label = /"rankheld:analytics:read":\s*"([^"]+)"/.exec(consentPage)?.[1];

  it.each(["Google Analytics", "Matomo", "Plausible", "Umami"])(
    "%s is named by the instructions, not by the consent page",
    (source) => {
      expect(RANKHELD_USER_MCP_INSTRUCTIONS).toContain(source);
      // Testers cannot connect a source (RANKH-111): the consent page names none.
      expect(label).not.toContain(source);
    },
  );

  it("say on the consent page what may be read", () => {
    expect(label).toBe("Read the analytics data of your projects");
  });
});
