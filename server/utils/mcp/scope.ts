import type { McpScope } from "./metadata";

export function parseScopes(scope: string | null | undefined): McpScope[] {
  const unique = new Set(
    (scope ?? "")
      .split(/\s+/)
      .map((item) => item.trim())
      .filter(Boolean) as McpScope[],
  );

  return Array.from(unique);
}

export function hasScope(scopes: readonly string[], requiredScope: McpScope) {
  return scopes.includes(requiredScope);
}

export function requireMcpScope(
  scopes: readonly string[],
  requiredScope: McpScope,
) {
  if (hasScope(scopes, requiredScope)) return;

  const error = new Error(`Missing required MCP scope: ${requiredScope}`);
  Object.assign(error, { statusCode: 403 });
  throw error;
}
