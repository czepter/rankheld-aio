import { beforeEach, describe, expect, it, vi } from "vitest";

import { AdminMcpAuthError } from "#server/utils/mcp/admin/auth";

// The three verb handlers are thin delegations, so `#server/utils/mcp/admin/session`
// is mocked out — it has import-time reach into Redis/Postgres that a unit test
// cannot provide. What's asserted here is only the wiring: every verb hands the
// event to the same handler and routes a throw through the same boundary.
const handleAdminMcpRequestMock = vi.fn();
const respondToAdminMcpErrorMock = vi.fn((_event: unknown, error: unknown) => {
  throw error;
});

vi.mock("#server/utils/mcp/admin/session", () => ({
  handleAdminMcpRequest: handleAdminMcpRequestMock,
  respondToAdminMcpError: respondToAdminMcpErrorMock,
}));

const VERBS = [
  ["POST", "../index.post"],
  ["GET", "../index.get"],
  ["DELETE", "../index.delete"],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
});

describe.each(VERBS)("%s /api/admin/mcp", (_verb, modulePath) => {
  it("delegates the event to the shared admin MCP handler", async () => {
    handleAdminMcpRequestMock.mockResolvedValue(undefined);
    const handler = (await import(modulePath)).default;
    const event = { marker: true };

    await handler(event as never);

    expect(handleAdminMcpRequestMock).toHaveBeenCalledWith(event);
    expect(respondToAdminMcpErrorMock).not.toHaveBeenCalled();
  });

  it("routes a thrown auth error through the shared error boundary", async () => {
    const authError = new AdminMcpAuthError();
    handleAdminMcpRequestMock.mockRejectedValue(authError);
    const handler = (await import(modulePath)).default;

    await expect(handler({} as never)).rejects.toBe(authError);
    expect(respondToAdminMcpErrorMock).toHaveBeenCalledWith({}, authError);
  });
});
