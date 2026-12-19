import { auth } from "#server/utils/auth";
import { editableConsentScopes } from "#server/utils/mcp/oauth";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { parseScopes } from "#server/utils/mcp/scope";

/**
 * The scope string a consent gets after an edit: the chosen rights in their
 * canonical order, plus `offline_access` when the consent already had it.
 * Null when the choice is empty, has a scope the client may not hold, or
 * names the same scope twice.
 */
export function nextConsentScope(
  chosen: unknown,
  currentScope: string,
  editable: readonly string[],
): string | null {
  if (!Array.isArray(chosen) || chosen.length === 0) return null;
  if (!chosen.every((item) => typeof item === "string")) return null;
  const picked = new Set<string>(chosen);
  if (picked.size !== chosen.length) return null;
  if (!chosen.every((item) => editable.includes(item))) return null;

  const scopes = editable.filter((scope) => picked.has(scope));
  if (parseScopes(currentScope).includes("offline_access")) {
    scopes.push("offline_access");
  }
  return scopes.join(" ");
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const id = Number(getRouterParam(event, "id"));
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, message: "Invalid consent id" });
  }

  const body = ((await readBody(event)) ?? {}) as { scopes?: unknown };
  const store = createPostgresMcpOAuthStore();

  const consent = (await store.listActiveConsentsForUser(session.user.id)).find(
    (item) => item.id === id,
  );
  if (!consent) throw createError({ statusCode: 404 });

  const editable = editableConsentScopes(
    consent.resource,
    consent.clientScope,
    getMcpTokenIssuerOptions(useRuntimeConfig()),
  );
  const scope = nextConsentScope(body.scopes, consent.scope, editable);
  if (!scope) {
    throw createError({ statusCode: 400, message: "Invalid scopes" });
  }

  const updated = await store.updateConsentScope(id, session.user.id, scope);
  if (!updated) throw createError({ statusCode: 404 });

  return { ok: true, scope: updated.scope };
});
