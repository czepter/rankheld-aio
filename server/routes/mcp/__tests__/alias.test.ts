import { describe, expect, it, vi } from "vitest";

// The handlers rely on Nitro's ambient auto-imports and import the session
// module, which opens Redis/Postgres connections; both are stubbed so only the
// wiring is under test.
vi.mock("#server/utils/mcp/user/session", () => ({
  handleUserMcpRequest: vi.fn(),
}));
vi.mock("#server/utils/mcp/error-boundary", () => ({
  toSafeMcpServiceError: vi.fn(),
}));
vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);

describe("/mcp serves the same handlers as /api/mcp", () => {
  it("GET", async () => {
    const alias = await import("../index.get");
    const original = await import("../../../api/mcp/index.get");
    expect(alias.default).toBe(original.default);
  });

  it("POST", async () => {
    const alias = await import("../index.post");
    const original = await import("../../../api/mcp/index.post");
    expect(alias.default).toBe(original.default);
  });

  it("DELETE", async () => {
    const alias = await import("../index.delete");
    const original = await import("../../../api/mcp/index.delete");
    expect(alias.default).toBe(original.default);
  });
});
