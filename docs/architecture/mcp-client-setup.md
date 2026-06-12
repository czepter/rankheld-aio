# MCP Client Setup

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
