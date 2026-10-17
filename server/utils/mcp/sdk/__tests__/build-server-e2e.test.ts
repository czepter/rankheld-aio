/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi, beforeEach } from "vitest";

// These are the same module-level mocks the per-tool unit tests use (see
// tools/__tests__/schedules.test.ts, tools/__tests__/stats.test.ts,
// tools/__tests__/task-events.test.ts) so that importing the full
// `ADMIN_MCP_TOOL_DEFS` registry doesn't require a live DATABASE_URL/redis.
vi.mock("#server/services/scheduling/worker-task-schedules", () => ({
  workerTaskScheduleDefinitions: [
    {
      id: "daily-serp-tracking",
      label: "Daily SERP tracking",
      taskName: "daily-serp-tracking",
      cronExpression: "0 4 * * *",
    },
  ],
  listWorkerTaskSchedulesWithLastRuns: vi.fn().mockResolvedValue([
    {
      id: "daily-serp-tracking",
      label: "Daily SERP tracking",
      lastRun: null,
    },
  ]),
  triggerWorkerTaskSchedule: vi
    .fn()
    .mockResolvedValue({ queued: 5, skipped: 1 }),
}));

vi.mock("#server/services/admin/stats", () => ({
  getAdminStats: vi
    .fn()
    .mockResolvedValue({ totalUsers: 42, verifiedUsers: 30, signupsToday: 2 }),
  listAdminUsers: vi
    .fn()
    .mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 50 }),
  getDataForSeoStatus: vi
    .fn()
    .mockResolvedValue({ today: 0, month: 0, trend: [] }),
}));

vi.mock("#server/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: () => ({ offset: vi.fn().mockResolvedValue([]) }),
          }),
        }),
      }),
    }),
  },
  schema: {
    workerTaskEvents: {
      taskName: "taskName",
      eventType: "eventType",
      status: "status",
      source: "source",
      createdAt: "createdAt",
    },
  },
}));

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildMcpServer } from "../build-server";
import {
  ADMIN_MCP_TOOL_DEFS,
  ADMIN_MCP_INSTRUCTIONS,
} from "#server/utils/mcp/admin/tool-defs";
import { triggerWorkerTaskSchedule } from "#server/services/scheduling/worker-task-schedules";
import type { ToolRunContext } from "../tool-wrapper";

const FIXED_NOW = 1_800_000_000_000;
const SESSION_ID = "e2e-session-1";

async function connectedClient() {
  const audit = { insert: vi.fn().mockResolvedValue(undefined) };
  const server = buildMcpServer({
    instructions: ADMIN_MCP_INSTRUCTIONS,
    toolDefs: ADMIN_MCP_TOOL_DEFS,
    sessionId: SESSION_ID,
    makeCtx: (extra): ToolRunContext => ({
      principal: { kind: "admin", subject: "admin" },
      sessionId: extra.sessionId,
      requestId: extra.requestId,
      secret: "e2e-test-secret",
      nowMs: () => FIXED_NOW,
    }),
    audit,
  });

  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "e2e-test-client", version: "1.0.0" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return { client, audit };
}

describe("buildMcpServer end-to-end (real McpServer + Client + InMemoryTransport)", () => {
  beforeEach(() => {
    vi.mocked(triggerWorkerTaskSchedule).mockClear();
  });

  it("lists all 11 admin tools via tools/list", async () => {
    const { client } = await connectedClient();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(ADMIN_MCP_TOOL_DEFS.length);
    expect(tools.map((t) => t.name).sort()).toEqual(
      ADMIN_MCP_TOOL_DEFS.map((d) => d.name).sort(),
    );
  });

  it("admin_trigger_schedule: dry-run envelope validates against the SDK output schema without invoking the real action (C1)", async () => {
    const { client } = await connectedClient();

    const result = await client.callTool({
      name: "admin_trigger_schedule",
      arguments: { scheduleId: "daily-serp-tracking" },
    });

    // Before the fix, the SDK rejected this result during output validation
    // (dry-run envelope doesn't match the tool's own outputSchema), which
    // surfaced as an isError CallToolResult rather than reaching the client
    // as usable structured content.
    expect(result.isError).toBeFalsy();
    expect(triggerWorkerTaskSchedule).not.toHaveBeenCalled();

    const structured = result.structuredContent as {
      requiresConfirmation: true;
      tool: string;
      confirmToken: string;
    };
    expect(structured.requiresConfirmation).toBe(true);
    expect(structured.tool).toBe("admin_trigger_schedule");
    expect(typeof structured.confirmToken).toBe("string");
  });

  it("admin_trigger_schedule: re-invoking with the confirmToken executes and validates against the tool's real outputSchema (C1)", async () => {
    const { client } = await connectedClient();

    const dryRun = await client.callTool({
      name: "admin_trigger_schedule",
      arguments: { scheduleId: "daily-serp-tracking" },
    });
    const { confirmToken } = dryRun.structuredContent as {
      confirmToken: string;
    };

    const confirmed = await client.callTool({
      name: "admin_trigger_schedule",
      arguments: { scheduleId: "daily-serp-tracking", confirmToken },
    });

    expect(confirmed.isError).toBeFalsy();
    expect(triggerWorkerTaskSchedule).toHaveBeenCalledWith(
      "daily-serp-tracking",
    );
    expect(confirmed.structuredContent).toEqual({
      scheduleId: "daily-serp-tracking",
      queued: 5,
      skipped: 1,
    });
  });

  it("admin_get_stats: does not crash on output validation and returns a valid result (C2)", async () => {
    const { client } = await connectedClient();

    const result = await client.callTool({
      name: "admin_get_stats",
      arguments: {},
    });

    // Before the fix, outputSchema: z.any() made the SDK's output validator
    // crash reading `_zod` off an undefined normalized schema, surfacing as
    // isError with a "Cannot read properties of undefined" message.
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      totalUsers: 42,
      verifiedUsers: 30,
      signupsToday: 2,
    });
  });
});
