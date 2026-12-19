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
| URL                               | `https://aio.rankheld.de/api/mcp`                       |
| Bearer token environment variable | `RANKHELD_MCP_TOKEN`                                    |
| Header                            | Leave empty unless the client requires a static header. |
| Environment header                | `Authorization` / `Bearer ${RANKHELD_MCP_TOKEN}`        |

Use either the bearer token environment variable field or the environment
header fallback, not both, when the client supports both options. OAuth-capable
clients should prefer the Codex or Claude Code setup above.

## API keys

For scripts and clients that cannot do OAuth. OAuth-capable clients should keep
using the setups above.

Create a key in the account area under MCP: a name, the scopes, all projects or
a selection, and an expiry (90 days unless changed, at most 365). The key starts
with `rh_` and is shown once; Rankheld stores only a hash of it, so a lost key
is replaced, not recovered.

Send it as a bearer token to `/api/mcp`:

```toml
[mcp_servers.rankheld]
url = "https://rankheld.example.com/api/mcp"
bearer_token_env_var = "RANKHELD_MCP_TOKEN"
```

```bash
export RANKHELD_MCP_TOKEN='rh_...'
```

```bash
claude mcp add --transport http rankheld https://rankheld.example.com/api/mcp \
  --header "Authorization: Bearer ${RANKHELD_MCP_TOKEN}"
```

- Scopes are the user MCP scopes: `rankheld:project:read`,
  `rankheld:analysis:read`, `rankheld:annotation:write`,
  `rankheld:context:write`, `rankheld:keyword:write`,
  `rankheld:indexing:write`. Nothing is preselected; `rankheld:keyword:write`
  causes provider costs: besides adding tracked keywords and live People-also-ask
  lookups it starts page comparisons (no provider cost, but a daily limit per
  project) and reads the backlinks of a comparison's pages (a paid provider call
  per page; the first call returns the price and a `confirmToken`). `rankheld:indexing:write` covers two things: asking
  Google about a page's index status, which spends the Search Console
  property's daily URL inspection quota, and submitting page URLs to search
  engines. A key never gets
  `rankheld:admin` and does not work on the admin MCP.
- A key limited to selected projects sees no other project. A project outside
  the selection answers like one that does not exist. Projects added later are
  only included with "all projects".
- Tool checks, confirm tokens, the audit log and the spend limit are the same as
  with OAuth. The audit log names the key as `api-key:<key id>`.
- A revoked or expired key gets 401 on the next request. Banning or deleting the
  account ends its keys.

## Request limit

`/api/mcp` accepts 300 requests per user and minute, counted across all of that
user's keys and connected clients. Over the limit it answers 429 with
`Retry-After`.

## Admin MCP (operator connector)

The operator-only admin MCP at `https://aio.rankheld.de/api/admin/mcp` is a
second OAuth resource on the same authorization server as the user MCP. It can
be added as a custom connector in Claude (Settings → Connectors → Add custom
connector) or ChatGPT with just that URL — no client secret:

1. The client discovers the authorization server through
   `/.well-known/oauth-protected-resource/api/admin/mcp` (advertised in the
   `WWW-Authenticate` challenge) and registers itself via Dynamic Client
   Registration.
2. Sign in to Rankheld with an **administrator** account and approve the
   "Operator access" request. A non-admin account is sent back to the client
   with `error=access_denied` and never sees an Allow button.
3. The client receives a 15-minute access token (`aud` =
   `https://aio.rankheld.de/api/admin/mcp`, scope `rankheld:admin`) plus a
   refresh token (`offline_access`).

How it is kept separate from the user MCP:

- Scope `rankheld:admin` is only valid for the admin resource and the user
  scopes are only valid for the user resource; `/authorize` and the token
  endpoint both enforce it. A user-MCP token is rejected by the admin endpoint
  on `aud`, and the reverse.
- The admin endpoint re-checks on **every request** that the token's user still
  has the `admin` role and is not banned, that the client is not revoked, and
  that the consent is still active. Demoting an account or revoking the
  connector under account settings cuts access on the next call, not when the
  token expires.
- Destructive tools keep their own confirm-token step; OAuth does not bypass it.
- Existing OAuth clients registered before this scope existed cannot reach the
  admin resource (their registered scope lacks `rankheld:admin`); the connector
  registers a new client on first use.

`ADMIN_MCP_TOKEN` is optional. When set it works as a static bearer for CLI and
server clients; when unset only the OAuth connector can authenticate (the
endpoint no longer answers 503). The destructive tools' confirm tokens are keyed
from `MCP_OAUTH_JWT_SECRET` (falling back to `BETTER_AUTH_SECRET`), not from
`ADMIN_MCP_TOKEN`.

Claude Code:

```bash
claude mcp add --transport http --callback-port 8080 rankheld-admin https://rankheld.example.com/api/admin/mcp
```
