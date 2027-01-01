import { afterEach, describe, expect, it, vi } from "vitest";
import { signMcpAccessToken } from "#server/utils/mcp/token";
import {
  AdminMcpAuthError,
  authenticateAdminMcpRequest,
  getAdminMcpStaticToken,
  requireAdminMcpToken,
  type AdminMcpAuthDeps,
} from "../auth";

const { timingSafeEqualSpy } = vi.hoisted(() => ({
  timingSafeEqualSpy: vi.fn(),
}));

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    timingSafeEqual(a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) {
      timingSafeEqualSpy(a, b);
      return actual.timingSafeEqual(a, b);
    },
  };
});

const ORIGINAL = process.env.ADMIN_MCP_TOKEN;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.ADMIN_MCP_TOKEN;
  else process.env.ADMIN_MCP_TOKEN = ORIGINAL;
});

describe("admin mcp auth", () => {
  it("reports the static token as absent when the env var is unset", () => {
    delete process.env.ADMIN_MCP_TOKEN;
    expect(getAdminMcpStaticToken()).toBeUndefined();
  });

  it("never matches a static bearer when ADMIN_MCP_TOKEN is unset, not even an empty one", () => {
    delete process.env.ADMIN_MCP_TOKEN;
    expect(() => requireAdminMcpToken("Bearer ")).toThrow(AdminMcpAuthError);
    expect(() => requireAdminMcpToken("Bearer anything")).toThrow(
      AdminMcpAuthError,
    );
  });

  it("returns an admin principal for the correct bearer", () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    const principal = requireAdminMcpToken("Bearer s3cret");
    expect(principal).toEqual({ kind: "admin", subject: "admin" });
  });

  it("throws 401 with WWW-Authenticate for a wrong token", () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    try {
      requireAdminMcpToken("Bearer wrong");
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AdminMcpAuthError);
      expect((error as AdminMcpAuthError).statusCode).toBe(401);
      expect(
        (error as AdminMcpAuthError).headers["WWW-Authenticate"],
      ).toContain("Bearer");
    }
  });

  it("throws 401 for a missing header", () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    expect(() => requireAdminMcpToken(undefined)).toThrow(AdminMcpAuthError);
  });

  it("compares static tokens via fixed-length SHA-256 digests without early length exit (N-3)", () => {
    process.env.ADMIN_MCP_TOKEN = "much-longer-admin-mcp-secret";
    timingSafeEqualSpy.mockClear();

    expect(() => requireAdminMcpToken("Bearer x")).toThrow(AdminMcpAuthError);
    expect(timingSafeEqualSpy).toHaveBeenCalledTimes(1);
    const [left, right] = timingSafeEqualSpy.mock.calls[0] as [Buffer, Buffer];
    expect(left.byteLength).toBe(32);
    expect(right.byteLength).toBe(32);
  });
});

describe("authenticateAdminMcpRequest", () => {
  const issuer = "https://aio.example.com";
  const audience = `${issuer}/api/admin/mcp`;
  const secret = "test-secret-with-at-least-32-characters";
  const metadataUrl = `${issuer}/.well-known/oauth-protected-resource/api/admin/mcp`;

  function deps(overrides: Partial<AdminMcpAuthDeps> = {}): AdminMcpAuthDeps {
    return {
      store: {
        findClient: async () => ({ clientId: "c1", revokedAt: null }),
        findActiveConsent: async () => ({ id: 1, createdAt: new Date(0) }),
      } as unknown as AdminMcpAuthDeps["store"],
      tokenOptions: { issuer, audience, secret },
      metadataUrl,
      isActiveAdminUser: async () => true,
      ...overrides,
    };
  }

  function token(scopes: string[] = ["rankheld:admin"], aud = audience) {
    return signMcpAccessToken(
      {
        issuer,
        subject: "u1",
        audience: aud,
        scopes: scopes as never,
        clientId: "c1",
        tokenId: "jti",
        expiresInSeconds: 60,
      },
      secret,
    );
  }

  it("keeps accepting the static token, without touching the OAuth deps", async () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    const principal = await authenticateAdminMcpRequest(
      "Bearer s3cret",
      deps({
        isActiveAdminUser: async () => {
          throw new Error("must not be called");
        },
      }),
    );
    expect(principal).toEqual({ kind: "admin", subject: "admin" });
  });

  it("returns an oauth principal pinned to the user and client", async () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    const principal = await authenticateAdminMcpRequest(
      `Bearer ${await token()}`,
      deps(),
    );
    expect(principal).toEqual({
      kind: "admin",
      subject: "oauth",
      userId: "u1",
      clientId: "c1",
    });
  });

  it("sends a bare challenge with resource_metadata when no credential is presented", async () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    const error = await authenticateAdminMcpRequest(undefined, deps()).catch(
      (e) => e as AdminMcpAuthError,
    );
    expect(error).toBeInstanceOf(AdminMcpAuthError);
    const header = (error as AdminMcpAuthError).headers["WWW-Authenticate"];
    expect(header).toContain(`resource_metadata="${metadataUrl}"`);
    // No `error=` on a first, credential-less request (RFC 6750 §3.1).
    expect(header).not.toContain("error=");
  });

  it("flags a rejected token as invalid_token so the client refreshes", async () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    const error = await authenticateAdminMcpRequest(
      "Bearer not-a-jwt",
      deps(),
    ).catch((e) => e as AdminMcpAuthError);
    expect((error as AdminMcpAuthError).statusCode).toBe(401);
    expect((error as AdminMcpAuthError).headers["WWW-Authenticate"]).toContain(
      'error="invalid_token"',
    );
  });

  it("rejects a token minted for the user MCP audience", async () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    await expect(
      authenticateAdminMcpRequest(
        `Bearer ${await token(["rankheld:admin"], `${issuer}/api/mcp`)}`,
        deps(),
      ),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("403s a token without the admin scope", async () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    await expect(
      authenticateAdminMcpRequest(
        `Bearer ${await token(["offline_access"])}`,
        deps(),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("403s when the user is no longer an admin", async () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    await expect(
      authenticateAdminMcpRequest(
        `Bearer ${await token()}`,
        deps({ isActiveAdminUser: async () => false }),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("still authenticates OAuth admins when ADMIN_MCP_TOKEN is unset", async () => {
    delete process.env.ADMIN_MCP_TOKEN;
    const principal = await authenticateAdminMcpRequest(
      `Bearer ${await token()}`,
      deps(),
    );
    expect(principal).toMatchObject({ subject: "oauth", userId: "u1" });
  });

  it("rejects an arbitrary bearer when ADMIN_MCP_TOKEN is unset", async () => {
    delete process.env.ADMIN_MCP_TOKEN;
    await expect(
      authenticateAdminMcpRequest("Bearer anything", deps()),
    ).rejects.toMatchObject({ statusCode: 401 });
  });
});
