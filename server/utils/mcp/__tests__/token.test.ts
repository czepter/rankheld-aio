import { describe, expect, it } from "vitest";

import { createOpaqueToken, hashToken, verifyPkceS256 } from "../crypto";
import { signMcpAccessToken, verifyMcpAccessToken } from "../token";

const secret = "test-secret-with-at-least-32-characters";
const issuer = "https://rankheld.example.com";
const audience = "https://rankheld.example.com/api/mcp";

describe("MCP OAuth token utilities", () => {
  it("creates opaque random tokens", () => {
    const first = createOpaqueToken();
    const second = createOpaqueToken();

    expect(first).not.toBe(second);
    expect(first.length).toBeGreaterThan(32);
    expect(first).not.toMatch(/[+/=]/);
  });

  it("hashes token material deterministically without exposing the token", () => {
    const token = "secret-refresh-token";

    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toContain(token);
  });

  it("verifies only S256 PKCE challenges", async () => {
    const verifier = "correct horse battery staple";
    const challenge = hashToken(verifier);

    expect(verifyPkceS256(verifier, challenge)).toBe(true);
    expect(verifyPkceS256(verifier, verifier)).toBe(false);
  });

  it("signs and verifies MCP access tokens with audience and scopes", async () => {
    const token = await signMcpAccessToken(
      {
        issuer,
        subject: "user_1",
        audience,
        scopes: ["rankheld:project:read", "offline_access"],
        clientId: "client_1",
        tokenId: "jti_1",
        expiresInSeconds: 60,
      },
      secret,
    );

    const claims = await verifyMcpAccessToken(token, {
      issuer,
      audience,
      secret,
      requiredScope: "rankheld:project:read",
    });

    expect(claims.sub).toBe("user_1");
    expect(claims.client_id).toBe("client_1");
    expect(claims.scope).toBe("rankheld:project:read offline_access");
    expect(claims.jti).toBe("jti_1");
  });

  it("rejects access tokens for another audience", async () => {
    const token = await signMcpAccessToken(
      {
        issuer,
        subject: "user_1",
        audience,
        scopes: ["rankheld:project:read"],
        clientId: "client_1",
        tokenId: "jti_2",
        expiresInSeconds: 60,
      },
      secret,
    );

    await expect(
      verifyMcpAccessToken(token, {
        issuer,
        audience: "https://rankheld.example.com/other",
        secret,
      }),
    ).rejects.toThrow();
  });

  it("rejects expired access tokens", async () => {
    const token = await signMcpAccessToken(
      {
        issuer,
        subject: "user_1",
        audience,
        scopes: ["rankheld:project:read"],
        clientId: "client_1",
        tokenId: "jti_3",
        expiresInSeconds: -1,
      },
      secret,
    );

    await expect(
      verifyMcpAccessToken(token, { issuer, audience, secret }),
    ).rejects.toThrow();
  });

  it("rejects access tokens that lack a required scope", async () => {
    const token = await signMcpAccessToken(
      {
        issuer,
        subject: "user_1",
        audience,
        scopes: ["rankheld:project:read"],
        clientId: "client_1",
        tokenId: "jti_4",
        expiresInSeconds: 60,
      },
      secret,
    );

    await expect(
      verifyMcpAccessToken(token, {
        issuer,
        audience,
        secret,
        requiredScope: "rankheld:annotation:write",
      }),
    ).rejects.toThrow("Missing required MCP scope");
  });
});
