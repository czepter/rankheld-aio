import { describe, expect, it, vi } from "vitest";

import {
  RANKHELD_USER_TOOL_DEFS,
  requireUserScope,
  userAuthFromCtx,
} from "../tool-defs";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";
import { MCP_SCOPES, type McpScope } from "#server/utils/mcp/metadata";

// Stub the handler factory so the scope-gate table test below can never
// reach the DB: every def's run() should reject on the missing-scope check
// *before* touching a handler, and this mock makes that assumption
// unmistakable in a failure (a handler call would resolve, not throw).
vi.mock("#server/utils/mcp/tools/handlers", () => ({
  createRankheldMcpToolHandlers: () => ({
    rankheld_list_projects: vi.fn().mockResolvedValue({ projects: [] }),
    rankheld_get_project_context: vi.fn().mockResolvedValue({}),
    rankheld_analyze_performance: vi.fn().mockResolvedValue({}),
    rankheld_get_serp_keyword_history: vi
      .fn()
      .mockResolvedValue({ status: "not_found" }),
    rankheld_search_serp_locations: vi.fn().mockResolvedValue({}),
    rankheld_list_serp_keywords: vi.fn().mockResolvedValue({ keywords: [] }),
    rankheld_add_serp_keywords: vi.fn().mockResolvedValue({}),
    rankheld_list_own_profiles: vi.fn().mockResolvedValue({ urls: [] }),
    rankheld_add_own_profiles: vi.fn().mockResolvedValue({}),
    rankheld_remove_own_profiles: vi.fn().mockResolvedValue({}),
    rankheld_list_recommendations: vi.fn().mockResolvedValue({ cards: [] }),
    rankheld_list_sync_events: vi.fn().mockResolvedValue({ events: [] }),
    rankheld_get_annotation_timeline: vi
      .fn()
      .mockResolvedValue({ annotations: [] }),
    rankheld_get_measure_board: vi.fn().mockResolvedValue({ measures: [] }),
    rankheld_create_annotation: vi.fn().mockResolvedValue({ cuid: "a1" }),
    rankheld_update_annotation: vi.fn().mockResolvedValue({ cuid: "a1" }),
    rankheld_set_project_context: vi.fn().mockResolvedValue({}),
    rankheld_set_keyword_target_page: vi.fn().mockResolvedValue({}),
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
  it("defines all 18 tools; reads non-destructive, writes destructive", () => {
    expect(RANKHELD_USER_TOOL_DEFS).toHaveLength(18);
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

  it("requireUserScope throws when the scope is absent", () => {
    expect(() =>
      requireUserScope(
        ctx(["rankheld:project:read"]),
        "rankheld:annotation:write",
      ),
    ).toThrow();
    expect(() =>
      requireUserScope(
        ctx(["rankheld:annotation:write"]),
        "rankheld:annotation:write",
      ),
    ).not.toThrow();
  });

  it("run() enforces scope before calling the handler", async () => {
    const def = RANKHELD_USER_TOOL_DEFS.find(
      (d) => d.name === "rankheld_create_annotation",
    )!;
    await expect(
      def.run({
        input: {
          project_cuid: "p",
          date: "2026-01-01",
          note: "n",
          kind: "measure",
          keywords: [],
          pages: [],
        },
        ctx: ctx(["rankheld:project:read"]),
      }),
    ).rejects.toThrow();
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
    rankheld_list_recommendations: { project_cuid: "p1" },
    rankheld_list_sync_events: { project_cuid: "p1" },
    rankheld_get_annotation_timeline: { project_cuid: "p1" },
    rankheld_get_measure_board: { project_cuid: "p1" },
    rankheld_create_annotation: {
      project_cuid: "p1",
      date: "2026-01-01",
      note: "n",
    },
    rankheld_update_annotation: { annotation_cuid: "a1" },
    rankheld_set_project_context: {
      project_cuid: "p1",
      context_key: "k",
      content: "c",
    },
    rankheld_set_keyword_target_page: {
      project_cuid: "p1",
      target_page_cuid: "t1",
    },
  };

  // Expected scope→tool mapping, matched to each tool file's
  // `requireUserScope(ctx, "...")` call. This test locks that mapping so a
  // copy-paste scope swap between tool defs fails.
  const EXPECTED_SCOPE: Record<string, McpScope> = {
    rankheld_list_projects: "rankheld:project:read",
    rankheld_get_project_context: "rankheld:project:read",
    rankheld_analyze_performance: "rankheld:analysis:read",
    rankheld_get_serp_keyword_history: "rankheld:analysis:read",
    rankheld_search_serp_locations: "rankheld:analysis:read",
    rankheld_list_serp_keywords: "rankheld:analysis:read",
    rankheld_add_serp_keywords: "rankheld:keyword:write",
    rankheld_list_own_profiles: "rankheld:analysis:read",
    rankheld_add_own_profiles: "rankheld:keyword:write",
    rankheld_remove_own_profiles: "rankheld:keyword:write",
    rankheld_list_recommendations: "rankheld:analysis:read",
    rankheld_list_sync_events: "rankheld:analysis:read",
    rankheld_get_annotation_timeline: "rankheld:analysis:read",
    rankheld_get_measure_board: "rankheld:analysis:read",
    rankheld_create_annotation: "rankheld:annotation:write",
    rankheld_update_annotation: "rankheld:annotation:write",
    rankheld_set_project_context: "rankheld:context:write",
    rankheld_set_keyword_target_page: "rankheld:keyword:write",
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

      await expect(
        def.run({ input, ctx: ctx(scopesWithoutRequired) }),
      ).rejects.toThrow(`Missing required scope: ${requiredScope}`);
    },
  );
});
