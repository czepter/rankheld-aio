/**
 * Operator principal for the admin MCP. Two ways to become one:
 * - the optional static `ADMIN_MCP_TOKEN` bearer: `subject: "admin"`, no user attached;
 * - an OAuth access token minted for an admin user: `subject: "oauth"`, with
 *   the `userId`/`clientId` it was issued to, so a session can be pinned to
 *   exactly that grant.
 */
export type AdminPrincipal =
  | { kind: "admin"; subject: "admin" }
  | { kind: "admin"; subject: "oauth"; userId: string; clientId: string };
/** A caller of the user MCP, through OAuth or an API key. */
export type OAuthUserPrincipal = {
  kind: "user";
  userId: string;
  clientId: string;
  scopes: string[];
  /** Set for a key limited to a selection of the user's projects. */
  projectCuids?: readonly string[] | null;
};
export type Principal = AdminPrincipal | OAuthUserPrincipal;
