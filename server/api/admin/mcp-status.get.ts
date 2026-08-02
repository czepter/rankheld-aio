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
 * `configured` reports only whether ADMIN_MCP_TOKEN is set. The value itself
 * is never returned, and must not be — it is both the bearer secret and the
 * HMAC key for destructive tools' confirm tokens.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  return {
    configured: Boolean(process.env.ADMIN_MCP_TOKEN),
    endpoint: "/api/admin/mcp",
    tools: ADMIN_MCP_TOOL_DEFS.map((def) => ({
      name: def.name,
      description: def.description,
      destructive: def.destructive,
    })),
  };
});
