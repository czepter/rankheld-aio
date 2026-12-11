import { beforeAll, expect, it, vi } from "vitest";

import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function mockSession(isAdmin: boolean) {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: (...args: unknown[]) => unknown } };
  };
  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue({
    session: { id: "s" },
    user: { id: "u", role: isAdmin ? "admin" : "member" },
  });
}

describeIntegration("GET /api/admin/provider-costs", () => {
  let handler: typeof import("#server/api/admin/provider-costs.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/admin/provider-costs.get")).default;
  });

  it("403s a non-admin session", async () => {
    await withCleanDb(async () => {
      await mockSession(false);
      await expect(callEndpoint(handler)).rejects.toMatchObject({
        statusCode: 403,
      });
    });
  });

  it("returns an empty month report for an admin", async () => {
    await withCleanDb(async () => {
      await mockSession(true);
      const report = await callEndpoint<{
        period: string;
        actualUsd: number;
        projects: unknown[];
      }>(handler);
      expect(report).toMatchObject({
        period: "month",
        actualUsd: 0,
        projects: [],
      });
    });
  });

  it("400s an unknown period", async () => {
    await withCleanDb(async () => {
      await mockSession(true);
      await expect(
        callEndpoint(handler, { query: { period: "year" } }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });
});
