/**
 * RANKH-130: the sidebar draws AI visibility from `aiVisibility` of each
 * project in `GET /api/projects`. The service knew the answer, the route left
 * the field out, and every test read the service or a hand-made list. This one
 * reads the real route, so a field lost on the way fails here.
 */
import { beforeEach, expect, it, vi } from "vitest";

import * as userRepo from "#server/repositories/user.repo";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeProjectMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { AiVisibilityAccess } from "~~/shared/utils/ai-visibility";

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

installNitroGlobals();

type ListedProject = { id: string; aiVisibility?: unknown };

describeIntegration("GET /api/projects: aiVisibility", () => {
  let handler: Parameters<typeof callEndpoint>[0];
  let world: {
    admin: string;
    user: string;
    adminProject: string;
    userProject: string;
  };

  beforeEach(async () => {
    handler = (await import("../index.get")).default;
    world = await withCleanDb(async () => {
      const admin = (await makeUser()).id;
      const user = (await makeUser()).id;
      await userRepo.promoteToAdmin(admin);
      const adminProject = await makeProject({ userId: admin });
      const userProject = await makeProject({ userId: user });
      // The normal user also sees the admin's project, as a member.
      await makeProjectMember({
        projectId: adminProject.id,
        userId: user,
        role: "editor",
      });
      return {
        admin,
        user,
        adminProject: adminProject.cuid,
        userProject: userProject.cuid,
      };
    });
  });

  const setAccess = (access: AiVisibilityAccess) =>
    updateInstanceSettings(world.admin, { "aiVisibility.access": access });

  /** `aiVisibility` per project cuid, as the route answers `userId`. */
  async function listed(userId: string) {
    await mockSession(userId);
    const body = await callEndpoint<{ projects: ListedProject[] }>(handler);
    return Object.fromEntries(
      body.projects.map((project) => [project.id, project.aiVisibility]),
    );
  }

  it("off: nobody has it", async () => {
    await setAccess("off");

    expect(await listed(world.admin)).toEqual({ [world.adminProject]: false });
    expect(await listed(world.user)).toEqual({
      [world.adminProject]: false,
      [world.userProject]: false,
    });
  });

  it("admins: an admin in an admin's project", async () => {
    await setAccess("admins");

    expect(await listed(world.admin)).toEqual({ [world.adminProject]: true });
  });

  it("admins: not a normal user, not even in an admin's project", async () => {
    await setAccess("admins");

    expect(await listed(world.user)).toEqual({
      [world.adminProject]: false,
      [world.userProject]: false,
    });
  });

  it("everyone: every project of everyone", async () => {
    await setAccess("everyone");

    expect(await listed(world.admin)).toEqual({ [world.adminProject]: true });
    expect(await listed(world.user)).toEqual({
      [world.adminProject]: true,
      [world.userProject]: true,
    });
  });
});
