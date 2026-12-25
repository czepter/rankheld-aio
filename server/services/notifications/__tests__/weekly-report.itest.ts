import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import * as projectRepo from "#server/repositories/project.repo";
import {
  getWeeklyReport,
  setWeeklyReport,
} from "#server/services/notifications/weekly-report";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import {
  makeProject,
  makeProjectMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import type { ServiceError } from "#server/services/errors";

const rejection = async (promise: Promise<unknown>) =>
  (await promise.then(
    () => null,
    (error: unknown) => error,
  )) as ServiceError | null;

async function world(teams: boolean) {
  const owner = await makeUser({ id: "wr-owner" });
  const editor = await makeUser({ id: "wr-editor" });
  const viewer = await makeUser({ id: "wr-viewer" });
  const stranger = await makeUser({ id: "wr-stranger" });
  const project = await makeProject({ userId: owner.id, cuid: "wr-project" });
  await makeProjectMember({
    projectId: project.id,
    userId: editor.id,
    role: "editor",
  });
  await makeProjectMember({
    projectId: project.id,
    userId: viewer.id,
    role: "viewer",
  });
  await updateInstanceSettings(owner.id, { "teams.enabled": teams });
  return { owner, editor, viewer, stranger, project };
}

const stored = async (projectId: number) =>
  (
    await db
      .select({ enabled: projects.weeklyReportEnabled })
      .from(projects)
      .where(eq(projects.id, projectId))
  )[0]?.enabled;

describeIntegration("the owner's weekly report switch", () => {
  for (const teams of [true, false]) {
    it(`is on for a new project, and the owner switches it off and on (teams ${teams ? "on" : "off"})`, async () => {
      await withCleanDb(async () => {
        const w = await world(teams);
        expect(await stored(w.project.id)).toBe(true);
        expect(await getWeeklyReport(w.owner.id, "wr-project")).toEqual({
          enabled: true,
          projectMailsOff: false,
        });

        await setWeeklyReport(w.owner.id, "wr-project", false);
        expect(await stored(w.project.id)).toBe(false);
        expect(await getWeeklyReport(w.owner.id, "wr-project")).toEqual({
          enabled: false,
          projectMailsOff: false,
        });
        expect(await projectRepo.listNotificationContexts()).toMatchObject([
          { mailsEnabled: true, weeklyReportEnabled: false },
        ]);

        await setWeeklyReport(w.owner.id, "wr-project", true);
        expect(await stored(w.project.id)).toBe(true);
      });
    });
  }

  it("reports all mails as off only while teams are on", async () => {
    await withCleanDb(async () => {
      const w = await world(true);
      await projectRepo.setMailsEnabled(w.project.id, false);
      expect(
        (await getWeeklyReport(w.owner.id, "wr-project")).projectMailsOff,
      ).toBe(true);

      await updateInstanceSettings(w.owner.id, { "teams.enabled": false });
      expect(
        (await getWeeklyReport(w.owner.id, "wr-project")).projectMailsOff,
      ).toBe(false);
    });
  });

  it("is the owner's alone: editor and viewer get 403, a stranger 404", async () => {
    await withCleanDb(async () => {
      const w = await world(true);

      for (const [person, status] of [
        [w.editor, 403],
        [w.viewer, 403],
        [w.stranger, 404],
      ] as const) {
        expect(
          (await rejection(setWeeklyReport(person.id, "wr-project", false)))
            ?.statusCode,
        ).toBe(status);
        expect(
          (await rejection(getWeeklyReport(person.id, "wr-project")))
            ?.statusCode,
        ).toBe(status);
      }
      expect(await stored(w.project.id)).toBe(true);
    });
  });
});
