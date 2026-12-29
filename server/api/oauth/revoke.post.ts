import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { hashToken } from "#server/utils/mcp/crypto";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => undefined);
  const body =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as { token?: unknown })
      : {};
  if (typeof body.token !== "string" || !body.token) {
    throw createError({ statusCode: 400, message: "token is required" });
  }

  await createPostgresMcpOAuthStore().revokeRefreshToken(
    hashToken(body.token),
    new Date(),
  );

  return { ok: true };
});
