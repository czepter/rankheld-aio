/** Teams as their owner and members use them (ADR-013, stage 2). */
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  mcpApiKeys,
  projectGscProperties,
  projects,
  teamInvitations,
  teamMembers,
  teams,
} from "#server/db/schema.postgres";
import { listProjectsForUser } from "#server/services/projects/list";
import { requireProjectAccess } from "#server/services/projects/access";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { listMembers, removeMember } from "#server/services/teams/members";
import {
  changeTeamMemberRole,
  leaveTeam,
  listTeamMembers,
  removeTeamMember,
} from "#server/services/teams/team-members";
import {
  addTeamProperties,
  createTeam,
  deleteTeam,
  getTeam,
  listTeams,
  removeTeamProperties,
  renameTeam,
  TEAMS_PER_OWNER,
} from "#server/services/teams/teams";
import {
  makeGscProperty,
  makeProject,
  makeProjectMember,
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

const noStreams = { publishRevoked: async () => {} };

/** An owner with two properties and a team, both properties still outside it. */
async function world() {
  const owner = (await makeUser({ id: "tt-owner", email: "owner@example.com" }))
    .id;
  await updateInstanceSettings(owner, { "teams.enabled": true });
  const one = await makeProject({ userId: owner, cuid: "tt-one" });
  const two = await makeProject({ userId: owner, cuid: "tt-two" });
  const { team } = await createTeam(owner, "Studio");
  const [row] = await db.select().from(teams).where(eq(teams.cuid, team.cuid));
  const teamId = row!.id;

  const member = async (id: string, role: "editor" | "viewer") => {
    await makeUser({ id, email: `${id}@example.com` });
    const added = await makeTeamMember({ teamId, userId: id, role });
    return { id, cuid: added.cuid };
  };

  return { owner, one, two, cuid: team.cuid, teamId, member };
}

/** The status the next request on this property gets. */
const statusFor = async (userId: string, cuid: string) =>
  (await rejection(requireProjectAccess(userId, cuid, "project.read")))
    ?.statusCode ?? 200;

const teamOf = async (cuid: string) =>
  (
    await db
      .select({ teamId: projects.teamId })
      .from(projects)
      .where(eq(projects.cuid, cuid))
  )[0]!.teamId;

const keyOf = async (userId: string) =>
  (await db.select().from(mcpApiKeys).where(eq(mcpApiKeys.userId, userId)))[0]!
    .projectIds;

const giveKey = (userId: string, projectIds: number[]) =>
  db.insert(mcpApiKeys).values({
    userId,
    name: "key",
    keyHash: `hash-${userId}`,
    keyHint: "abcd",
    scopes: ["rankheld:project:read"],
    projectIds,
    expiresAt: new Date(Date.now() + 86_400_000),
  });

describeIntegration("teams: create, list, rename", () => {
  it("trims the name, refuses an empty or a long one, and stops at the limit", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const { team } = await createTeam(w.owner, "  Agentur  ");
      expect(team).toMatchObject({
        name: "Agentur",
        role: "owner",
        memberCount: 1,
        propertyCount: 0,
      });
      for (const name of ["", "   ", "x".repeat(81)]) {
        expect(await rejection(createTeam(w.owner, name))).toMatchObject({
          statusCode: 400,
          data: { code: "invalid_team_name" },
        });
      }
      await createTeam(w.owner, "x".repeat(80));
      for (let i = 3; i < TEAMS_PER_OWNER; i += 1) {
        await createTeam(w.owner, `Team ${i}`);
      }
      expect(await rejection(createTeam(w.owner, "one more"))).toMatchObject({
        statusCode: 409,
        data: { code: "team_limit", limit: TEAMS_PER_OWNER },
      });
    });
  });

  it("lists own teams and memberships with role, owner name and sizes", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const viewer = await w.member("tt-viewer", "viewer");
      await w.member("tt-editor", "editor");
      await addTeamProperties(w.owner, w.cuid, ["tt-one", "tt-two"], noStreams);
      const own = (await createTeam(viewer.id, "Own")).team;

      const list = await listTeams(viewer.id);
      expect(list.teams).toEqual([
        expect.objectContaining({
          cuid: w.cuid,
          role: "viewer",
          memberCount: 3,
          propertyCount: 2,
        }),
        expect.objectContaining({ cuid: own.cuid, role: "owner" }),
      ]);
      expect(list.teams[0]!.ownerName).not.toBe("");
      const { team } = await getTeam(viewer.id, w.cuid);
      expect(team.properties.map((p) => p.cuid).sort()).toEqual([
        "tt-one",
        "tt-two",
      ]);
      const members = await listTeamMembers(viewer.id, w.cuid);
      expect(members.role).toBe("viewer");
      expect(members.members.map((m) => [m.role, m.cuid === null])).toEqual([
        ["owner", true],
        ["viewer", false],
        ["editor", false],
      ]);
      expect((await renameTeam(w.owner, w.cuid, " Neu ")).team.name).toBe(
        "Neu",
      );
    });
  });

  it("changes a role, which counts on the next request", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await addTeamProperties(w.owner, w.cuid, ["tt-one"], noStreams);
      const person = await w.member("tt-p", "viewer");
      const write = () =>
        rejection(requireProjectAccess(person.id, "tt-one", "project.write"));
      expect((await write())?.statusCode).toBe(403);
      await changeTeamMemberRole(w.owner, w.cuid, person.cuid, "editor");
      expect(await write()).toBeNull();
    });
  });

  it("does not reach into another team by cuid", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const person = await w.member("tt-p", "viewer");
      const stranger = (await makeUser({ id: "tt-stranger" })).id;
      const theirs = (await createTeam(stranger, "Theirs")).team.cuid;
      for (const action of [
        () => changeTeamMemberRole(stranger, theirs, person.cuid, "editor"),
        () => removeTeamMember(stranger, theirs, person.cuid),
      ]) {
        expect(await rejection(action())).toMatchObject({
          statusCode: 404,
          data: { code: "member_not_found" },
        });
      }
      expect((await db.select().from(teamMembers)).map((m) => m.role)).toEqual([
        "viewer",
      ]);
    });
  });
});

