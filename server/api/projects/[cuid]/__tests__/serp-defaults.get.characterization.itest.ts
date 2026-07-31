// This test freezes server/api/projects/[cuid]/serp-defaults.get.ts's
// current response contract exactly as it behaves today, bugs included.
// Sub-project 5 moves this endpoint's queries onto the service layer; this
// snapshot is the gate that move must reproduce byte-for-byte.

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
  "GET /api/projects/:cuid/serp-defaults characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/serp-defaults.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/serp-defaults.get")
      ).default;
    });

    it("matches the committed response contract when defaults are unset", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "serp-defaults-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-serp-defaults",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          defaultSerpLocationCode: number | null;
          defaultSerpLanguageCode: string | null;
        }>(handler, { params: { cuid: project.cuid } });

        expect(result).toEqual({
          defaultSerpLocationCode: null,
          defaultSerpLanguageCode: null,
        });
        expect(result).toMatchSnapshot();
      });
    });

    it("returns 401 when unauthenticated", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "serp-defaults-owner-401" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-serp-defaults-401",
        });

        await mockSession(null);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 401 });
      });
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "serp-defaults-owner-2" });
        const other = await makeUser({ id: "serp-defaults-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-serp-defaults-guarded",
        });

        // Non-vacuous: dropping the ownership clause would resolve the
        // owner's project for this intruder session.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
