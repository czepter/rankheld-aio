import { auth } from "#server/utils/auth";
import { createOpaqueToken, hashToken } from "#server/utils/mcp/crypto";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";

function queryString(query: Record<string, unknown>, key: string) {
  const value = query[key];
  if (Array.isArray(value))
    return typeof value[0] === "string" ? value[0] : undefined;
  return typeof value === "string" ? value : undefined;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    const loginUrl = new URL("/login", getRequestURL(event));
    loginUrl.searchParams.set("returnTo", getRequestURL(event).toString());
    return sendRedirect(event, loginUrl.toString());
  }

  const query = getQuery(event);
  const responseType = queryString(query, "response_type");
  const clientId = queryString(query, "client_id");
  const redirectUri = queryString(query, "redirect_uri");
  const codeChallenge = queryString(query, "code_challenge");
  const codeChallengeMethod = queryString(query, "code_challenge_method");
  const state = queryString(query, "state");
  const tokenOptions = getMcpTokenIssuerOptions(useRuntimeConfig());
  const resource = queryString(query, "resource") ?? tokenOptions.audience;

  if (
    responseType !== "code" ||
    !clientId ||
    !redirectUri ||
    !codeChallenge ||
    codeChallengeMethod !== "S256" ||
    resource !== tokenOptions.audience
  ) {
    throw createError({
      statusCode: 400,
      message: "Invalid authorization request",
    });
  }

  const store = createPostgresMcpOAuthStore();
  const client = await store.findClient(clientId);
  if (
    !client ||
    client.revokedAt ||
    !client.redirectUris.includes(redirectUri)
  ) {
    throw createError({ statusCode: 400, message: "Invalid OAuth client" });
  }

  const scope = queryString(query, "scope") ?? client.scope;
  const code = createOpaqueToken();
  await store.createAuthorizationCode({
    codeHash: hashToken(code),
    clientId,
    userId: session.user.id,
    redirectUri,
    codeChallenge,
    codeChallengeMethod,
    resource,
    scope,
    consentId: null,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  });

  const redirect = new URL(redirectUri);
  redirect.searchParams.set("code", code);
  if (state) redirect.searchParams.set("state", state);

  return sendRedirect(event, redirect.toString());
});
