import { afterEach, describe, expect, it } from "vitest";

import { getAdminMcpConfirmSecret } from "#server/utils/mcp/oauth-runtime";

const ORIGINAL = process.env.MCP_OAUTH_JWT_SECRET;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.MCP_OAUTH_JWT_SECRET;
  else process.env.MCP_OAUTH_JWT_SECRET = ORIGINAL;
});

describe("getAdminMcpConfirmSecret", () => {
  it("is derived from the JWT secret, stable, and never equal to it", () => {
    delete process.env.MCP_OAUTH_JWT_SECRET;
    const a = getAdminMcpConfirmSecret({ betterAuthSecret: "one-secret" });
    expect(getAdminMcpConfirmSecret({ betterAuthSecret: "one-secret" })).toBe(
      a,
    );
    expect(a).not.toBe("one-secret");
    expect(getAdminMcpConfirmSecret({ betterAuthSecret: "other" })).not.toBe(a);
  });
});
