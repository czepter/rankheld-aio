import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  CallToolResult,
  ServerNotification,
  ServerRequest,
} from "@modelcontextprotocol/sdk/types.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { AdminMcpAuditRepository } from "#server/utils/mcp/admin/audit";
import {
  wrapTool,
  CONFIRM_ENVELOPE_SCHEMA,
  type ToolDef,
  type ToolRunContext,
} from "./tool-wrapper";

type BuildArgs = {
  instructions: string;
  // Overrides the MCP `serverInfo` reported to clients. Defaults to the
  // admin server's identity below so existing admin behavior is unchanged.
  serverInfo?: { name: string; version: string };
  // Heterogeneous tool defs (`ToolDef<I>` for varying `I`) are collected into
  // one array; there is no sound covariant supertype for `I` here, so `any`
  // is the least-bad option (see Task 12 review discussion of drizzle-style
  // generic friction).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous ToolDef<I> array, no sound supertype for I
  toolDefs: ToolDef<any>[];
  // The session id a tool call is running within, so `ctx.sessionId` (and thus
  // confirm-token binding) is the real per-session id rather than always "".
  sessionId: string;
  makeCtx: (extra: { requestId: string; sessionId: string }) => ToolRunContext;
  audit: AdminMcpAuditRepository;
  // test seam only
  _serverFactory?: () => McpServer;
};

/**
 * The SDK (`@modelcontextprotocol/sdk` 1.29.0) validates `structuredContent`
 * against the registered `outputSchema` for any non-error tool result, but
 * its validator (`normalizeObjectSchema` in `server/zod-compat.js`) only
 * recognizes schemas that are themselves object schemas (`def.type ===
 * "object"` / has a `.shape`) — it does NOT unwrap a `z.union([...])` (that
 * normalizes to `undefined`, which then crashes `safeParseAsync`). So for a
 * destructive tool, whose wrapper can return either the def's own result
 * shape OR the dry-run confirm envelope, we register a single *object*
 * schema (empty shape, so `def.type === "object"` holds) that validates the
 * actual value against either shape via `.check()`. This keeps SDK-side
 * output validation working for both branches without hitting the "only
 * true object schemas" limitation.
 */
function destructiveOutputSchema(resultSchema: z.ZodTypeAny): z.ZodTypeAny {
  return z.looseObject({}).check((ctx) => {
    const matchesConfirm = CONFIRM_ENVELOPE_SCHEMA.safeParse(ctx.value).success;
    const matchesResult = resultSchema.safeParse(ctx.value).success;
    if (!matchesConfirm && !matchesResult) {
      ctx.issues.push({
        code: "custom",
        message:
          "Result matched neither the confirm-envelope shape nor the tool's own result shape",
        input: ctx.value,
      });
    }
  });
}

export function buildMcpServer(args: BuildArgs): McpServer {
  const server =
    args._serverFactory?.() ??
    new McpServer(
      args.serverInfo ?? { name: "rankheld-admin-mcp", version: "1.0.0" },
      { instructions: args.instructions },
    );

  for (const def of args.toolDefs) {
    const wrapped = wrapTool(def, { audit: args.audit });
    server.registerTool(
      def.name,
      {
        description: def.description,
        inputSchema: def.inputSchema,
        outputSchema: def.destructive
          ? destructiveOutputSchema(def.outputSchema)
          : def.outputSchema,
        annotations: def.annotations,
        _meta: def.meta,
      },
      async (
        rawInput: unknown,
        extra: RequestHandlerExtra<ServerRequest, ServerNotification>,
      ) => {
        const ctx = args.makeCtx({
          requestId: String(extra?.requestId ?? "unknown"),
          sessionId: args.sessionId,
        });
        // Populate an optional progress channel from the SDK's `extra` when
        // the request carried a `progressToken`. Only tools that opt in
        // (e.g. `rankheld_analyze_performance`) call `ctx.sendProgress`;
        // admin tools never reference it, so this is a no-op for them.
        const progressToken = extra?._meta?.progressToken;
        if (
          progressToken != null &&
          typeof extra.sendNotification === "function"
        ) {
          const sendNotification = extra.sendNotification;
          ctx.sendProgress = async (p) => {
            await sendNotification({
              method: "notifications/progress",
              params: { progressToken, ...p },
            }).catch(() => {});
          };
        }
        // wrapTool's ToolCallResult (Task 4) types structuredContent as `unknown`,
        // while the SDK's CallToolResult requires an object shape. Every def's
        // `run()` resolves to a JSON object, so this narrowing cast is safe.
        return (await wrapped(rawInput, ctx)) as CallToolResult;
      },
    );
  }
  return server;
}
