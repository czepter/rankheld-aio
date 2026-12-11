import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateById: vi.fn(),
  deleteByUserId: vi.fn(),
  revokeAllForUser: vi.fn(),
  revokeAllApiKeys: vi.fn(),
}));

vi.mock("#server/repositories/mcp-api-key.repo", () => ({
  revokeAllForUser: mocks.revokeAllApiKeys,
}));
vi.mock("#server/repositories/user.repo", () => ({
  updateById: mocks.updateById,
}));
vi.mock("#server/repositories/session.repo", () => ({
  deleteByUserId: mocks.deleteByUserId,
}));
vi.mock("#server/repositories/mcp-oauth.repo", () => ({
  revokeAllForUser: mocks.revokeAllForUser,
}));

const { updateUser } = await import("../users");

describe("updateUser ban", () => {
  beforeEach(() => vi.clearAllMocks());

  it("deletes sessions and revokes MCP consents/tokens/API keys when banning", async () => {
    await updateUser("u1", { ban: true });

    expect(mocks.updateById).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ bannedAt: expect.any(Date) }),
    );
    expect(mocks.deleteByUserId).toHaveBeenCalledWith("u1");
    expect(mocks.revokeAllForUser).toHaveBeenCalledWith("u1", expect.any(Date));
    expect(mocks.revokeAllApiKeys).toHaveBeenCalledWith("u1", expect.any(Date));
  });

  it("leaves sessions alone for non-ban updates", async () => {
    await updateUser("u1", { unban: true, name: "x" });

    expect(mocks.deleteByUserId).not.toHaveBeenCalled();
    expect(mocks.revokeAllForUser).not.toHaveBeenCalled();
    expect(mocks.revokeAllApiKeys).not.toHaveBeenCalled();
  });
});
