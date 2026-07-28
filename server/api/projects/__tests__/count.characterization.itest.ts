// This test freezes server/api/projects/count.get.ts's current response
// contract exactly as it behaves today, bugs included. Sub-project 5 moves
// this endpoint's queries onto the service layer; this snapshot is the gate
// that move must reproduce byte-for-byte.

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

describeIntegration("GET /api/projects/count characterization", () => {
  let handler: typeof import("#server/api/projects/count.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/count.get")).default;
  });

  it("matches the committed response contract", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "count-owner" });
      await makeProject({ userId: owner.id, cuid: "char-project-count-1" });
      await makeProject({ userId: owner.id, cuid: "char-project-count-2" });

      // A different user's project must never be counted.
      const other = await makeUser({ id: "count-other-owner" });
      await makeProject({ userId: other.id, cuid: "char-project-count-other" });

      await mockSession(owner.id);
      const result = await callEndpoint<{ count: number }>(handler, {});

      expect(result).toEqual({ count: 2 });
      expect(result).toMatchSnapshot();
    });
  });

  it("returns 0 when the user owns no projects", async () => {
    await withCleanDb(async () => {
      await makeUser({ id: "count-owner-none" });

      await mockSession("count-owner-none");
      const result = await callEndpoint<{ count: number }>(handler, {});

      expect(result).toEqual({ count: 0 });
    });
  });

  it("returns 401 when unauthenticated", async () => {
    await withCleanDb(async () => {
      await mockSession(null);

      await expect(callEndpoint(handler, {})).rejects.toMatchObject({
        statusCode: 401,
      });
    });
  });
});
