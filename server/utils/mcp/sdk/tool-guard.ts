import { requireMcpProjectAccess } from "#server/services/mcp/access";
import type { McpScope } from "#server/utils/mcp/metadata";
import type { Principal } from "./principal";
import type { ToolDef } from "./tool-wrapper";

/** Safe to show to the client: scope names are published in the metadata. */
export class McpScopeError extends Error {
  readonly statusCode = 403;
  constructor(scope: McpScope) {
    super(`Missing required scope: ${scope}`);
    this.name = "McpScopeError";
  }
}

export function requirePrincipalScope(
  principal: Principal,
  scope: McpScope,
): void {
  if (principal.kind !== "user" || !principal.scopes.includes(scope)) {
    throw new McpScopeError(scope);
  }
}

/**
 * Scope first, then the project. Reads only the principal's scopes and user,
 * never how it authenticated.
 *
 * A user principal can only call a tool that declares both `scope` and
 * `access`; the operator principal of the admin MCP has no tenant to check.
 */
export async function authorizeToolCall<I>(
  def: ToolDef<I>,
  input: Record<string, unknown>,
  principal: Principal,
): Promise<void> {
  // The admin MCP admits only operators, at authentication.
  if (principal.kind !== "user") return;
  if (!def.scope || !def.access) {
    throw new Error(`Tool ${def.name} declares no scope or access`);
  }
  requirePrincipalScope(principal, def.scope);
  if (def.access.project === "none") return;

  const projectCuid = input[def.access.project.param];
  if (typeof projectCuid !== "string") {
    throw new Error(`Tool ${def.name} received no project to check`);
  }
  await requireMcpProjectAccess(principal, projectCuid, def.access.capability);
}
