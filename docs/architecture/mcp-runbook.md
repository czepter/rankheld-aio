# MCP OAuth Runbook

## Client Registration

Use Dynamic Client Registration for public MCP clients whenever possible:

```bash
curl -X POST https://rankheld.example.com/api/oauth/register \
  -H 'content-type: application/json' \
  -d '{
    "client_name": "Codex",
    "redirect_uris": ["http://localhost:5555/callback"],
    "scope": "rankheld:project:read rankheld:analysis:read offline_access"
  }'
```

For fixed deployments, seed `mcp_oauth_clients` with a known `client_id`, optional `client_secret_hash`, exact redirect URIs, grant types `authorization_code` and `refresh_token`, and response type `code`.

## Token Revoke

Refresh tokens are opaque values. Store and search only `hashToken(refreshToken)`.

```bash
curl -X POST https://rankheld.example.com/api/oauth/revoke \
  -H 'content-type: application/json' \
  -d '{"token":"<refresh-token>"}'
```

To revoke a whole client, set `mcp_oauth_clients.revoked_at`. To revoke a user/client session family, set `mcp_oauth_refresh_tokens.revoked_at` for the relevant `family_id`.

## API Keys

User API keys (`rh_...`) live in `mcp_api_keys`, which stores only
`hashToken(key)`. Users revoke their own in the account area. To cut one off as
operator, set `mcp_api_keys.revoked_at` (the audit log names a key as
`api-key:<mcp_api_keys.cuid>`). Banning a user revokes all of that user's keys.
Rotating `MCP_OAUTH_JWT_SECRET` does not affect them.

## Refresh-Token Reuse

Refresh tokens rotate on every refresh. If a rotated token is presented again:

1. Reject the request.
2. Set `revoked_at` on every row with the same `family_id`.
3. Review recent `mcp_tool_invocations` for the same user and client.
4. Ask the user to reconnect the MCP client.

## Key Rotation

Access tokens are short-lived JWTs signed with `MCP_OAUTH_JWT_SECRET`, falling back to `BETTER_AUTH_SECRET` only for early deployments. To rotate:

1. Set a new `MCP_OAUTH_JWT_SECRET`.
2. Deploy app servers together so token validation is consistent.
3. Revoke active refresh-token families if compromise is suspected.
4. Ask MCP users to run client login again if refresh tokens were revoked.

## Incident Response

For suspected token or client compromise:

1. Set `revoked_at` on the affected `mcp_oauth_clients` row or refresh-token family.
2. Query `mcp_tool_invocations` by `client_id`, `user_id`, and time window.
3. Review write-tool rows first: `rankheld_create_annotation`, `rankheld_update_annotation`, and `rankheld_set_project_context`.
4. Remove malicious `performance_annotations` or `mcp_project_contexts` rows only after preserving audit evidence.
5. Rotate `MCP_OAUTH_JWT_SECRET` if access-token signing material may have leaked.
