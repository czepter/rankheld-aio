# MCP SDK Spike Notes

Decision: Use the MCP TypeScript SDK packages that expose `McpServer` and a Node/HTTP Streamable HTTP transport if they can be adapted to h3 event request/response objects. If the transport requires raw Node `IncomingMessage`/`ServerResponse`, keep Nitro routes as thin adapters and isolate SDK binding in `server/utils/mcp/server.ts`.

Rejected: separate Express service. It violates the in-app deployment decision and adds another runtime.

Package versions checked on 2026-06-12:

- `@modelcontextprotocol/server`: `2.0.0-alpha.2`
- `@modelcontextprotocol/node`: `2.0.0-alpha.2`
- `@modelcontextprotocol/express`: `2.0.0-alpha.2`

Verification:

- Package versions checked with `pnpm view`.
- Nitro adapter shape will be kept behind `server/utils/mcp/server.ts` so route handlers do not depend on SDK internals.
