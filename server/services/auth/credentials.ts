import * as mcpApiKeyRepo from "#server/repositories/mcp-api-key.repo";
import * as mcpOauthRepo from "#server/repositories/mcp-oauth.repo";
import { inTransaction } from "#server/repositories/transaction.repo";

/**
 * Revokes every non-session MCP credential belonging to one user: OAuth
 * consents (which immediately invalidates already-issued access tokens on
 * verification), refresh tokens, open authorization codes, and user API keys.
 *
 * Used by both password change and password reset. Runs in a single transaction
 * and lets errors propagate so a failed revocation never appears as success.
 */
export async function revokeUserMcpCredentials(
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  await inTransaction(async () => {
    await mcpOauthRepo.revokeAllForUser(userId, now);
    await mcpApiKeyRepo.revokeAllForUser(userId, now);
  });
}
