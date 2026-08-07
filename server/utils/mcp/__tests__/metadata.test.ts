import { describe, expect, it } from "vitest";

import {
  buildMcpAuthorizationServerMetadata,
  buildMcpProtectedResourceMetadata,
} from "../metadata";

describe("MCP OAuth metadata", () => {
  it("uses one canonical MCP resource URI across protected resource metadata", () => {
    const metadata = buildMcpProtectedResourceMetadata(
      "https://RANKHELD.example.com",
    );

    expect(metadata.resource).toBe("https://rankheld.example.com/api/mcp");
    expect(metadata.authorization_servers).toEqual([
      "https://rankheld.example.com",
    ]);
  });

  it("publishes authorization endpoints and supported scopes", () => {
    const metadata = buildMcpAuthorizationServerMetadata(
      "https://rankheld.example.com",
    );

    expect(metadata.authorization_endpoint).toBe(
      "https://rankheld.example.com/api/oauth/authorize",
    );
    expect(metadata.token_endpoint).toBe(
      "https://rankheld.example.com/api/oauth/token",
    );
    expect(metadata.registration_endpoint).toBe(
      "https://rankheld.example.com/api/oauth/register",
    );
    expect(metadata.token_endpoint_auth_methods_supported).toEqual(["none"]);
    expect(metadata.scopes_supported).toContain("rankheld:project:read");
    expect(metadata.scopes_supported).toContain("rankheld:keyword:write");
  });

  it("supports protected-resource metadata for explicit resource paths", () => {
    const metadata = buildMcpProtectedResourceMetadata(
      "https://rankheld.example.com",
      "/api/admin/mcp",
    );

    expect(metadata.resource).toBe(
      "https://rankheld.example.com/api/admin/mcp",
    );
    expect(metadata.authorization_servers).toEqual([
      "https://rankheld.example.com",
    ]);
  });
});
