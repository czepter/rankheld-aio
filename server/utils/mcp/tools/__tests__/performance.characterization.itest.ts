import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { McpRequestAuth } from "#server/utils/mcp/auth";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import {
  makeDailyPage,
  makeDailyQuery,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const FIXED_NOW = new Date("2026-07-20T12:00:00.000Z");

const authFor = (userId: string): McpRequestAuth => ({
  userId,
  clientId: "characterization-client",
  scopes: [],
  resource: "https://example.com/mcp",
  tokenId: "characterization-token",
});

describeIntegration("MCP performance tool characterization", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("matches the committed winners/losers contract for mixed focus, with rows seeded on both sides of the window boundary", async () => {
    try {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "mcp-perf-char-user" });
        const project = await makeProject({
          userId: user.id,
          cuid: "mcp-perf-char-project",
          name: "Perf Char Project",
          rootUrl: "https://perf-char.example.com",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: user.id,
          propertyUrl: "sc-domain:perf-char.example.com",
        });

        // Window under test is 2026-07-10..2026-07-15 inclusive. Seed one row
        // just before the window, two inside it (on both boundary dates), and
        // one just after — the boundary is contract, not incidental.
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-09",
          query: "alpha",
          clicks: 100,
          impressions: 1000,
          ctr: 0.1,
          position: 1,
        });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-10",
          query: "alpha",
          clicks: 10,
          impressions: 100,
          ctr: 0.1,
          position: 5,
        });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-15",
          query: "alpha",
          clicks: 20,
          impressions: 200,
          ctr: 0.1,
          position: 3,
        });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-16",
          query: "alpha",
          clicks: 999,
          impressions: 9999,
          ctr: 0.1,
          position: 1,
        });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-12",
          query: "beta",
          clicks: 5,
          impressions: 50,
          ctr: 0.1,
          position: 8,
        });
        // impressions=0 row: included in winners (unfiltered), excluded from
        // losers (topLosers filters impressions > 0) — that asymmetry is
        // frozen contract, not something to "fix" here.
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-12",
          query: "gamma",
          clicks: 0,
          impressions: 0,
          ctr: 0,
          position: 0,
        });

        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-09",
          pageUrl: "https://perf-char.example.com/out-of-range",
          clicks: 500,
          impressions: 5000,
          ctr: 0.1,
          position: 1,
        });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-10",
          pageUrl: "https://perf-char.example.com/home",
          clicks: 30,
          impressions: 300,
          ctr: 0.1,
          position: 2,
        });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-15",
          pageUrl: "https://perf-char.example.com/home",
          clicks: 40,
          impressions: 400,
          ctr: 0.1,
          position: 4,
        });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-12",
          pageUrl: "https://perf-char.example.com/blog",
          clicks: 15,
          impressions: 150,
          ctr: 0.1,
          position: 6,
        });

        const handlers = createRankheldMcpToolHandlers();
        const auth = authFor(user.id);

        const result = await handlers.rankheld_analyze_performance({
          input: {
            project_cuid: project.cuid,
            date_range: { from: "2026-07-10", to: "2026-07-15" },
            focus: "mixed",
          },
          auth,
        });

        // Hand-computed check on the "alpha" query aggregate (the two
        // in-window rows only — 2026-07-09 and 2026-07-16 must NOT
        // contribute): clicks 10+20=30, impressions 100+200=300,
        // ctr average (0.1+0.1)/2=0.1, position average (5+3)/2=4.
        const alphaWinner = (
          result.winners as Array<{ value: string; clicks: number }>
        ).find((row) => row.value === "alpha");
        expect(alphaWinner).toMatchObject({
          clicks: 30,
          impressions: 300,
          ctr: 0.1,
          position: 4,
        });

        expect({
          ...result,
          winners: [...(result.winners as unknown[])].sort((a, b) =>
            JSON.stringify(a).localeCompare(JSON.stringify(b)),
          ),
          losers: [...(result.losers as unknown[])].sort((a, b) =>
            JSON.stringify(a).localeCompare(JSON.stringify(b)),
          ),
        }).toMatchSnapshot();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("matches the committed contract for queries-only focus (a different code path than mixed)", async () => {
    try {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "mcp-perf-char-q-user" });
        const project = await makeProject({
          userId: user.id,
          cuid: "mcp-perf-char-q-project",
          name: "Perf Char Queries Project",
          rootUrl: "https://perf-char-q.example.com",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: user.id,
          propertyUrl: "sc-domain:perf-char-q.example.com",
        });

        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-10",
          query: "solo-query",
          clicks: 7,
          impressions: 70,
          ctr: 0.1,
          position: 2,
        });
        // A page row that must NOT appear when focus is "queries".
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-10",
          pageUrl: "https://perf-char-q.example.com/should-not-appear",
          clicks: 900,
          impressions: 9000,
          ctr: 0.1,
          position: 1,
        });

        const handlers = createRankheldMcpToolHandlers();
        const auth = authFor(user.id);

        const result = await handlers.rankheld_analyze_performance({
          input: {
            project_cuid: project.cuid,
            date_range: { from: "2026-07-10", to: "2026-07-15" },
            focus: "queries",
          },
          auth,
        });

        expect(
          (result.losers as Array<{ type: string }>).every(
            (row) => row.type === "query",
          ),
        ).toBe(true);
        expect(
          (result.winners as Array<{ type: string }>).every(
            (row) => row.type === "query",
          ),
        ).toBe(true);

        expect(result).toMatchSnapshot();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("warns instead of throwing when no GSC property is linked to the project", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "mcp-perf-char-noprop-user" });
      const project = await makeProject({
        userId: user.id,
        cuid: "mcp-perf-char-noprop-project",
        name: "Perf Char No Property Project",
        rootUrl: "https://perf-char-noprop.example.com",
      });

      const handlers = createRankheldMcpToolHandlers();
      const auth = authFor(user.id);

      const result = await handlers.rankheld_analyze_performance({
        input: {
          project_cuid: project.cuid,
          date_range: { from: "2026-07-10", to: "2026-07-15" },
          focus: "mixed",
        },
        auth,
      });

      expect(result).toMatchSnapshot();
    });
  });

  it("refuses a project owned by someone else", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const intruder = await makeUser();
      const project = await makeProject({ userId: owner.id });

      const handlers = createRankheldMcpToolHandlers();

      await expect(
        handlers.rankheld_analyze_performance({
          input: {
            project_cuid: project.cuid,
            date_range: { from: "2026-07-10", to: "2026-07-15" },
            focus: "mixed",
          },
          auth: authFor(intruder.id),
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
