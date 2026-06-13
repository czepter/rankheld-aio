# MCP Client Setup

## ChatGPT Apps

Use OAuth with Dynamic Client Registration:

- Server URL: `https://aio.rankheld.de/api/mcp`
- Authentication: OAuth
- Client setup: Dynamic Client Registration with public-client token authentication
- Authorization URL: `https://aio.rankheld.de/api/oauth/authorize`
- Token URL: `https://aio.rankheld.de/api/oauth/token`
- Registration URL: `https://aio.rankheld.de/api/oauth/register`
- Authorization server base URL: `https://aio.rankheld.de`
- Resource: `https://aio.rankheld.de/api/mcp`
- Standard scopes:
  `rankheld:project:read`, `rankheld:analysis:read`,
  `rankheld:annotation:write`, `rankheld:context:write`, `offline_access`

Do not select a client-secret based setup for ChatGPT. Rankheld's dynamic
registration endpoint is for public OAuth clients using authorization code +
PKCE.

## Claude Code

Dynamic Client Registration with fixed callback port:

```bash
claude mcp add --transport http --callback-port 8080 rankheld https://rankheld.example.com/api/mcp
```

Preconfigured OAuth client:

```bash
MCP_CLIENT_SECRET=your-secret claude mcp add --transport http \
  --client-id rankheld-claude-code \
  --client-secret \
  --callback-port 8080 \
  rankheld https://rankheld.example.com/api/mcp
```

## Codex

`~/.codex/config.toml` or trusted project `.codex/config.toml`:

```toml
mcp_oauth_callback_port = 5555

[mcp_servers.rankheld]
url = "https://rankheld.example.com/api/mcp"
oauth_resource = "https://rankheld.example.com/api/mcp"
scopes = [
  "rankheld:project:read",
  "rankheld:analysis:read",
  "rankheld:annotation:write",
  "rankheld:context:write",
  "offline_access",
]
```

Login:

```bash
codex mcp login rankheld
```

## Custom MCP Form

For clients that expose a custom MCP form like "STDIO / Streamable HTTP", use:

| Field                             | Value                                                   |
| --------------------------------- | ------------------------------------------------------- |
| Name                              | `rankheld`                                              |
| Transport                         | `Streamable HTTP`                                       |
| URL                               | `https://rankheld.example.com/api/mcp`                  |
| Bearer token environment variable | `RANKHELD_MCP_TOKEN`                                    |
| Header                            | Leave empty unless the client requires a static header. |
| Environment header                | `Authorization` / `Bearer ${RANKHELD_MCP_TOKEN}`        |

Use either the bearer token environment variable field or the environment
header fallback, not both, when the client supports both options. OAuth-capable
clients should prefer the Codex or Claude Code setup above.

## Bearer Fallback

Use only for short-lived test tokens with narrow scopes:

```toml
[mcp_servers.rankheld]
url = "https://rankheld.example.com/api/mcp"
bearer_token_env_var = "RANKHELD_MCP_TOKEN"
```

```bash
export RANKHELD_MCP_TOKEN='<short-lived-token>'
```

Tokens must be audience-bound to `https://rankheld.example.com/api/mcp`.