describeIntegration("teams: properties", () => {
  it("takes only own properties into own teams, all or none", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const stranger = (await makeUser({ id: "tt-stranger" })).id;
      await makeProject({ userId: stranger, cuid: "tt-foreign" });
      const shared = await makeProject({ userId: stranger, cuid: "tt-shared" });
      // Being an editor of a property does not make it one's own.
      await makeProjectMember({
        projectId: shared.id,
        userId: w.owner,
        role: "editor",
      });
      for (const cuid of ["tt-foreign", "tt-shared", "tt-unknown"]) {
        expect(
          await rejection(addTeamProperties(w.owner, w.cuid, ["tt-one", cuid])),
          cuid,
        ).toMatchObject({
          statusCode: 404,
          data: { code: "property_not_found" },
        });
      }
      expect(await teamOf("tt-one")).toBeNull();
      expect(await teamOf("tt-foreign")).toBeNull();

      // Nor does a foreign team take an own property.
      const theirs = (await createTeam(stranger, "Theirs")).team.cuid;
      expect(
        (await rejection(addTeamProperties(w.owner, theirs, ["tt-one"])))
          ?.statusCode,
      ).toBe(404);
      // A member of a team may not put their own property into it.
      await w.member("tt-editor", "editor");
      await makeProject({ userId: "tt-editor", cuid: "tt-editors" });
      expect(
        await rejection(addTeamProperties("tt-editor", w.cuid, ["tt-editors"])),
      ).toMatchObject({ statusCode: 403, data: { code: "forbidden_role" } });
      expect(await teamOf("tt-editors")).toBeNull();

      for (const cuids of [[], Array.from({ length: 51 }, (_, i) => `c${i}`)]) {
        expect(
          await rejection(addTeamProperties(w.owner, w.cuid, cuids)),
        ).toMatchObject({ statusCode: 400 });
      }
    });
  });

  it("counts each property once and changes nothing on a repeat", async () => {
    await withCleanDb(async () => {
      const w = await world();
      expect(
        await addTeamProperties(
          w.owner,
          w.cuid,
          ["tt-one", "tt-one", "tt-two"],
          noStreams,
        ),
      ).toEqual({ added: 2 });
      expect(
        await addTeamProperties(w.owner, w.cuid, ["tt-one"], noStreams),
      ).toEqual({ added: 0 });
      expect(
        await rejection(removeTeamProperties(w.owner, w.cuid, ["x", "tt-one"])),
      ).toMatchObject({ statusCode: 404 });
      expect(await teamOf("tt-one")).toBe(w.teamId);
    });
  });
});

/*
 * Every way access through a team ends. Each leaves a person with only the
 * team, and one who also has the first property directly.
 */
