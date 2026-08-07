// This suite exists to prove that installNitroGlobals() now installs
// getRouterParams (plural), the h3 global server/api/projects/[cuid]/overview.get.ts
// calls at line ~259. Before that global was added, importing the handler
// under Vitest threw `ReferenceError: getRouterParams is not defined` — the
// module couldn't even load, let alone run. This test only needs to prove
// module load + router-param plumbing reach the handler; it deliberately
// does not assert on overview's full response shape (that is Task 2's job).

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

describeIntegration(
  "GET /api/projects/[cuid]/overview.get param plumbing",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/overview.get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/projects/[cuid]/overview.get"))
        .default;
    });

    it("loads the module and returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "overview-owner" });
        const otherUser = await makeUser({ id: "overview-other-user" });

        const project = await makeProject({
          userId: owner.id,
          cuid: "overview-params-project",
          name: "Overview Params Project",
          rootUrl: "https://overview-params.example.com",
        });

        await mockSession(otherUser.id);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
