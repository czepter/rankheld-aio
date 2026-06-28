import { describe, expect, it } from "vitest";

import { createMemoryMcpOAuthStore } from "#server/utils/mcp/oauth";
import {
  MCP_JSON_RPC_NO_RESPONSE,
  handleMcpJsonRpc,
} from "#server/utils/mcp/server";
import { signMcpAccessToken } from "#server/utils/mcp/token";

const issuer = "https://rankheld.example.com";
const resource = "https://rankheld.example.com/api/mcp";
const secret = "test-secret-with-at-least-32-characters";
const metadataUrl =
  "https://rankheld.example.com/.well-known/oauth-protected-resource";

async function createAuth(
  scopes:
    | ["rankheld:project:read"]
    | ["rankheld:analysis:read"]
    | ["rankheld:keyword:write"],
) {
  const store = createMemoryMcpOAuthStore();
  await store.createClient({
    clientId: "client_1",
    clientSecretHash: null,
    clientName: "Codex",
    redirectUris: ["http://localhost:5555/callback"],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    scope: scopes.join(" "),
    tokenEndpointAuthMethod: "none",
    createdByUserId: null,
  });
  const token = await signMcpAccessToken(
    {
      issuer,
      subject: "user_1",
      audience: resource,
      scopes,
      clientId: "client_1",
      tokenId: "token_1",
      expiresInSeconds: 60,
    },
    secret,
  );
  return {
    authorization: `Bearer ${token}`,
    store,
    tokenOptions: { issuer, audience: resource, secret },
    metadataUrl,
  };
}

describe("MCP JSON-RPC skeleton", () => {
  it("lists registered tools for a valid token", async () => {
    const result = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      await createAuth(["rankheld:project:read"]),
    );

    expect(result).toMatchObject({ jsonrpc: "2.0", id: 1 });
    expect(
      result.result.tools.map((tool: { name: string }) => tool.name),
    ).toContain("rankheld_list_projects");
  });

  it("accepts initialized lifecycle notifications without a JSON-RPC response", async () => {
    const result = await handleMcpJsonRpc(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      await createAuth(["rankheld:project:read"]),
    );

    expect(result).toBe(MCP_JSON_RPC_NO_RESPONSE);
  });

  it("advertises keyword target page keyword selector requirements", async () => {
    const result = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 5, method: "tools/list" },
      await createAuth(["rankheld:project:read"]),
    );

    const tool = result.result.tools.find(
      (item: { name: string }) =>
        item.name === "rankheld_set_keyword_target_page",
    );

    expect(tool.inputSchema).toMatchObject({
      required: ["project_cuid", "target_page_cuid"],
      anyOf: [
        { required: ["keyword_query"] },
        { required: ["keyword_query_cuid"] },
      ],
    });
  });

  it("returns 403 when a scoped tool call lacks its required scope", async () => {
    await expect(
      handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "rankheld_list_projects", arguments: {} },
        },
        await createAuth(["rankheld:analysis:read"]),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("invokes an injected tool handler after scope validation", async () => {
    const result = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "rankheld_list_projects", arguments: { limit: 1 } },
      },
      {
        ...(await createAuth(["rankheld:project:read"])),
        toolHandlers: {
          rankheld_list_projects: async ({ input, auth }) => ({
            projects: [{ cuid: "project_1", requested: input.limit }],
            userId: auth.userId,
          }),
        },
      },
    );

    expect(result.result.content[0].type).toBe("json");
    expect(result.result.content[0].json).toEqual({
      projects: [{ cuid: "project_1", requested: 1 }],
      userId: "user_1",
    });
  });

  it("requires keyword write scope for the keyword target page tool", async () => {
    await expect(
      handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "rankheld_set_keyword_target_page", arguments: {} },
        },
        await createAuth(["rankheld:analysis:read"]),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
