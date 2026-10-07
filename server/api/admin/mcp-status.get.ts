import { requireAdmin } from "~~/server/utils/require-admin";
import { ADMIN_MCP_TOOL_DEFS } from "#server/utils/mcp/admin/tool-defs";

/**
 * Read-only description of the admin MCP surface for the admin UI.
 *
 * Deliberately a sibling path rather than `/api/admin/mcp/status`: everything
 * under `/api/admin/mcp` is the bearer-token transport (and carries relaxed
 * nuxt-security route rules for JSON-RPC), while this route is an ordinary
 * browser endpoint behind the admin *session*. Two auth schemes, two paths.
 *
 * The optional ADMIN_MCP_TOKEN is never returned — it is a bearer secret.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  return {
    endpoint: "/api/admin/mcp",
    tools: ADMIN_MCP_TOOL_DEFS.map((def) => ({
      name: def.name,
      description: def.description,
      destructive: def.destructive,
    })),
  };
});
