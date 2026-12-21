import { z } from "zod";
import {
  issueConfirmToken,
  verifyConfirmToken,
} from "#server/utils/mcp/admin/confirm-token";
import type { AdminMcpAuditRepository } from "#server/utils/mcp/admin/audit";
import { toSafeMcpServiceError } from "#server/utils/mcp/error-boundary";
import type { McpScope } from "#server/utils/mcp/metadata";
import type { Capability } from "~~/shared/utils/project-capabilities";
import type { Principal } from "./principal";
import { authorizeToolCall, McpScopeError } from "./tool-guard";

/**
 * Shape of the dry-run envelope `wrapTool` returns for a destructive tool's
 * first (unconfirmed) call. Exported so `build-server.ts` can register a
 * schema with the SDK that accepts *both* this shape and the tool's own
 * `outputSchema` (see C1 in the final-review fix report for why a bare
 * `z.union([...])` doesn't work against the installed SDK's output
 * validator).
 */
export const CONFIRM_ENVELOPE_SCHEMA = z.object({
  requiresConfirmation: z.literal(true),
  tool: z.string(),
  args: z.record(z.string(), z.unknown()),
  confirmToken: z.string(),
  note: z.string(),
  /** What the call would do, for a tool that can tell without doing it. */
  preview: z.unknown().optional(),
});

export type ToolRunContext = {
  principal: Principal;
  sessionId: string | null;
  requestId: string;
  secret: string;
  nowMs: () => number;
  // Optional progress channel, populated by `build-server.ts` only when the
  // SDK request carried a `progressToken`. Absent (undefined) otherwise, so
  // admin tools — which never call it — are completely unaffected.
  sendProgress?: (p: {
    progress: number;
    total: number;
    message: string;
  }) => Promise<void>;
};

/** Things inside a project that a tool input can name by id. */
export type McpChildKind =
  | "annotation"
  | "tracked_keyword"
  | "keyword_query"
  | "page"
  | "research_search"
  | "page_comparison";

/**
 * Where a tool reaches into a project. A tool that takes a project must name
 * the capability it needs (RANKH-81): `authorizeToolCall` asks for it before
 * anything else, and the isolation matrix runs every role against it.
 */
export type McpToolAccess =
  | { project: "none"; children?: undefined; capability?: undefined }
  | {
      /** The input field holding the project cuid. */
      project: { param: string };
      /** What the caller must be allowed to do in that project. */
      capability: Capability;
      /** Every other input field holding an id of something inside a project. */
      children?: Array<{ param: string; kind: McpChildKind }>;
    };

export type ToolDef<I = unknown> = {
  name: string;
  description: string;
  inputSchema: z.ZodType<I>;
  outputSchema: z.ZodTypeAny;
  destructive: boolean;
  annotations?: Record<string, unknown>;
  /** Sent as the tool's `_meta` in `tools/list`. */
  meta?: Record<string, unknown>;
  /** Checked by `wrapTool` before anything else happens. */
  scope?: McpScope;
  access?: McpToolAccess;
  /**
   * Destructive tools only: read-only work that tells what the call would do.
   * Its result goes into the dry-run envelope as `preview`, so the client sees
   * counts before it confirms. It must not change anything.
   */
  dryRun?(args: { input: I; ctx: ToolRunContext }): Promise<unknown>;
  run(args: { input: I; ctx: ToolRunContext }): Promise<unknown>;
};

/** A tool of the user MCP: without scope and access it does not typecheck. */
export type UserToolDef<I = unknown> = ToolDef<I> & {
  scope: McpScope;
  access: McpToolAccess;
};

export type ToolCallResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: unknown;
  isError?: boolean;
};

function text(value: string): ToolCallResult["content"] {
  return [{ type: "text", text: value }];
}

