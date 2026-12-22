/**
 * Teams as a second source of access (ADR-013, stage 1). Nothing creates a team
 * yet, so the rows come from the factories.
 */
import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  mcpApiKeys,
  mcpOauthConsents,
  mcpOauthRefreshTokens,
  projectGscProperties,
  projectMembers,
  projects,
  teamMembers,
  teams,
} from "#server/db/schema.postgres";
import * as removalRepo from "#server/repositories/project-member-removal.repo";
import * as projectRepo from "#server/repositories/project.repo";
import { deleteUser } from "#server/services/admin/users";
import { requireProjectAccess } from "#server/services/projects/access";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import {
  leaveProject,
  listMembers,
  removeMember,
  transferProject,
} from "#server/services/teams/members";
import {
  makeGscProperty,
  makeProject,
  makeProjectMember,
  makeTeam,
  makeTeamMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import type { ServiceError } from "#server/services/errors";

const rejection = async (promise: Promise<unknown>) =>
  (await promise.then(
    () => null,
    (error: unknown) => error,
  )) as ServiceError | null;

/** An owner with a team and two projects, only the first one in the team. */
async function world() {
  const owner = (await makeUser({ id: "ta-owner" })).id;
  const project = await makeProject({ userId: owner, cuid: "ta-project" });
  const other = await makeProject({ userId: owner, cuid: "ta-other" });
  const team = await makeTeam({ userId: owner, projectIds: [project.id] });
  await updateInstanceSettings(owner, { "teams.enabled": true });

  const person = async (
    id: string,
    roles: { direct?: "editor" | "viewer"; team?: "editor" | "viewer" },
  ) => {
    await makeUser({ id });
    const row = roles.direct
      ? await makeProjectMember({
          projectId: project.id,
          userId: id,
          role: roles.direct,
        })
      : null;
    if (roles.team) {
      await makeTeamMember({ teamId: team.id, userId: id, role: roles.team });
    }
    return { id, memberCuid: row?.cuid ?? "" };
  };

  return { owner, project, other, team, person };
}

const leaveTeam = (userId: string) =>
  db.delete(teamMembers).where(eq(teamMembers.userId, userId));

const roleIn = async (userId: string, cuid = "ta-project") =>
  (await projectRepo.findAccessByCuid(cuid, userId))?.role ?? null;

async function giveGrants(userId: string, projectIds: number[] | null) {
  await db.insert(mcpApiKeys).values({
    userId,
    name: "key",
    keyHash: `hash-${userId}`,
    keyHint: "abcd",
    scopes: ["rankheld:project:read"],
    projectIds,
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  await db.insert(mcpOauthConsents).values({
    clientId: "client",
    userId,
    resource: "https://example.com/mcp",
    scope: "rankheld:project:read",
  });
  await db.insert(mcpOauthRefreshTokens).values({
    tokenHash: `rt-${userId}`,
    familyId: `fam-${userId}`,
    clientId: "client",
    userId,
    resource: "https://example.com/mcp",
    scope: "rankheld:project:read",
    expiresAt: new Date(Date.now() + 86_400_000),
  });
}

async function openGrants(userId: string) {
  const consents = await db
    .select()
    .from(mcpOauthConsents)
    .where(
      and(
        eq(mcpOauthConsents.userId, userId),
        isNull(mcpOauthConsents.revokedAt),
      ),
    );
  const tokens = await db
    .select()
    .from(mcpOauthRefreshTokens)
    .where(
      and(
        eq(mcpOauthRefreshTokens.userId, userId),
        isNull(mcpOauthRefreshTokens.revokedAt),
      ),
    );
  return consents.length + tokens.length;
}

const keyProjects = async (userId: string) =>
  (await db.select().from(mcpApiKeys).where(eq(mcpApiKeys.userId, userId)))[0]!
    .projectIds;

describeIntegration("team access: the effective role", () => {
  it("takes the higher of the direct and the team role, and keeps the other when one goes", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const publishRevoked = vi.fn(async () => {});
      const up = await w.person("ta-up", { direct: "viewer", team: "editor" });
      const down = await w.person("ta-down", {
        direct: "editor",
        team: "viewer",
      });

      expect(await roleIn(up.id)).toBe("editor");
      expect(await roleIn(down.id)).toBe("editor");
      await requireProjectAccess(up.id, "ta-project", "project.write");
      expect((await listMembers(up.id, "ta-project")).role).toBe("editor");

      // The team goes, the direct role stays.
      await leaveTeam(up.id);
      expect(await roleIn(up.id)).toBe("viewer");

      // The direct role goes, the team role stays; nothing is shut out.
      await removeMember(w.owner, "ta-project", down.memberCuid, {
        publishRevoked,
      });
      expect(await roleIn(down.id)).toBe("viewer");
      expect((await listMembers(down.id, "ta-project")).role).toBe("viewer");
      expect(publishRevoked).not.toHaveBeenCalled();

      // Both gone: not found.
      await leaveTeam(down.id);
      expect(
        (
          await rejection(
            requireProjectAccess(down.id, "ta-project", "project.read"),
          )
        )?.statusCode,
      ).toBe(404);
    });
  });

  it("gives a team member the team's projects only", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const member = await w.person("ta-member", { team: "editor" });
      expect(await roleIn(member.id)).toBe("editor");
      expect(await roleIn(member.id, "ta-other")).toBeNull();
      expect((await listMembers(member.id, "ta-project")).role).toBe("editor");
      await db
        .update(projects)
        .set({ teamId: null })
        .where(eq(projects.id, w.project.id));
      expect(await roleIn(member.id)).toBeNull();
    });
  });

  it("lists exactly what the single lookup grants, each project once", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const outsider = (await makeUser({ id: "ta-outsider" })).id;
      const own = await makeProject({ userId: outsider, cuid: "ta-foreign" });
      await makeTeam({ userId: outsider, projectIds: [own.id] });
      const removed = await w.person("ta-removed", { team: "editor" });
      await leaveTeam(removed.id);
      const actors = [
        w.owner,
        outsider,
        removed.id,
        (await w.person("ta-d-e", { direct: "editor" })).id,
        (await w.person("ta-d-v", { direct: "viewer" })).id,
        (await w.person("ta-t-e", { team: "editor" })).id,
        (await w.person("ta-t-v", { team: "viewer" })).id,
        (await w.person("ta-both", { direct: "viewer", team: "viewer" })).id,
      ];
      const all = await db.select().from(projects).orderBy(projects.id);

      for (const userId of actors) {
        const single: [string, string][] = [];
        for (const { cuid } of all) {
          const access = await projectRepo.findAccessByCuid(cuid, userId);
          if (access) single.push([cuid, access.role]);
        }
        const listed = (await projectRepo.listForMember(userId))
          .sort((a, b) => a.id - b.id)
          .map((p) => [p.cuid, p.role]);
        expect(listed, userId).toEqual(single);

        const paged: [string, string][] = [];
        let after: number | null = null;
        for (;;) {
          const [row] = await projectRepo.listForMemberAfterId(
            userId,
            after,
            1,
          );
          if (!row) break;
          paged.push([row.cuid, row.role]);
          after = row.id;
        }
        expect(paged, userId).toEqual(single);
      }
    });
  });
});

