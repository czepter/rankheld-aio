import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AdminMcpAuthError,
  getAdminMcpSecret,
  requireAdminMcpToken,
} from "../auth";

const ORIGINAL = process.env.ADMIN_MCP_TOKEN;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.ADMIN_MCP_TOKEN;
  else process.env.ADMIN_MCP_TOKEN = ORIGINAL;
});

describe("admin mcp auth", () => {
  it("throws at getAdminMcpSecret when the env var is unset", () => {
    delete process.env.ADMIN_MCP_TOKEN;
    expect(() => getAdminMcpSecret()).toThrow(/ADMIN_MCP_TOKEN/);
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
      expect((error as AdminMcpAuthError).headers["WWW-Authenticate"]).toContain(
        "Bearer",
      );
    }
  });

  it("throws 401 for a missing header", () => {
    process.env.ADMIN_MCP_TOKEN = "s3cret";
    expect(() => requireAdminMcpToken(undefined)).toThrow(AdminMcpAuthError);
  });
});
