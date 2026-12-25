import { beforeAll, expect, it, vi } from "vitest";

import { updateInstanceSettings } from "#server/services/settings/instance-settings";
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

describeIntegration("GET/PUT /api/projects/:cuid/weekly-report", () => {
  let getHandler: typeof import("#server/api/projects/[cuid]/weekly-report.get").default;
  let putHandler: typeof import("#server/api/projects/[cuid]/weekly-report.put").default;

  beforeAll(async () => {
    getHandler = (await import("#server/api/projects/[cuid]/weekly-report.get"))
      .default;
    putHandler = (await import("#server/api/projects/[cuid]/weekly-report.put"))
      .default;
  });

  for (const teams of [true, false]) {
    it(`lets the owner read and write (teams ${teams ? "on" : "off"}), and validates the body`, async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "wr-route-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "wr-route-project",
        });
        await updateInstanceSettings(owner.id, { "teams.enabled": teams });
        await mockSession(owner.id);
        const params = { cuid: project.cuid };

        expect(
          await callEndpoint(putHandler, {
            method: "PUT",
            params,
            body: { enabled: false },
          }),
        ).toEqual({ enabled: false, projectMailsOff: false });
        expect(
          await callEndpoint(getHandler, { method: "GET", params }),
        ).toEqual({ enabled: false, projectMailsOff: false });
        await expect(
          callEndpoint(putHandler, {
            method: "PUT",
            params,
            body: { enabled: false, other: 1 },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });
  }
});