describeIntegration("team access: what ends with it", () => {
  it("leaves a member's agent grants alone while a team still gives access", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const member = await w.person("ta-member", { team: "viewer" });
      const row = await makeProjectMember({
        projectId: w.other.id,
        userId: member.id,
        role: "editor",
      });
      await giveGrants(member.id, [w.project.id, w.other.id]);

      await removeMember(w.owner, "ta-other", row.cuid, {
        publishRevoked: async () => {},
      });

      expect(await openGrants(member.id)).toBe(2);
      expect(await keyProjects(member.id)).toEqual([w.project.id]);
    });
  });

  it("counts no access for a team without a project", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const member = await w.person("ta-member", { team: "viewer" });
      await db
        .update(projects)
        .set({ teamId: null })
        .where(eq(projects.id, w.project.id));
      const row = await makeProjectMember({
        projectId: w.other.id,
        userId: member.id,
        role: "editor",
      });
      await giveGrants(member.id, null);

      await leaveProject(member.id, "ta-other", {
        publishRevoked: async () => {},
      });

      expect(row.cuid).toBeDefined();
      expect(await openGrants(member.id)).toBe(0);
    });
  });

  it("keeps keys and connections of someone the team still gives the project", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const member = await w.person("ta-member", {
        direct: "editor",
        team: "viewer",
      });
      await giveGrants(member.id, [w.project.id]);
      const property = await makeGscProperty({
        projectId: w.project.id,
        userId: member.id,
      });

      await removeMember(w.owner, "ta-project", member.memberCuid, {
        publishRevoked: async () => {},
      });

      expect(await keyProjects(member.id)).toEqual([w.project.id]);
      expect(await openGrants(member.id)).toBe(2);
      const [row] = await db
        .select()
        .from(projectGscProperties)
        .where(eq(projectGscProperties.id, property.id));
      expect(row!.gscConnectionId).not.toBeNull();
    });
  });

  it("cleans up when both sources end at the same moment", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const member = await w.person("ta-member", {
        direct: "editor",
        team: "viewer",
      });
      await giveGrants(member.id, [w.project.id]);

      // The test pool holds one connection; two transactions need their own.
      const client = postgres(process.env.DATABASE_URL!, { max: 2 });
      const parallel = drizzle(client);
      const signal = () => {
        let fire!: () => void;
        const fired = new Promise<void>((resolve) => (fire = resolve));
        return { fire, fired };
      };
      const firstChecked = signal();
      const secondDeleted = signal();
      const pairs = [{ userId: member.id, projectId: w.project.id }];
      const cleanUp = (tx: unknown) =>
        removalRepo.cleanUpLostAccess(tx as never, pairs, new Date());
      try {
        await Promise.all([
          // Looks while the other delete is still uncommitted, then stays
          // open long enough for the other one to look too.
          parallel.transaction(async (tx) => {
            await tx
              .delete(projectMembers)
              .where(eq(projectMembers.userId, member.id));
            await secondDeleted.fired;
            await cleanUp(tx);
            firstChecked.fire();
            await new Promise((resolve) => setTimeout(resolve, 500));
          }),
          parallel.transaction(async (tx) => {
            await tx
              .delete(teamMembers)
              .where(eq(teamMembers.userId, member.id));
            secondDeleted.fire();
            await firstChecked.fired;
            await cleanUp(tx);
          }),
        ]);
      } finally {
        await client.end();
      }

      expect(await keyProjects(member.id)).toEqual([]);
      expect(await openGrants(member.id)).toBe(0);
    });
  });
});

