// This test freezes server/api/projects/[cuid]/serp-defaults.patch.ts's
// current response contract exactly as it behaves today, bugs included.
// Sub-project 5 moves this endpoint's queries onto the service layer; this
// snapshot is the gate that move must reproduce byte-for-byte.
//
// RE-RECORDED (security fix, HIGH finding #4): the handler used to never
// throw 400 for a malformed body — a wrong-typed `locationCode` (e.g. the
// string "not-a-number") silently normalized to `null` and overwrote the
// project's valid existing SERP defaults with no error to the caller. That
// was pinned as-is, "bugs included". It is now rejected with 400 via a Zod
// schema (see the handler), following the admin/users/[id].patch.ts pattern.
// The auth -> ownership -> validation ordering is unchanged.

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

    // RE-RECORDED (security fix): previously asserted the body silently
    // normalized to null and the write succeeded. A wrong-typed
    // `locationCode` now rejects with 400 instead of overwriting the
    // project's defaults with null. See the header comment above.
    it("rejects a wrong-typed locationCode with 400 instead of silently nulling existing defaults", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "serp-defaults-patch-invalid" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-serp-defaults-patch-invalid",
        });

        await mockSession(owner.id);

        // Seed valid existing defaults first, proving they survive the
        // rejected request rather than being silently overwritten with null.
        await callEndpoint<{
          defaultSerpLocationCode: number | null;
          defaultSerpLanguageCode: string | null;
        }>(handler, {
          method: "PATCH",
          params: { cuid: project.cuid },
          body: { locationCode: 2840, languageCode: "en" },
        });

        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { cuid: project.cuid },
            body: { locationCode: "not-a-number", languageCode: "" },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });

        await mockSession(owner.id);
        const afterRejectedWrite = await callEndpoint<{
          defaultSerpLocationCode: number | null;
          defaultSerpLanguageCode: string | null;
        }>(
          (await import("#server/api/projects/[cuid]/serp-defaults.get"))
            .default,
          {
            method: "GET",
            params: { cuid: project.cuid },
          },
        );

        expect(afterRejectedWrite).toEqual({
          defaultSerpLocationCode: 2840,
          defaultSerpLanguageCode: "en",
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
