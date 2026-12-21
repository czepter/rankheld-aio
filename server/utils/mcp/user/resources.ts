import {
  ResourceTemplate,
  type McpServer,
} from "@modelcontextprotocol/sdk/server/mcp.js";

import { requireMcpProjectAccess } from "#server/services/mcp/access";
import type { McpRequestAuth } from "#server/utils/mcp/auth";
import type { McpScope } from "#server/utils/mcp/metadata";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import type { OAuthUserPrincipal } from "#server/utils/mcp/sdk/principal";
import { requirePrincipalScope } from "#server/utils/mcp/sdk/tool-guard";

type Handlers = ReturnType<typeof createRankheldMcpToolHandlers>;

const PROJECT_READ_SCOPE: McpScope = "rankheld:project:read";

// There is no `ctx` (and thus no `ToolRunContext`) outside of a tool call, so
// resources/completions build an `McpRequestAuth` directly from the session's
// `OAuthUserPrincipal` — mirrors `userAuthFromCtx` in scope-guard.ts.
function authFromPrincipal(principal: OAuthUserPrincipal): McpRequestAuth {
  return {
    userId: principal.userId,
    clientId: principal.clientId,
    scopes: principal.scopes as McpScope[],
    resource: "",
    tokenId: "",
    projectCuids: principal.projectCuids,
  };
}

function hasProjectReadScope(principal: OAuthUserPrincipal): boolean {
  return principal.scopes.includes(PROJECT_READ_SCOPE);
}

// Resources/completions run outside `wrapTool`, so its scope and project
// checks have to be re-applied here explicitly — otherwise a token scoped to e.g.
// `rankheld:annotation:write` only could still enumerate/read projects via
// resources/completions, bypassing the scope model entirely.
export function buildProjectCuidCompletion(
  principal: OAuthUserPrincipal,
  deps: { handlers?: Handlers } = {},
) {
  const handlers = deps.handlers ?? createRankheldMcpToolHandlers();
  const auth = authFromPrincipal(principal);
  return async (value: string) => {
    if (!hasProjectReadScope(principal)) return { values: [] };
    const { projects } = await handlers.rankheld_list_projects({
      input: { limit: 100 },
      auth,
    });
    const values = projects
      .map((p) => p.cuid)
      .filter((cuid) => cuid.startsWith(value))
      .slice(0, 20);
    return { values };
  };
}

export function registerRankheldResources(
  server: McpServer,
  principal: OAuthUserPrincipal,
  deps: { handlers?: Handlers } = {},
): void {
  const handlers = deps.handlers ?? createRankheldMcpToolHandlers();
  const auth = authFromPrincipal(principal);
  const completeProjectCuid = buildProjectCuidCompletion(principal, {
    handlers,
  });

  server.registerResource(
    "project-context",
    new ResourceTemplate("project-context://{project_cuid}", {
      list: undefined,
      complete: {
        // The SDK's `complete` callback returns `string[]`, whereas
        // `buildProjectCuidCompletion` returns `{ values: string[] }` (see
        // its own unit test) — unwrap here.
        project_cuid: async (value: string) =>
          (await completeProjectCuid(value)).values,
      },
    }),
    {
      description: "Compact project metadata and metric context.",
      mimeType: "application/json",
    },
    async (uri: URL, variables: Record<string, string | string[]>) => {
      requirePrincipalScope(principal, PROJECT_READ_SCOPE);
      const projectCuid = String(variables.project_cuid);
      await requireMcpProjectAccess(principal, projectCuid, "project.read");
      const payload = await handlers.rankheld_get_project_context({
        input: { project_cuid: projectCuid },
        auth,
      });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(payload),
          },
        ],
      };
    },
  );
}