export function wrapTool<I>(
  def: ToolDef<I>,
  deps: { audit: AdminMcpAuditRepository },
): (rawInput: unknown, ctx: ToolRunContext) => Promise<ToolCallResult> {
  return async (rawInput, ctx) => {
    const startedAt = ctx.nowMs();

    const parsed = def.inputSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      const message = `Invalid input: ${parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ")}`;
      await deps.audit.insert({
        sessionId: ctx.sessionId,
        toolName: def.name,
        requestId: ctx.requestId,
        input: rawInput,
        status: "error",
        wasConfirmed: false,
        durationMs: ctx.nowMs() - startedAt,
        errorMessage: message,
      });
      return { content: text(message), isError: true };
    }

    const input = parsed.data as Record<string, unknown>;

    // The real detail of a failure (whatever it is) always goes to the audit
    // log — that's server-side only, and operators need the actual message to
    // debug. `rawMessage` is written ONLY to that audit row.
    //
    // What goes back to the MCP client is narrowed separately: a
    // `ServiceError` is translated to a client-safe message via the shared
    // boundary (never its own `.message`), and a missing scope names the
    // scope. Anything else — a raw driver error (e.g. a Postgres
    // unique-violation naming an internal table), an unexpected bug — must
    // NEVER fall back to `rawMessage` for the client-facing response; it
    // gets a fixed generic message instead.
    const fail = async (
      error: unknown,
      wasConfirmed: boolean,
    ): Promise<ToolCallResult> => {
      const rawMessage = error instanceof Error ? error.message : String(error);
      await deps.audit.insert({
        sessionId: ctx.sessionId,
        toolName: def.name,
        requestId: ctx.requestId,
        input,
        status: "error",
        wasConfirmed,
        durationMs: ctx.nowMs() - startedAt,
        errorMessage: rawMessage,
      });
      const clientMessage =
        error instanceof McpScopeError
          ? error.message
          : (toSafeMcpServiceError(error)?.message ??
            "An unexpected error occurred.");
      return { content: text(clientMessage), isError: true };
    };

    // Before the dry run: a caller without the scope or without access to the
    // project gets no confirm token.
    try {
      await authorizeToolCall(def, input, ctx.principal);
    } catch (error) {
      return fail(error, false);
    }

    if (def.destructive) {
      const { confirmToken, ...normalizedArgs } = input;
      const nowMs = ctx.nowMs();
      const sessionId = ctx.sessionId ?? "";
      const owner =
        ctx.principal.kind === "user"
          ? {
              userId: ctx.principal.userId,
              clientId: ctx.principal.clientId,
            }
          : undefined;

      if (typeof confirmToken !== "string") {
        let preview: unknown;
        if (def.dryRun) {
          try {
            preview = await def.dryRun({ input: parsed.data, ctx });
          } catch (error) {
            return fail(error, false);
          }
        }
        const token = issueConfirmToken({
          secret: ctx.secret,
          tool: def.name,
          normalizedArgs,
          sessionId,
          owner,
          nowMs,
        });
        const envelope = {
          requiresConfirmation: true,
          tool: def.name,
          args: normalizedArgs,
          confirmToken: token,
          note: "Re-call this tool with the returned confirmToken to execute. Token expires in ~2 minutes.",
          ...(preview !== undefined && { preview }),
        };
        await deps.audit.insert({
          sessionId: ctx.sessionId,
          toolName: def.name,
          requestId: ctx.requestId,
          input: normalizedArgs,
          output: { requiresConfirmation: true },
          status: "dry_run",
          wasConfirmed: false,
          durationMs: ctx.nowMs() - startedAt,
        });
        return {
          content: text(JSON.stringify(envelope)),
          structuredContent: envelope,
        };
      }

      const valid = verifyConfirmToken({
        token: confirmToken,
        secret: ctx.secret,
        tool: def.name,
        normalizedArgs,
        sessionId,
        owner,
        nowMs,
      });
      if (!valid) {
        const message =
          "Invalid or expired confirmToken. Re-run without a token to get a fresh one.";
        await deps.audit.insert({
          sessionId: ctx.sessionId,
          toolName: def.name,
          requestId: ctx.requestId,
          input: normalizedArgs,
          status: "confirm_rejected",
          wasConfirmed: false,
          durationMs: ctx.nowMs() - startedAt,
          errorMessage: message,
        });
        return { content: text(message), isError: true };
      }
    }

    try {
      const result = await def.run({ input: parsed.data, ctx });
      await deps.audit.insert({
        sessionId: ctx.sessionId,
        toolName: def.name,
        requestId: ctx.requestId,
        input,
        output: result,
        status: "ok",
        wasConfirmed: def.destructive,
        durationMs: ctx.nowMs() - startedAt,
      });
      return {
        content: text(JSON.stringify(result)),
        structuredContent: result,
      };
    } catch (error) {
      return fail(error, def.destructive);
    }
  };
}
