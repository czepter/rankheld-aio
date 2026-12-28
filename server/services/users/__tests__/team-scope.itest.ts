/**
 * End-to-end team isolation for the user-level dashboard and bell queries
 * (activity, usage, inbox notifications). One user owns two teams (like
 * `czepter` and `50mm-freunde`); selecting one team must never surface
 * properties, counts, events, or alerts from the other team.
 */
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  gscConnections,
  projectGscProperties,
} from "#server/db/schema.postgres";
import * as projectRepo from "#server/repositories/project.repo";
import { getUserInbox } from "#server/services/notifications/inbox";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { getUserActivity } from "#server/services/users/activity";
import { getUserUsage } from "#server/services/users/usage";
import {
  FIXED_NOW,
  makeGscProperty,
  makePage,
  makeProject,
  makeSerpKeyword,
  makeSyncEvent,
  makeTeam,
  makeTeamMember,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

async function markReauthRequired(projectGscPropertyId: number, at: Date) {
  const [row] = await db
    .select({ connectionId: projectGscProperties.gscConnectionId })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.id, projectGscPropertyId))
    .limit(1);
  if (!row?.connectionId) {
    throw new Error(`Missing gscConnectionId for ${projectGscPropertyId}`);
  }
  await db
    .update(gscConnections)
    .set({ reauthRequiredAt: at })
    .where(eq(gscConnections.id, row.connectionId));
}

describeIntegration("team-scoped user activity, usage, and inbox", () => {
  it("isolates one user's two teams across activity, usage, and notifications", async () => {
    await withCleanDb(async () => {
      const owner = (await makeUser({ id: "ts-owner" })).id;
      const member = (await makeUser({ id: "ts-member" })).id;
      const stranger = (await makeUser({ id: "ts-stranger" })).id;

      await updateInstanceSettings(owner, { "teams.enabled": true });

      const czepterProj = await makeProject({
        userId: owner,
        cuid: "ts-czepter-proj",
        name: "rankheld.de",
      });
      const freundeProj = await makeProject({
        userId: owner,
        cuid: "ts-freunde-proj",
        name: "50mm freunde",
      });
      const unteamedProj = await makeProject({
        userId: owner,
        cuid: "ts-unteamed-proj",
        name: "solo.example",
      });

      const teamCzepter = await makeTeam({
        userId: owner,
        projectIds: [czepterProj.id],
      });
      const teamFreunde = await makeTeam({
        userId: owner,
        projectIds: [freundeProj.id],
      });
      await makeTeamMember({
        teamId: teamCzepter.id,
        userId: member,
        role: "viewer",
      });

      await makePage({
        projectId: czepterProj.id,
        url: "https://rankheld.de/",
      });
      await makePage({ projectId: freundeProj.id, url: "https://50mm.de/1" });
      await makePage({ projectId: freundeProj.id, url: "https://50mm.de/2" });
      await makePage({
        projectId: unteamedProj.id,
        url: "https://solo.example/",
      });

      const serpKw = await makeSerpKeyword({
        keyword: "50mm objektiv",
        normalizedKeyword: "50mm objektiv",
      });
      await makeTrackedKeyword({
        projectId: freundeProj.id,
        serpKeywordId: serpKw.id,
        keyword: "50mm objektiv",
        normalizedKeyword: "50mm objektiv",
      });

      await makeSyncEvent({
        projectId: czepterProj.id,
        type: "gsc-incremental-complete",
        createdAt: new Date("2026-07-15T10:00:00.000Z"),
      });
      await makeSyncEvent({
        projectId: freundeProj.id,
        type: "serp-measurement-complete",
        createdAt: new Date("2026-07-15T11:00:00.000Z"),
      });
      await makeSyncEvent({
        projectId: freundeProj.id,
        type: "serp-measurement-failed",
        createdAt: new Date("2026-07-15T11:30:00.000Z"),
      });

      const czepterGsc = await makeGscProperty({
        projectId: czepterProj.id,
        userId: owner,
        propertyUrl: "sc-domain:rankheld.de",
      });
      const freundeGsc = await makeGscProperty({
        projectId: freundeProj.id,
        userId: owner,
        propertyUrl: "sc-domain:50mm.de",
      });
      await markReauthRequired(
        czepterGsc.id,
        new Date("2026-07-14T12:00:00.000Z"),
      );
      await markReauthRequired(
        freundeGsc.id,
        new Date("2026-07-15T09:00:00.000Z"),
      );

      // Repository filter
      expect(
        (await projectRepo.listForMember(owner, teamCzepter.id)).map(
          (p) => p.cuid,
        ),
      ).toEqual(["ts-czepter-proj"]);

      // Owner scoped to team czepter: zero leaks from 50mm-freunde or unteamed
      const czepterActivity = await getUserActivity(owner, teamCzepter.cuid);
      expect(czepterActivity.items.map((i) => i.project.id)).toEqual([
        "ts-czepter-proj",
      ]);

      const czepterUsage = await getUserUsage(owner, teamCzepter.cuid);
      expect(czepterUsage).toEqual({ trackedKeywords: 0, pages: 1 });

      const czepterInbox = await getUserInbox(
        owner,
        FIXED_NOW,
        teamCzepter.cuid,
      );
      expect(czepterInbox.items.map((i) => i.project.id)).toEqual([
        "ts-czepter-proj",
      ]);

      // Owner scoped to team 50mm-freunde
      const freundeUsage = await getUserUsage(owner, teamFreunde.cuid);
      expect(freundeUsage).toEqual({ trackedKeywords: 1, pages: 2 });

      // Unscoped ("Alle Properties") still aggregates across all owned/accessible properties
      const allUsage = await getUserUsage(owner);
      expect(allUsage).toEqual({ trackedKeywords: 1, pages: 4 });
      const allActivity = await getUserActivity(owner);
      expect(allActivity.items.map((i) => i.project.id)).toContain(
        "ts-freunde-proj",
      );
      expect(allActivity.items.map((i) => i.project.id)).toContain(
        "ts-czepter-proj",
      );

      // Team viewer sees the team's usage & activity, but gets 404 on the other team
      expect(await getUserUsage(member, teamCzepter.cuid)).toEqual({
        trackedKeywords: 0,
        pages: 1,
      });
      await expect(
        getUserActivity(member, teamFreunde.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        getUserUsage(stranger, teamCzepter.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
