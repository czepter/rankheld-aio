/*
 * Team changes that meet in the middle (ADR-013, stage 2). A second client
 * holds a row lock to stop one operation at a chosen point, so the order is not
 * left to chance.
 */
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  projectMembers,
  projects,
  teamMembers,
  teams,
} from "#server/db/schema.postgres";
import * as projectRepo from "#server/repositories/project.repo";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { acceptInvitation } from "#server/services/teams/invitations";
import { transferProject } from "#server/services/teams/members";
import { createTeamInvitation } from "#server/services/teams/team-invitations";
import { removeTeamMember } from "#server/services/teams/team-members";
import {
  addTeamProperties,
  createTeam,
  deleteTeam,
  TEAMS_PER_OWNER,
} from "#server/services/teams/teams";
import {
  makeProject,
  makeProjectMember,
  makeTeamMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// The services need connections of their own here; the suite pins the pool to 1.
vi.hoisted(() => {
  process.env.DB_POOL_MAX = "5";
});

const noStreams = { publishRevoked: async () => {} };

const signal = () => {
  let fire!: () => void;
  const fired = new Promise<void>((resolve) => (fire = resolve));
  return { fire, fired };
};

/**
 * Holds the locks `take` asks for in a second client while `run` starts its
 * operations; `waiting` resolves once that many backends queue behind a lock.
 */
async function withBlocker<T>(
  take: (tx: ReturnType<typeof drizzle>) => Promise<unknown>,
  run: (waiting: (count: number) => Promise<void>) => Promise<T>[],
) {
  const client = postgres(process.env.DATABASE_URL!, { max: 2 });
  const blocker = drizzle(client);
  const taken = signal();
  const release = signal();
  const held = blocker.transaction(async (tx) => {
    await take(tx as never);
    taken.fire();
    await release.fired;
  });
  try {
    await taken.fired;
    const waiting = async (count: number) => {
      for (let i = 0; i < 200; i += 1) {
        const [row] = await client`
          select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`;
        if (row!.n >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`never saw ${count} backends waiting`);
    };
    const results = run(waiting);
    const settled = Promise.allSettled(results);
    await new Promise((resolve) => setTimeout(resolve, 400));
    release.fire();
    await held;
    return await settled;
  } finally {
    release.fire();
    await held.catch(() => {});
    await client.end();
  }
}

async function world() {
  const owner = (await makeUser({ id: "tc-owner", email: "owner@example.com" }))
    .id;
  await updateInstanceSettings(owner, { "teams.enabled": true });
  const project = await makeProject({ userId: owner, cuid: "tc-project" });
  const cuid = (await createTeam(owner, "Studio")).team.cuid;
  await addTeamProperties(owner, cuid, ["tc-project"], noStreams);
  const [team] = await db.select().from(teams).where(eq(teams.cuid, cuid));
  const guest = (await makeUser({ id: "tc-guest", email: "g@example.com" })).id;
  const invite = async () =>
    (
      await createTeamInvitation(
        owner,
        cuid,
        { email: "g@example.com", role: "editor" },
        { sendEmail: async () => {} },
      )
    ).link.split("/invite/")[1]!;
  return { owner, project, cuid, teamId: team!.id, guest, invite };
}

const access = (userId: string) =>
  projectRepo.findAccessByCuid("tc-project", userId);

const after = async (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

describeIntegration("teams: at the same moment", () => {
  it("makes one member of two accepts", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const token = await w.invite();
      const results = await withBlocker(
        (tx) => tx.execute(sql`select id from team_invitations for update`),
        () => [
          acceptInvitation(w.guest, token),
          acceptInvitation(w.guest, token),
        ],
      );
      expect(results.map((r) => r.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      const lost = results.find((r) => r.status === "rejected");
      expect((lost as PromiseRejectedResult).reason.data.code).toBe(
        "invitation_used",
      );
      expect(await db.select().from(teamMembers)).toHaveLength(1);
    });
  });

  it("leaves no access when the team is deleted while an invitation is accepted", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const token = await w.invite();
      // The accept stops at its invitation row; the delete starts behind it.
      const results = await withBlocker(
        (tx) => tx.execute(sql`select id from team_invitations for update`),
        (waiting) => [
          acceptInvitation(w.guest, token),
          waiting(1).then(() => deleteTeam(w.owner, w.cuid, noStreams)),
        ],
      );
      expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(await access(w.guest)).toBeNull();
      expect(await db.select().from(teamMembers)).toEqual([]);
    });
  });

  it("refuses an accept that waits behind the delete of the team", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const token = await w.invite();
      // The delete stops at the property row, holding the team row.
      const results = await withBlocker(
        (tx) => tx.execute(sql`select id from projects for update`),
        (waiting) => [
          deleteTeam(w.owner, w.cuid, noStreams),
          waiting(1).then(() => acceptInvitation(w.guest, token)),
        ],
      );
      expect(results[0]!.status).toBe("fulfilled");
      expect((results[1] as PromiseRejectedResult).reason.data.code).toBe(
        "invitation_not_found",
      );
      expect(await access(w.guest)).toBeNull();
    });
  });

  it("does not let an open invitation undo a removal", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const token = await w.invite();
      // A member already (added while the invitation was still open).
      const member = await makeTeamMember({
        teamId: w.teamId,
        userId: w.guest,
        role: "viewer",
      });
      // The removal stops at the member row, holding the team row.
      const results = await withBlocker(
        (tx) => tx.execute(sql`select id from team_members for update`),
        (waiting) => [
          removeTeamMember(w.owner, w.cuid, member.cuid, noStreams),
          waiting(1).then(() => acceptInvitation(w.guest, token)),
        ],
      );
      expect(results[0]!.status).toBe("fulfilled");
      expect((results[1] as PromiseRejectedResult).reason.data.code).toBe(
        "invitation_revoked",
      );
      expect(await access(w.guest)).toBeNull();
    });
  });

  it("does not take a property that changes owner while it is being assigned", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await makeProject({ userId: w.owner, cuid: "tc-second" });
      // What a hand-over does: lock the row, then change the owner.
      const results = await withBlocker(
        async (tx) => {
          await tx.execute(
            sql`select id from projects where cuid = 'tc-second' for update`,
          );
          await tx.execute(
            sql`update projects set user_id = ${w.guest} where cuid = 'tc-second'`,
          );
        },
        () => [addTeamProperties(w.owner, w.cuid, ["tc-second"], noStreams)],
      );
      expect((results[0] as PromiseRejectedResult).reason.data.code).toBe(
        "property_not_found",
      );
      const [row] = await db
        .select()
        .from(projects)
        .where(eq(projects.cuid, "tc-second"));
      expect(row!.teamId).toBeNull();
    });
  });

  it("never leaves a handed-over property in the old owner's team", async () => {
    for (const assignFirst of [true, false]) {
      await withCleanDb(async () => {
        const w = await world();
        const second = await makeProject({
          userId: w.owner,
          cuid: "tc-second",
        });
        const heir = await makeProjectMember({
          projectId: second.id,
          userId: w.guest,
          role: "editor",
        });
        const assign = () =>
          addTeamProperties(w.owner, w.cuid, ["tc-second"], noStreams);
        const transfer = () =>
          transferProject(w.owner, "tc-second", heir.cuid, noStreams);
        const results = await withBlocker(
          (tx) =>
            tx.execute(
              sql`select id from projects where cuid = 'tc-second' for update`,
            ),
          (waiting) => {
            const [first, then] = assignFirst
              ? [assign, transfer]
              : [transfer, assign];
            return [
              first(),
              waiting(1)
                .then(() => after(50))
                .then(then),
            ];
          },
        );
        expect(results[assignFirst ? 1 : 0]!.status).toBe("fulfilled");
        const [row] = await db
          .select()
          .from(projects)
          .where(eq(projects.id, second.id));
        expect(row).toMatchObject({ userId: w.guest, teamId: null });
        expect(
          (await db.select().from(projectMembers)).map((m) => m.userId),
        ).toEqual([w.owner]);
      });
    }
  });

  it("does not pass the team limit with creations at once", async () => {
    await withCleanDb(async () => {
      const w = await world();
      for (let i = 1; i < TEAMS_PER_OWNER - 1; i += 1) {
        await createTeam(w.owner, `Team ${i}`);
      }
      const results = await Promise.allSettled(
        Array.from({ length: 5 }, (_, i) => createTeam(w.owner, `Race ${i}`)),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await db.select().from(teams)).toHaveLength(TEAMS_PER_OWNER);
    });
  });
});
