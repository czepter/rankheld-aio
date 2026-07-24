import { db } from "#server/db";
import { adminMcpInvocations } from "#server/db/schema.postgres";
import { hashToken } from "#server/utils/mcp/crypto";
import { stableJson, summarizeOutput } from "#server/utils/mcp/audit";

export type AdminMcpAuditStatus = "ok" | "error" | "dry_run" | "confirm_rejected";

export type AdminMcpAuditInput = {
  sessionId: string | null;
  toolName: string;
  requestId: string;
  input: unknown;
  output?: unknown;
  status: AdminMcpAuditStatus;
  wasConfirmed: boolean;
  durationMs?: number | null;
  errorMessage?: string | null;
};

export type AdminMcpAuditRepository = {
  insert(input: AdminMcpAuditInput): Promise<void>;
};

export function createAdminMcpAuditRepository(): AdminMcpAuditRepository {
  return {
    async insert(input) {
      // Never persist confirmToken; hash the rest of the input.
      const { confirmToken: _drop, ...safeInput } =
        (input.input as Record<string, unknown>) ?? {};
      await db.insert(adminMcpInvocations).values({
        principal: "admin",
        sessionId: input.sessionId,
        toolName: input.toolName,
        requestId: input.requestId,
        inputHash: hashToken(stableJson(safeInput) ?? ""),
        outputSummary: summarizeOutput(input.output),
        status: input.status,
        wasConfirmed: input.wasConfirmed,
        durationMs: input.durationMs ?? null,
        errorMessage: input.errorMessage ?? null,
      });
    },
  };
}
