import { db } from "#server/db";
import { adminMcpInvocations } from "#server/db/schema.postgres";

export type AdminMcpInvocationInsert = {
  principal: string;
  sessionId: string | null;
  toolName: string;
  requestId: string;
  inputHash: string;
  outputSummary: string;
  status: string;
  wasConfirmed: boolean;
  durationMs: number | null;
  errorMessage: string | null;
};

/**
 * Moved verbatim out of server/utils/mcp/admin/audit.ts's
 * `createAdminMcpAuditRepository().insert` (sub-project 5,
 * workers-onto-service-layer). The confirmToken-stripping and
 * hashing/summarizing stay in admin/audit.ts (that's the audit *logic*, not
 * persistence) — this function only performs the insert, exactly as the
 * inline `db.insert(adminMcpInvocations).values({...})` call did.
 */
export async function insertInvocation(
  input: AdminMcpInvocationInsert,
): Promise<void> {
  await db.insert(adminMcpInvocations).values(input);
}
