import { auth } from "#server/utils/auth";
import { toOAuthErrorResponse } from "#server/utils/mcp/oauth-error";
import {
  buildAuthorizationErrorRedirect,
  issueAuthorizationCode,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";

function queryString(query: Record<string, unknown>, key: string) {
  const value = query[key];
  if (Array.isArray(value))
    return typeof value[0] === "string" ? value[0] : undefined;
  return typeof value === "string" ? value : undefined;
}

// Exported for unit testing — see
// server/api/oauth/__tests__/authorize.test.ts. A previously granted
// consent only lets us skip the consent screen when it already covers every
// scope being requested now; otherwise a client could silently escalate
// scope on the "remembered consent" fast path by requesting a broader (but
// still client-registered) scope with no `prompt=consent`.
export function consentCoversScope(
  consentScope: string,
  requestedScope: string,
): boolean {
  const granted = new Set(consentScope.split(/\s+/).filter(Boolean));
  return requestedScope
    .split(/\s+/)
    .filter(Boolean)
    .every((scope) => granted.has(scope));
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    // login.vue reads `redirect` (not `returnTo`) and only accepts relative,
    // same-origin paths — match the app-wide convention from
    // app/middleware/auth.ts so the post-login bounce lands back here with
    // the original OAuth query string intact instead of falling through to
    // the "/dashboard" default.
    const loginUrl = new URL("/login", getRequestURL(event));
    loginUrl.searchParams.set("redirect", event.path);
    return sendRedirect(event, loginUrl.toString());
  }

  const query = getQuery(event);
  const store = createPostgresMcpOAuthStore();
  const tokenOptions = getMcpTokenIssuerOptions(useRuntimeConfig());

  try {
    const validated = await validateAuthorizationRequest(
      {
        responseType: queryString(query, "response_type"),
        clientId: queryString(query, "client_id"),
        redirectUri: queryString(query, "redirect_uri"),
        codeChallenge: queryString(query, "code_challenge"),
        codeChallengeMethod: queryString(query, "code_challenge_method"),
        state: queryString(query, "state"),
        scope: queryString(query, "scope"),
        resource: queryString(query, "resource"),
        prompt: queryString(query, "prompt"),
      },
      store,
      tokenOptions,
    );

    // The admin MCP is operator-only. Refuse before any consent lookup or
    // screen so a non-admin never even sees an "Allow" button for it.
    if (
      validated.requiresAdmin &&
      (session.user as { role?: string }).role !== "admin"
    ) {
      return sendRedirect(
        event,
        buildAuthorizationErrorRedirect(
          validated,
          "access_denied",
          "Administrator access is required",
        ).toString(),
      );
    }

    const activeConsent = await store.findActiveConsent(
      validated.clientId,
      session.user.id,
      validated.resource,
    );

    if (
      validated.forceConsent ||
      !activeConsent ||
      !consentCoversScope(activeConsent.scope, validated.scope)
    ) {
      const consentUrl = new URL(getRequestURL(event));
      consentUrl.pathname = "/oauth-consent";
      return sendRedirect(event, consentUrl.toString());
    }

    const code = await issueAuthorizationCode(
      {
        userId: session.user.id,
        clientId: validated.clientId,
        redirectUri: validated.redirectUri,
        codeChallenge: validated.codeChallenge,
        codeChallengeMethod: validated.codeChallengeMethod,
        resource: validated.resource,
        scope: validated.scope,
        consentId: activeConsent.id,
      },
      store,
    );

    const redirect = new URL(validated.redirectUri);
    redirect.searchParams.set("code", code);
    if (validated.state) redirect.searchParams.set("state", validated.state);
    return sendRedirect(event, redirect.toString());
  } catch (error) {
    const { statusCode, body } = toOAuthErrorResponse(error);
    setResponseStatus(event, statusCode);
    return body;
  }
});
