import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { getProjectMails, setProjectMails } from "#server/services/teams/mails";
import { transferProject } from "#server/services/teams/members";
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

async function world() {
  const owner = await makeUser({ id: "ml-owner", email: "owner@example.com" });
  const editor = await makeUser({ id: "ml-editor" });
  const viewer = await makeUser({ id: "ml-viewer" });
  const stranger = await makeUser({ id: "ml-stranger" });
  const project = await makeProject({ userId: owner.id, cuid: "ml-project" });
  const editorRow = await makeProjectMember({
    projectId: project.id,
    userId: editor.id,
    role: "editor",
  });
  await makeProjectMember({
    projectId: project.id,
    userId: viewer.id,
    role: "viewer",
  });
  await updateInstanceSettings(owner.id, { "teams.enabled": true });
  return { owner, editor, viewer, stranger, project, editorRow };
}

const stored = async (projectId: number) =>
  (
    await db
      .select({ mailsEnabled: projects.mailsEnabled })
      .from(projects)
      .where(eq(projects.id, projectId))
  )[0]?.mailsEnabled;

describeIntegration("the owner's mail switch", () => {
  it("is on for a new project, and the owner switches it off and on", async () => {
    await withCleanDb(async () => {
      const w = await world();

      expect(await getProjectMails(w.owner.id, "ml-project")).toEqual({
        enabled: true,
      });
      expect(await setProjectMails(w.owner.id, "ml-project", false)).toEqual({
        enabled: false,
      });
      expect(await stored(w.project.id)).toBe(false);
      expect(await getProjectMails(w.owner.id, "ml-project")).toEqual({
        enabled: false,
      });
      expect(await setProjectMails(w.owner.id, "ml-project", true)).toEqual({
        enabled: true,
      });
      expect(await stored(w.project.id)).toBe(true);
    });
  });

  it("is the owner's alone: editor and viewer get 403, a stranger 404, and nothing changes", async () => {
    await withCleanDb(async () => {
      const w = await world();

      for (const member of [w.editor, w.viewer]) {
        expect(
          (await rejection(setProjectMails(member.id, "ml-project", false)))
            ?.statusCode,
        ).toBe(403);
        expect(
          (await rejection(getProjectMails(member.id, "ml-project")))
            ?.statusCode,
        ).toBe(403);
      }
      expect(
        (await rejection(setProjectMails(w.stranger.id, "ml-project", false)))
          ?.statusCode,
      ).toBe(404);
      expect(await stored(w.project.id)).toBe(true);
    });
  });

  it("does not exist while teams are off", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await updateInstanceSettings(w.owner.id, { "teams.enabled": false });

      expect(
        (await rejection(setProjectMails(w.owner.id, "ml-project", false)))
          ?.statusCode,
      ).toBe(404);
      expect(
        (await rejection(getProjectMails(w.owner.id, "ml-project")))
          ?.statusCode,
      ).toBe(404);
      expect(await stored(w.project.id)).toBe(true);
    });
  });

  it("is on again for the new owner after a hand-over, whatever the old owner chose", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await setProjectMails(w.owner.id, "ml-project", false);

      await transferProject(w.owner.id, "ml-project", w.editorRow.cuid);

      expect(await stored(w.project.id)).toBe(true);
      expect(await getProjectMails(w.editor.id, "ml-project")).toEqual({
        enabled: true,
      });
      // The old owner is an editor now and cannot touch it.
      expect(
        (await rejection(setProjectMails(w.owner.id, "ml-project", false)))
          ?.statusCode,
      ).toBe(403);
    });
  });
});
