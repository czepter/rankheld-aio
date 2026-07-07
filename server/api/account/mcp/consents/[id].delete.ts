import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { mcpOauthConsents } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";

// Exported for unit testing — see server/api/account/mcp/__tests__/consents.test.ts.
export function consentBelongsToUser(
  consent: { userId: string } | null,
  sessionUserId: string,
): boolean {
  return consent?.userId === sessionUserId;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const id = Number(getRouterParam(event, "id"));
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, message: "Invalid consent id" });
  }

  const rows = await db
    .select({
      clientId: mcpOauthConsents.clientId,
      userId: mcpOauthConsents.userId,
    })
    .from(mcpOauthConsents)
    .where(eq(mcpOauthConsents.id, id))
    .limit(1);
  const consent = rows[0] ?? null;

  if (!consentBelongsToUser(consent, session.user.id)) {
    throw createError({ statusCode: 404 });
  }

  await createPostgresMcpOAuthStore().revokeConsentAndTokens(
    consent!.clientId,
    session.user.id,
  );

  return { ok: true };
});
