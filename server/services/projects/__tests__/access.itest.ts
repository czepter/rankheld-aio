import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { projectMembers } from "#server/db/schema.postgres";
import * as projectRepo from "#server/repositories/project.repo";
import { asSystem } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import {
  findProjectAccessOrNull,
  requireProjectAccess,
} from "#server/services/projects/access";
import {
  CAPABILITIES,
  roleHasCapability,
} from "~~/shared/utils/project-capabilities";
import {
  makeProject,
  makeProjectMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import type { Capability } from "~~/shared/utils/project-capabilities";

/** One project with an owner, an editor, a viewer, a stranger. */
async function world() {
  const owner = await makeUser();
  const editor = await makeUser();
  const viewer = await makeUser();
  const stranger = await makeUser();
  const project = await makeProject({ userId: owner.id });
  await makeProjectMember({
    projectId: project.id,
    userId: editor.id,
    role: "editor",
    invitedBy: owner.id,
  });
  await makeProjectMember({
    projectId: project.id,
    userId: viewer.id,
    role: "viewer",
    invitedBy: owner.id,
  });
  return { owner, editor, viewer, stranger, project };
}

describeIntegration("requireProjectAccess", () => {
  it("lets each role do exactly what the matrix says, 403 forbidden_role otherwise", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const actors = [
        ["owner", w.owner.id],
        ["editor", w.editor.id],
        ["viewer", w.viewer.id],
      ] as const;
      for (const [role, userId] of actors) {
        for (const capability of CAPABILITIES) {
          const attempt = requireProjectAccess(
            userId,
            w.project.cuid,
            capability,
          );
          if (roleHasCapability(role, capability)) {
            expect((await attempt).id, `${role} ${capability}`).toBe(
              w.project.id,
            );
          } else {
            await expect(
              attempt,
              `${role} ${capability}`,
            ).rejects.toMatchObject({
              statusCode: 403,
              data: { code: "forbidden_role" },
            });
          }
        }
      }
    });
  });

  it("answers 404 for a stranger, for an unknown cuid and for a removed member", async () => {
    await withCleanDb(async () => {
      const w = await world();
      for (const capability of CAPABILITIES) {
        await expect(
          requireProjectAccess(w.stranger.id, w.project.cuid, capability),
        ).rejects.toMatchObject({ statusCode: 404 });
        await expect(
          requireProjectAccess(w.owner.id, "no-such-project", capability),
        ).rejects.toMatchObject({ statusCode: 404 });
      }
      await db
        .delete(projectMembers)
        .where(eq(projectMembers.userId, w.editor.id));
      await expect(
        requireProjectAccess(w.editor.id, w.project.cuid, "project.read"),
      ).rejects.toBeInstanceOf(ServiceError);
      await expect(
        requireProjectAccess(w.editor.id, w.project.cuid, "project.read"),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("reads the membership on every call: it ends with the removal and starts with the invitation", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const read: Capability = "project.read";
      expect(
        (await requireProjectAccess(w.viewer.id, w.project.cuid, read)).id,
      ).toBe(w.project.id);
      await db
        .delete(projectMembers)
        .where(eq(projectMembers.userId, w.viewer.id));
      await expect(
        requireProjectAccess(w.viewer.id, w.project.cuid, read),
      ).rejects.toMatchObject({ statusCode: 404 });
      await makeProjectMember({
        projectId: w.project.id,
        userId: w.viewer.id,
        role: "viewer",
      });
      expect(
        (await requireProjectAccess(w.viewer.id, w.project.cuid, read)).id,
      ).toBe(w.project.id);
    });
  });

  it("keeps the owner an owner even when a member row exists for them", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await makeProjectMember({
        projectId: w.project.id,
        userId: w.owner.id,
        role: "viewer",
      });
      expect(
        (
          await requireProjectAccess(
            w.owner.id,
            w.project.cuid,
            "project.delete",
          )
        ).id,
      ).toBe(w.project.id);
    });
  });

  it("a system actor resolves the project with no capability check", async () => {
    await withCleanDb(async () => {
      const w = await world();
      for (const capability of CAPABILITIES) {
        const found = await requireProjectAccess(
          asSystem("test-system-actor"),
          w.project.cuid,
          capability,
        );
        expect(found.id).toBe(w.project.id);
      }
    });
  });

  it("a system actor still 404s when the project does not exist", async () => {
    await withCleanDb(async () => {
      await expect(
        requireProjectAccess(
          asSystem("test-system-actor"),
          "no-such-project",
          "project.read",
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});

describeIntegration("findProjectAccessOrNull", () => {
  it("returns null for a stranger and throws 403 for a member without the capability", async () => {
    await withCleanDb(async () => {
      const w = await world();
      expect(
        await findProjectAccessOrNull(
          w.stranger.id,
          w.project.cuid,
          "project.read",
        ),
      ).toBeNull();
      await expect(
        findProjectAccessOrNull(w.viewer.id, w.project.cuid, "project.write"),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(
        (
          await findProjectAccessOrNull(
            w.editor.id,
            w.project.cuid,
            "project.write",
          )
        )?.id,
      ).toBe(w.project.id);
    });
  });

  it("a system actor resolves another user's project", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const found = await findProjectAccessOrNull(
        asSystem("test-system-actor"),
        w.project.cuid,
        "project.read",
      );
      expect(found?.id).toBe(w.project.id);
    });
  });
});

describeIntegration("listForMember", () => {
  it("returns, for every user, exactly what the old owner-only query returned (no members yet)", async () => {
    await withCleanDb(async () => {
      const users = [await makeUser(), await makeUser(), await makeUser()];
      for (const [index, u] of users.entries()) {
        for (let n = 0; n <= index; n++) await makeProject({ userId: u.id });
      }
      await makeUser(); // a user without projects

      const everyone = await db.execute<{ id: string }>(
        // The old query, as it was before RANKH-81: projects of a user.
        (await import("drizzle-orm")).sql`select id from "user" order by id`,
      );
      for (const { id: userId } of everyone) {
        const snapshot = await db.execute(
          (await import("drizzle-orm")).sql`
            select * from projects where user_id = ${userId} order by id`,
        );
        const now = (await projectRepo.listForMember(userId))
          .map(({ role, ...project }) => {
            expect(role).toBe("owner");
            return project;
          })
          .sort((a, b) => a.id - b.id);
        expect(now.map((p) => p.id)).toEqual(
          [...snapshot].map((row) => Number(row.id)),
        );
        expect(now.map((p) => p.cuid)).toEqual(
          [...snapshot].map((row) => row.cuid),
        );
        expect(now.map((p) => p.name)).toEqual(
          [...snapshot].map((row) => row.name),
        );
        expect(now.map((p) => p.rootUrl)).toEqual(
          [...snapshot].map((row) => row.root_url),
        );
        expect(
          (await projectRepo.listOwnedByUser(userId)).map((p) => p.id).sort(),
        ).toEqual(now.map((p) => p.id).sort());
      }
    });
  });

  it("lists shared projects with the member's role, and owned-only stays owned-only", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const own = await makeProject({ userId: w.editor.id });

      const forEditor = await projectRepo.listForMember(w.editor.id);
      expect(
        forEditor
          .map((p) => [p.id, p.role] as const)
          .sort((a, b) => a[0] - b[0]),
      ).toEqual(
        [
          [w.project.id, "editor"],
          [own.id, "owner"],
        ].sort((a, b) => (a[0] as number) - (b[0] as number)),
      );
      expect(
        (await projectRepo.listOwnedByUser(w.editor.id)).map((p) => p.id),
      ).toEqual([own.id]);
      expect(await projectRepo.listForMember(w.stranger.id)).toEqual([]);

      const page = await projectRepo.listForMemberAfterId(
        w.viewer.id,
        null,
        10,
        [w.project.cuid],
      );
      expect(page.map((p) => [p.cuid, p.role])).toEqual([
        [w.project.cuid, "viewer"],
      ]);
      expect(
        await projectRepo.listForMemberAfterId(w.viewer.id, null, 10, []),
      ).toEqual([]);
    });
  });
});
