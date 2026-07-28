// This test freezes server/api/projects/[cuid]/serp-defaults.patch.ts's
// current response contract exactly as it behaves today, bugs included.
// Sub-project 5 moves this endpoint's queries onto the service layer; this
// snapshot is the gate that move must reproduce byte-for-byte.
//
// The handler never throws 400 for a malformed body — an invalid
// `locationCode`/`languageCode` simply normalizes to `null` and is written
// as such. That is pinned as-is below, not "fixed".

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
  "PATCH /api/projects/:cuid/serp-defaults characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/serp-defaults.patch").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/serp-defaults.patch")
      ).default;
    });

    it("matches the committed response contract for a valid update", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "serp-defaults-patch-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-serp-defaults-patch",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          defaultSerpLocationCode: number | null;
          defaultSerpLanguageCode: string | null;
        }>(handler, {
          method: "PATCH",
          params: { cuid: project.cuid },
          body: { locationCode: 2840, languageCode: "en" },
        });

        expect(result).toEqual({
          defaultSerpLocationCode: 2840,
          defaultSerpLanguageCode: "en",
        });
        expect(result).toMatchSnapshot();
      });
    });

    it("normalizes an invalid body to null instead of rejecting it", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "serp-defaults-patch-invalid" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-serp-defaults-patch-invalid",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          defaultSerpLocationCode: number | null;
          defaultSerpLanguageCode: string | null;
        }>(handler, {
          method: "PATCH",
          params: { cuid: project.cuid },
          body: { locationCode: "not-a-number", languageCode: "" },
        });

        expect(result).toEqual({
          defaultSerpLocationCode: null,
          defaultSerpLanguageCode: null,
        });
      });
    });

    it("returns 401 when unauthenticated", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "serp-defaults-patch-401" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-serp-defaults-patch-401",
        });

        await mockSession(null);

        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { cuid: project.cuid },
            body: { locationCode: 1, languageCode: "en" },
          }),
        ).rejects.toMatchObject({ statusCode: 401 });
      });
    });

    it("returns 404 for a project owned by a different user (before any write)", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "serp-defaults-patch-owner-2" });
        const other = await makeUser({ id: "serp-defaults-patch-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-serp-defaults-patch-guarded",
        });

        // Non-vacuous: dropping the ownership clause would resolve the
        // owner's project for this intruder session and let them overwrite
        // its SERP defaults.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { cuid: project.cuid },
            body: { locationCode: 999, languageCode: "de" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
