import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("callEndpoint", () => {
  let handler: typeof import("#server/api/projects/index.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/index.get")).default;
  });

  it("returns the authenticated user's projects", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      await makeProject({ userId: user.id, name: "Visible Project" });

      await mockSession(user.id);
      const result = await callEndpoint<{ projects: Array<{ name: string }> }>(
        handler,
      );

      expect(result.projects).toHaveLength(1);
      expect(result.projects[0]?.name).toBe("Visible Project");
    });
  });

  it("rejects an unauthenticated request with 401", async () => {
    await withCleanDb(async () => {
      await mockSession(null);
      await expect(callEndpoint(handler)).rejects.toMatchObject({
        statusCode: 401,
      });
    });
  });

  it("does not leak another user's projects", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const intruder = await makeUser();
      await makeProject({ userId: owner.id, name: "Private Project" });

      await mockSession(intruder.id);
      const result = await callEndpoint<{ projects: unknown[] }>(handler);

      expect(result.projects).toHaveLength(0);
    });
  });
});
