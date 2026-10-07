import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requireAdminMock = vi.fn(async () => undefined);

vi.mock("~~/server/utils/require-admin", () => ({
  requireAdmin: requireAdminMock,
}));

const ORIGINAL_TOKEN = process.env.ADMIN_MCP_TOKEN;

async function loadHandler() {
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  const endpoint = await import("../mcp-status.get");
  return endpoint.default as (event: unknown) => Promise<{
    configured: boolean;
    endpoint: string;
    tools: Array<{ name: string; description: string; destructive: boolean }>;
  }>;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  if (ORIGINAL_TOKEN === undefined) delete process.env.ADMIN_MCP_TOKEN;
  else process.env.ADMIN_MCP_TOKEN = ORIGINAL_TOKEN;
});

describe("GET /api/admin/mcp-status", () => {
  it("requires an admin session", async () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    const handler = await loadHandler();

    await handler({});

    expect(requireAdminMock).toHaveBeenCalledOnce();
  });

  it("reports staticToken=true without ever returning the token", async () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret-value";
    const handler = await loadHandler();

    const result = await handler({});

    expect(result.staticToken).toBe(true);
    expect(JSON.stringify(result)).not.toContain("s3cret-value");
  });

  it("reports staticToken=false when ADMIN_MCP_TOKEN is unset", async () => {
    delete process.env.ADMIN_MCP_TOKEN;
    const handler = await loadHandler();

    const result = await handler({});

    expect(result.staticToken).toBe(false);
  });

  it("lists every admin tool with its destructive flag", async () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    const handler = await loadHandler();

    const result = await handler({});

    expect(result.endpoint).toBe("/api/admin/mcp");
    expect(result.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "admin_list_schedules",
        "admin_trigger_schedule",
        "admin_list_queues",
        "admin_drain_queue",
        "admin_recover_serp_tasks",
      ]),
    );
    // The destructive flag drives the UI's warning badge; a tool silently
    // flipping to non-destructive would hide that.
    const byName = new Map(result.tools.map((tool) => [tool.name, tool]));
    expect(byName.get("admin_list_schedules")?.destructive).toBe(false);
    expect(byName.get("admin_drain_queue")?.destructive).toBe(true);
  });
});
