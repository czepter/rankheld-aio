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

## Claude Local Connect

Use this when a Claude client reads a local `mcpServers` JSON config instead
of accepting a remote HTTP MCP server directly. Streamable HTTP servers can be
bridged into Claude's local command-based setup with `supergateway`.

Example with a local Strapi MCP server and an n8n Streamable HTTP bridge:

```json
{
  "mcpServers": {
    "strapi": {
      "command": "/Users/christian/.nvm/versions/node/v24.13.0/bin/npx",
      "args": ["-y", "@bschauer/strapi-mcp-server@2.8.0"]
    },
    "n8n-mcp": {
      "command": "npx",
      "args": [
        "-y",
        "supergateway",
        "--streamableHttp",
        "https://n8n.czpt.de/mcp-server/http",
        "--header",
        "authorization:Bearer <n8n-token>"
      ]
    }
  }
}
```

Keep the `authorization:Bearer ...` value as one argument and replace
`<n8n-token>` only in your local Claude config. Do not commit real bearer
tokens. If Claude does not inherit your shell's Node version, use an absolute
path for `npx` like the Strapi example.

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
| URL                               | `https://aio.rankheld.de/api/mcp`                       |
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
