import type { H3Event } from "h3";
import { matchingLoopbackOrigin } from "#server/utils/auth-origins";
import { auth } from "#server/utils/auth";
import {
  buildAuthorizationErrorRedirect,
  editableConsentScopes,
  issueAuthorizationCode,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";
import {
  oauthError,
  toOAuthErrorResponse,
} from "#server/utils/mcp/oauth-error";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";

function stringField(body: Record<string, unknown>, key: string) {
  const value = body[key];
  return typeof value === "string" ? value : undefined;
}

// $fetch clients (the consent page's Allow/Deny buttons) can't follow a 302
// redirect from a cross-origin XHR/fetch in a way that navigates the browser,
// so they ask for the target URL back as JSON instead and navigate manually
// via window.location.assign. Non-JS/form-post clients still get a real 302.
function wantsJsonRedirect(event: H3Event) {
  return (
    getHeader(event, "x-requested-with") === "fetch" ||
    (getHeader(event, "accept") ?? "").includes("application/json")
  );
}

function respondWithRedirect(event: H3Event, redirect: URL) {
  if (wantsJsonRedirect(event)) {
    return { redirect: redirect.toString() };
  }
  return sendRedirect(event, redirect.toString());
}

// Exported for unit testing — see server/api/oauth/__tests__/consent.test.ts.
// Modern browsers send `Origin` on every POST (same-site or cross-site), so
// this rejects a forged cross-site form submission even though the session
// cookie's default SameSite=Lax already blocks the cookie in most cases —
// defense in depth on top of that, not instead of it.
export function originIsTrusted(
  originOrReferer: string | undefined,
  expectedOrigin: string,
): boolean {
  if (!originOrReferer) return false;
  try {
    const actual = new URL(originOrReferer).origin;
    const expected = new URL(expectedOrigin).origin;
    if (actual === expected) return true;
    return (
      matchingLoopbackOrigin(expected) === actual ||
      matchingLoopbackOrigin(actual) === expected
    );
  } catch {
    return false;
  }
}

/**
 * The scope a consent is recorded with. With no explicit choice it is what was
 * requested; with one, the chosen scopes in canonical order, plus
 * `offline_access` when the client asked for it. Null when the choice is
 * empty, repeats a scope or names one the resource cannot carry.
 */
export function chosenConsentScope(
  granted: string | undefined,
  requestedScope: string,
  editable: readonly string[],
): string | null {
  if (granted === undefined) return requestedScope;
  const chosen = granted.split(/\s+/).filter(Boolean);
  const picked = new Set(chosen);
  if (chosen.length === 0 || picked.size !== chosen.length) return null;
  if (!chosen.every((scope) => editable.includes(scope))) return null;

  const scopes = editable.filter((scope) => picked.has(scope));
  if (requestedScope.split(/\s+/).includes("offline_access")) {
    scopes.push("offline_access");
  }
  return scopes.join(" ");
}

export default defineEventHandler(async (event) => {
  try {
    const config = useRuntimeConfig();
    const expectedOrigin =
      config.public.betterAuthUrl || process.env.BETTER_AUTH_URL;
    if (
      !expectedOrigin ||
      !originIsTrusted(
        getHeader(event, "origin") ?? getHeader(event, "referer"),
        expectedOrigin,
      )
    ) {
      throw oauthError(400, "invalid_request", "Untrusted request origin");
    }

    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) {
      throw oauthError(401, "invalid_request", "Authentication required");
    }

    const body = ((await readBody(event)) ?? {}) as Record<string, unknown>;
    const store = createPostgresMcpOAuthStore();
    const tokenOptions = getMcpTokenIssuerOptions(config);

    const validated = await validateAuthorizationRequest(
      {
        responseType: stringField(body, "response_type"),
        clientId: stringField(body, "client_id"),
        redirectUri: stringField(body, "redirect_uri"),
        codeChallenge: stringField(body, "code_challenge"),
        codeChallengeMethod: stringField(body, "code_challenge_method"),
        state: stringField(body, "state"),
        scope: stringField(body, "scope"),
        resource: stringField(body, "resource"),
        prompt: stringField(body, "prompt"),
      },
      store,
      tokenOptions,
    );

    // Enforced here as well as in /authorize: this endpoint is what actually
    // records the consent, and it can be POSTed to directly.
    if (
      validated.requiresAdmin &&
      (session.user as { role?: string }).role !== "admin"
    ) {
      return respondWithRedirect(
        event,
        buildAuthorizationErrorRedirect(
          validated,
          "access_denied",
          "Administrator access is required",
        ),
      );
    }

    const redirect = new URL(validated.redirectUri);
    const decision = stringField(body, "decision");

    if (decision !== "approve") {
      redirect.searchParams.set("error", "access_denied");
      if (validated.state) redirect.searchParams.set("state", validated.state);
      return respondWithRedirect(event, redirect);
    }

    const scope = chosenConsentScope(
      stringField(body, "granted_scope"),
      validated.scope,
      editableConsentScopes(validated.resource, tokenOptions),
    );
    if (!scope) {
      throw oauthError(400, "invalid_scope", "Invalid scope selection");
    }

    const consent = await store.createConsent({
      clientId: validated.clientId,
      userId: session.user.id,
      resource: validated.resource,
      scope,
    });

    const code = await issueAuthorizationCode(
      {
        userId: session.user.id,
        clientId: validated.clientId,
        redirectUri: validated.redirectUri,
        codeChallenge: validated.codeChallenge,
        codeChallengeMethod: validated.codeChallengeMethod,
        resource: validated.resource,
        scope,
        consentId: consent.id,
      },
      store,
    );

    redirect.searchParams.set("code", code);
    if (validated.state) redirect.searchParams.set("state", validated.state);
    return respondWithRedirect(event, redirect);
  } catch (error) {
    const { statusCode, body } = toOAuthErrorResponse(error);
    setResponseStatus(event, statusCode);
    return body;
  }
});
