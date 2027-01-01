import { describe, expect, it, vi } from "vitest";

import { createPostgresMcpOAuthStore } from "#server/services/mcp/oauth-store";

const insertConsent = vi.hoisted(() =>
  vi.fn(async (values: Record<string, unknown>) => ({
    id: 1,
    revokedAt: null,
    ...values,
  })),
);

vi.mock("#server/repositories/mcp-oauth.repo", () => ({
  revokeActiveConsents: vi.fn(),
  insertConsent,
}));

describe("consent creation time", () => {
  it("uses the application clock, the one access tokens are stamped with", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-01T12:00:00Z") });

    await createPostgresMcpOAuthStore().createConsent({
      clientId: "c1",
      userId: "u1",
      resource: "https://rankheld.example.com/api/mcp",
      scope: "rankheld:project:read",
    });

    expect(insertConsent).toHaveBeenCalledWith(
      expect.objectContaining({
        createdAt: new Date("2027-01-01T12:00:00Z"),
      }),
    );
    vi.useRealTimers();
  });
});