describeIntegration("team access: ownership transfer", () => {
  it("takes the project out of the team and ends the access that came only from it", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const heir = await w.person("ta-heir", { direct: "editor" });
      const teamOnly = await w.person("ta-team-only", { team: "editor" });
      const elsewhere = await w.person("ta-elsewhere", { team: "viewer" });
      const both = await w.person("ta-both", {
        direct: "viewer",
        team: "editor",
      });
      await makeProjectMember({
        projectId: w.other.id,
        userId: elsewhere.id,
        role: "viewer",
      });
      for (const { id } of [teamOnly, elsewhere, both]) {
        await giveGrants(id, [w.project.id, w.other.id]);
      }
      const property = await makeGscProperty({
        projectId: w.project.id,
        userId: teamOnly.id,
      });
      const publishRevoked = vi.fn(async () => {});

      const result = await transferProject(
        w.owner,
        "ta-project",
        heir.memberCuid,
        { publishRevoked },
      );

      expect(result).toEqual({ transferred: true, connectionsReleased: 1 });
      const [moved] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, w.project.id));
      expect(moved!.teamId).toBeNull();
      expect(moved!.userId).toBe(heir.id);
      expect(await roleIn(w.owner)).toBe("editor");
      expect(await roleIn(both.id)).toBe("viewer");
      expect(await roleIn(teamOnly.id)).toBeNull();
      expect(await roleIn(elsewhere.id)).toBeNull();

      expect(publishRevoked.mock.calls.sort()).toEqual([
        [w.project.id, elsewhere.id],
        [w.project.id, teamOnly.id],
      ]);
      expect(await keyProjects(teamOnly.id)).toEqual([w.other.id]);
      expect(await openGrants(teamOnly.id)).toBe(0);
      expect(await keyProjects(elsewhere.id)).toEqual([w.other.id]);
      expect(await openGrants(elsewhere.id)).toBe(2);
      expect(await keyProjects(both.id)).toEqual([w.project.id, w.other.id]);
      expect(await openGrants(both.id)).toBe(2);
      const [row] = await db
        .select()
        .from(projectGscProperties)
        .where(eq(projectGscProperties.id, property.id));
      expect(row!.gscConnectionId).toBeNull();
    });
  });
});

describeIntegration("teams: rows that go with others", () => {
  it("keeps the project when its team or the team owner's account is deleted", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await db.delete(teams).where(eq(teams.id, w.team.id));
      expect(await roleIn(w.owner)).toBe("owner");

      const lead = (await makeUser({ id: "ta-lead" })).id;
      const team = await makeTeam({ userId: lead });
      const member = (await makeUser({ id: "ta-in-empty-team" })).id;
      await makeTeamMember({ teamId: team.id, userId: member, role: "viewer" });

      await deleteUser(lead, "ta-owner");

      expect(await db.select().from(teams)).toEqual([]);
      expect(await db.select().from(teamMembers)).toEqual([]);
    });
  });
});
