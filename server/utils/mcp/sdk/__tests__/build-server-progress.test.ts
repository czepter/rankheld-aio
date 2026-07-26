import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { buildMcpServer } from "../build-server";
import type { ToolDef, ToolRunContext } from "../tool-wrapper";

/**
 * Exercises the ~15-line `extra` → `ctx.sendProgress` wiring added to
 * `build-server.ts` for Task 6. Unlike `progress.test.ts` (which hand-builds
 * a `ToolRunContext` and never touches `build-server.ts`), this test goes
 * THROUGH `buildMcpServer` and invokes the real registered tool callback
 * with SDK-shaped `extra` objects, so a future regression here (wrong field
 * name, dropped guard, wrong notification params shape) fails a test instead
 * of passing the whole suite silently.
 */
function makeStubDef(sawSendProgress: Array<string>): ToolDef<{ x?: string }> {
  return {
    name: "test_progress_tool",
    description: "stub tool for progress-wiring test",
    inputSchema: z.object({ x: z.string().optional() }),
    outputSchema: z.looseObject({}),
    destructive: false,
    run: async ({ ctx }: { input: { x?: string }; ctx: ToolRunContext }) => {
      sawSendProgress.push(typeof ctx.sendProgress);
      if (ctx.sendProgress) {
        await ctx.sendProgress({ progress: 0, total: 1, message: "x" });
      }
      return { ok: true };
    },
  };
}

function buildTestServer(sawSendProgress: Array<string>) {
  const server = buildMcpServer({
    instructions: "test",
    toolDefs: [makeStubDef(sawSendProgress)],
    sessionId: "sess-1",
    makeCtx: (extra): ToolRunContext => ({
      principal: { kind: "admin", subject: "admin" },
      sessionId: extra.sessionId,
      requestId: extra.requestId,
      secret: "x",
      nowMs: () => 0,
    }),
    audit: { insert: vi.fn().mockResolvedValue(undefined) },
  });
  // `_registeredTools` is a private field on the real `McpServer`, but it's
  // the only way to reach the raw callback passed to `registerTool` without
  // spinning up a full transport/client pair (see build-server-e2e.test.ts
  // for that heavier alternative).
  const registered = (
    server as unknown as {
      _registeredTools: Record<string, { handler: unknown }>;
    }
  )._registeredTools["test_progress_tool"];
  const callback = registered.handler as (
    rawInput: unknown,
    extra: unknown,
  ) => Promise<{ structuredContent?: unknown; isError?: boolean }>;
  return callback;
}

describe("buildMcpServer: extra -> ctx.sendProgress wiring", () => {
  it("populates ctx.sendProgress and relays it as notifications/progress when the request carries a progressToken", async () => {
    const sawSendProgress: Array<string> = [];
    const callback = buildTestServer(sawSendProgress);
    const sendNotification = vi.fn().mockResolvedValue(undefined);

    const result = await callback(
      { x: "a" },
      {
        requestId: "r1",
        _meta: { progressToken: "pt1" },
        sendNotification,
      },
    );

    expect(result.isError).toBeFalsy();
    expect(sawSendProgress).toEqual(["function"]);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification).toHaveBeenCalledWith({
      method: "notifications/progress",
      params: { progressToken: "pt1", progress: 0, total: 1, message: "x" },
    });
  });

  it("leaves ctx.sendProgress undefined and never calls sendNotification when no progressToken is present", async () => {
    const sawSendProgress: Array<string> = [];
    const callback = buildTestServer(sawSendProgress);
    const sendNotification = vi.fn().mockResolvedValue(undefined);

    const result = await callback(
      { x: "a" },
      {
        requestId: "r2",
        sendNotification,
      },
    );

    expect(result.isError).toBeFalsy();
    expect(sawSendProgress).toEqual(["undefined"]);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