describeIntegration("teams: access ends", () => {
  async function filled() {
    const w = await world();
    await addTeamProperties(w.owner, w.cuid, ["tt-one", "tt-two"], noStreams);
    const only = await w.member("tt-only", "editor");
    const both = await w.member("tt-both", "editor");
    await makeProjectMember({
      projectId: w.one.id,
      userId: both.id,
      role: "viewer",
    });
    await giveKey(only.id, [w.one.id, w.two.id]);
    await giveKey(both.id, [w.one.id, w.two.id]);
    const publishRevoked = vi.fn(async () => {});
    return { ...w, only, both, deps: { publishRevoked } };
  }
  type Filled = Awaited<ReturnType<typeof filled>>;

  const closed = (w: Filled) =>
    (w.deps.publishRevoked.mock.calls as unknown as [number, string][])
      .map(([projectId, userId]) => `${userId}:${projectId}`)
      .sort();

  async function expectAccess(
    userId: string,
    one: number,
    two: number,
  ): Promise<void> {
    expect(await statusFor(userId, "tt-one"), `${userId} one`).toBe(one);
    expect(await statusFor(userId, "tt-two"), `${userId} two`).toBe(two);
  }

  const ways = {
    "removed from the team": async (w: Filled) => {
      await removeTeamMember(w.owner, w.cuid, w.only.cuid, w.deps);
      await removeTeamMember(w.owner, w.cuid, w.both.cuid, w.deps);
    },
    "leaving the team": async (w: Filled) => {
      await leaveTeam(w.only.id, w.cuid, w.deps);
      await leaveTeam(w.both.id, w.cuid, w.deps);
    },
    "taking the properties out": async (w: Filled) => {
      await removeTeamProperties(w.owner, w.cuid, ["tt-one", "tt-two"], w.deps);
    },
    "moving the properties to another team": async (w: Filled) => {
      const other = (await createTeam(w.owner, "Other")).team.cuid;
      await addTeamProperties(w.owner, other, ["tt-one", "tt-two"], w.deps);
    },
    "deleting the team": async (w: Filled) => {
      await deleteTeam(w.owner, w.cuid, w.deps);
    },
  };

  for (const [way, run] of Object.entries(ways)) {
    it(`${way}: 404 on the next request unless another access remains`, async () => {
      await withCleanDb(async () => {
        const w = await filled();
        await expectAccess(w.only.id, 200, 200);
        await run(w);
        await expectAccess(w.only.id, 404, 404);
        await expectAccess(w.both.id, 200, 404);
        await expectAccess(w.owner, 200, 200);
        // Streams of exactly the pairs that lost access.
        expect(closed(w)).toEqual(
          [
            `${w.both.id}:${w.two.id}`,
            `${w.only.id}:${w.one.id}`,
            `${w.only.id}:${w.two.id}`,
          ].sort(),
        );
        expect(await keyOf(w.only.id)).toEqual([]);
        expect(await keyOf(w.both.id)).toEqual([w.one.id]);
      });
    });
  }

  it("lets the owner remove and a member leave while teams are off, and nothing else", async () => {
    await withCleanDb(async () => {
      const w = await filled();
      await updateInstanceSettings(w.owner, { "teams.enabled": false });
      // Access granted while the switch was on still holds.
      await expectAccess(w.only.id, 200, 200);

      await removeTeamMember(w.owner, w.cuid, w.only.cuid, w.deps);
      await leaveTeam(w.both.id, w.cuid, w.deps);
      await expectAccess(w.only.id, 404, 404);
      await expectAccess(w.both.id, 200, 404);

      for (const call of [
        () => listTeams(w.owner),
        () => listTeamMembers(w.owner, w.cuid),
        () => renameTeam(w.owner, w.cuid, "New"),
        () => createTeam(w.owner, "Another"),
      ]) {
        expect((await rejection(call()))?.statusCode).toBe(404);
      }
    });
  });

  it("keeps access for a person who is in the team the property moves to", async () => {
    await withCleanDb(async () => {
      const w = await filled();
      const other = (await createTeam(w.owner, "Other")).team.cuid;
      const [row] = await db.select().from(teams).where(eq(teams.cuid, other));
      await makeTeamMember({
        teamId: row!.id,
        userId: w.only.id,
        role: "viewer",
      });
      await addTeamProperties(w.owner, other, ["tt-one"], w.deps);
      await expectAccess(w.only.id, 200, 200);
      expect(closed(w)).toEqual([]);
    });
  });

  it("releases the person's own provider links on a property they lose", async () => {
    await withCleanDb(async () => {
      const w = await filled();
      const link = await makeGscProperty({
        projectId: w.one.id,
        userId: w.only.id,
      });
      await deleteTeam(w.owner, w.cuid, w.deps);
      const [row] = await db
        .select()
        .from(projectGscProperties)
        .where(eq(projectGscProperties.id, link.id));
      expect(row!.gscConnectionId).toBeNull();
    });
  });

  it("deletes members and invitations with the team, not the properties", async () => {
    await withCleanDb(async () => {
      const w = await filled();
      await db.insert(teamInvitations).values({
        teamId: w.teamId,
        email: "x@example.com",
        role: "viewer",
        tokenSha256: "tt-hash",
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      await deleteTeam(w.owner, w.cuid, w.deps);
      expect(await db.select().from(teams)).toEqual([]);
      expect(await db.select().from(teamMembers)).toEqual([]);
      expect(await db.select().from(teamInvitations)).toEqual([]);
      expect(await db.select().from(projects)).toHaveLength(2);
    });
  });

  it("does not let the owner leave", async () => {
    await withCleanDb(async () => {
      const w = await world();
      expect(await rejection(leaveTeam(w.owner, w.cuid))).toMatchObject({
        statusCode: 409,
        data: { code: "owner_cannot_leave" },
      });
    });
  });
});

describeIntegration(
  "teams: what the property list and member list show",
  () => {
    it("names the team only to its owner and members", async () => {
      await withCleanDb(async () => {
        const w = await world();
        await addTeamProperties(w.owner, w.cuid, ["tt-one"], noStreams);
        const member = await w.member("tt-member", "viewer");
        const direct = (await makeUser({ id: "tt-direct" })).id;
        await makeProjectMember({
          projectId: w.one.id,
          userId: direct,
          role: "viewer",
        });
        const teamsOf = async (userId: string) =>
          Object.fromEntries(
            (await listProjectsForUser(userId)).map((p) => [
              p.cuid,
              p.team!.team,
            ]),
          );
        const studio = { cuid: w.cuid, name: "Studio" };
        expect(await teamsOf(w.owner)).toEqual({
          "tt-one": studio,
          "tt-two": null,
        });
        expect(await teamsOf(member.id)).toEqual({ "tt-one": studio });
        expect(await teamsOf(direct)).toEqual({ "tt-one": null });
        expect((await listMembers(member.id, "tt-one")).team).toEqual(studio);
        const seenByDirect = await listMembers(direct, "tt-one");
        expect(seenByDirect.team).toBeNull();
        expect(JSON.stringify(seenByDirect)).not.toContain("Studio");
        expect(JSON.stringify(seenByDirect)).not.toContain(w.cuid);

        await updateInstanceSettings(w.owner, { "teams.enabled": false });
        for (const project of await listProjectsForUser(w.owner)) {
          expect(project.team).toBeNull();
        }
      });
    });

    it("lists each person once, with the role that counts and where it comes from", async () => {
      await withCleanDb(async () => {
        const w = await world();
        await addTeamProperties(w.owner, w.cuid, ["tt-one"], noStreams);
        const teamOnly = await w.member("tt-team", "editor");
        await w.member("tt-both", "editor");
        const both = await makeProjectMember({
          projectId: w.one.id,
          userId: "tt-both",
          role: "viewer",
        });
        const direct = (
          await makeUser({ id: "tt-direct", email: "tt-direct@example.com" })
        ).id;
        const directRow = await makeProjectMember({
          projectId: w.one.id,
          userId: direct,
          role: "viewer",
        });

        const list = await listMembers(w.owner, "tt-one");
        const by = Object.fromEntries(list.members.map((m) => [m.email, m]));
        expect(list.members).toHaveLength(4);
        expect(by["tt-team@example.com"]).toMatchObject({
          cuid: null,
          role: "editor",
          directRole: null,
          viaTeam: true,
          joinedAt: null,
        });
        expect(by["tt-both@example.com"]).toMatchObject({
          cuid: both.cuid,
          role: "editor",
          directRole: "viewer",
          viaTeam: true,
        });
        expect(by["tt-direct@example.com"]).toMatchObject({
          cuid: directRow.cuid,
          role: "viewer",
          directRole: "viewer",
          viaTeam: false,
        });
        expect(by["owner@example.com"]).toMatchObject({ viaTeam: false });

        // A team member's row cuid is nothing the property routes accept.
        expect(
          await rejection(removeMember(w.owner, "tt-one", teamOnly.cuid)),
        ).toMatchObject({ statusCode: 404 });
        expect(await statusFor(teamOnly.id, "tt-one")).toBe(200);
      });
    });
  },
);
