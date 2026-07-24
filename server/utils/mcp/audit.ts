import { db } from "#server/db";
import { mcpToolInvocations } from "#server/db/schema.postgres";

import { hashToken } from "./crypto";

export type McpToolInvocationAudit = {
  userId: string;
  clientId: string;
  toolName: string;
  projectId?: number | null;
  requestId: string;
  scopes: string[];
  status: string;
  durationMs?: number | null;
  inputHash: string;
  outputSummary: string;
  errorMessage?: string | null;
};

export type McpToolInvocationAuditRepository = {
  insertToolInvocationAudit(input: McpToolInvocationAudit): Promise<void>;
};

type BuildAuditInput = Omit<
  McpToolInvocationAudit,
  "inputHash" | "outputSummary"
> & {
  input: unknown;
  output?: unknown;
};

export function stableJson(value: unknown) {
  return JSON.stringify(value, (_key, item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;

    return Object.fromEntries(
      Object.entries(item as Record<string, unknown>).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    );
  });
}

export function summarizeOutput(output: unknown) {
  if (output === undefined) return "";
  const summary = stableJson(output) ?? "";
  return summary.length > 240 ? `${summary.slice(0, 237)}...` : summary;
}

export function buildMcpToolInvocationAudit(
  input: BuildAuditInput,
): McpToolInvocationAudit {
  return {
    userId: input.userId,
    clientId: input.clientId,
    toolName: input.toolName,
    projectId: input.projectId,
    requestId: input.requestId,
    scopes: input.scopes,
    status: input.status,
    durationMs: input.durationMs,
    inputHash: hashToken(stableJson(input.input) ?? ""),
    outputSummary: summarizeOutput(input.output),
    errorMessage: input.errorMessage,
  };
}

export async function recordMcpToolInvocation(
  audit: McpToolInvocationAudit,
  repository: McpToolInvocationAuditRepository,
) {
  await repository.insertToolInvocationAudit(audit);
}

export function createPostgresMcpAuditRepository(): McpToolInvocationAuditRepository {
  return {
    async insertToolInvocationAudit(input) {
      await db.insert(mcpToolInvocations).values({
        userId: input.userId,
        clientId: input.clientId,
        toolName: input.toolName,
        projectId: input.projectId,
        requestId: input.requestId,
        scopes: input.scopes,
        status: input.status,
        durationMs: input.durationMs,
        inputHash: input.inputHash,
        outputSummary: input.outputSummary,
        errorMessage: input.errorMessage,
      });
    },
  };
}
