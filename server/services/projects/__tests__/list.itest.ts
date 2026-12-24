import { expect, it } from "vitest";

import { listProjectsForUser } from "#server/services/projects/list";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import {
  makePage,
  makeTrackedCompetitor,
  makeDaily,
  makeGscProperty,
  makeOnpageDaily,
  makeProject,
  makeProjectMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2026-07-15T12:00:00.000Z");

describeIntegration("listProjectsForUser", () => {
  it("honors the injected `now` for the 30-day metrics window, not the wall clock", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        propertyUrl: "sc-domain:example.com",
        lastSyncStatus: "completed",
      });

      // 2026-06-20 is deliberately chosen to disagree between the injected
      // window and the real wall-clock window: with NOW = 2026-07-15, the
      // injected 30-day cutoff is 2026-06-15, so this row is INSIDE it. But
      // relative to the real "today" (well past 2026-07-20 by the time this
      // suite runs), the real 30-day cutoff is already past 2026-06-20, so
      // this row would be OUTSIDE a window computed from `new Date()`. If the
      // service ever stops honoring its `now` parameter, this row silently
      // drops out and the assertion below sees zeroed totals. Do not
      // "simplify" this back to a date far in the past — that would no
      // longer discriminate.
      await makeDaily({
        propertyId: property.id,
        date: "2026-06-20",
        clicks: 42,
        impressions: 1000,
        ctr: 0.042,
        position: 5,
        fetchedAt: new Date("2026-06-21T09:00:00.000Z"),
      });

      const list = await listProjectsForUser(user.id, NOW);

      expect(list).toHaveLength(1);
      expect(Number(list[0]!.clicks)).toBe(42);
      expect(Number(list[0]!.impressions)).toBe(1000);
    });
  });

  it("reports the newest OnPage rollup as the property's signals", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      // An older day with different numbers: if the query stops taking the
      // newest row per project, these leak through instead.
      await makeOnpageDaily({
        projectId: project.id,
        validForDate: "2026-07-01",
        http4xx: 99,
        http5xx: 99,
        cwvGood: 0,
        cwvTotal: 99,
        sitemapMissing: 99,
      });
      await makeOnpageDaily({
        projectId: project.id,
        validForDate: "2026-07-14",
        http4xx: 7,
        http5xx: 2,
        cwvGood: 40,
        cwvTotal: 52,
        sitemapMissing: 3,
      });

      const [listed] = await listProjectsForUser(user.id, NOW);

      expect(listed?.signals).toEqual({
        httpErrors: 9,
        cwvPoor: 12,
        sitemapMissing: 3,
        asOf: "2026-07-14",
      });
    });
  });

  it("has no signals when the newest rollup predates the window", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      // 2026-06-01 is more than 30 days before NOW: a count this old presented
      // as current would be worse than none.
      await makeOnpageDaily({
        projectId: project.id,
        validForDate: "2026-06-01",
        http4xx: 5,
      });

      const [listed] = await listProjectsForUser(user.id, NOW);

      expect(listed?.signals).toBeNull();
    });
  });

  it("adds the card numbers: 28-day clicks, trend, daily series and counts", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const other = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        propertyUrl: "sc-domain:card.example",
        lastSyncStatus: "completed",
      });
      const day = (date: string, clicks: number) =>
        makeDaily({
          propertyId: property.id,
          date,
          clicks,
          impressions: 100,
          ctr: 0.1,
          position: 5,
          fetchedAt: new Date("2026-07-15T03:00:00.000Z"),
        });
      await day("2026-07-15", 30); // today: inside
      await day("2026-06-18", 20); // 27 days back: inside
      await day("2026-06-17", 10); // 28 days back: previous window
      await day("2026-05-21", 10); // 55 days back: previous window
      await day("2026-05-20", 999); // outside both
      await makePage({ projectId: project.id, url: "https://card.example/a" });
      await makePage({ projectId: project.id, url: "https://card.example/b" });
      await makeTrackedCompetitor({
        projectId: project.id,
        domain: "rival.example",
      });

      const list = await listProjectsForUser(user.id, NOW);
      const card = list.find((item) => item.cuid === project.cuid)!.card;

      expect(card.clicks28).toBe(50);
      expect(card.clicksPrevious28).toBe(20);
      expect(card.dailyClicks).toHaveLength(28);
      expect(card.dailyClicks[0]).toBe(20);
      expect(card.dailyClicks[27]).toBe(30);
      expect(card).toMatchObject({ pages: 2, competitors: 1, keywords: 0 });

      const bare = list.find((item) => item.cuid === other.cuid)!.card;
      expect(bare.clicksPrevious28).toBeNull();
      expect(bare.clicks28).toBe(0);
      expect(bare).toMatchObject({ pages: 0, competitors: 0, keywords: 0 });
    });
  });

  it("says nothing about roles while teams are off", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const viewer = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await makeProjectMember({
        projectId: project.id,
        userId: viewer.id,
        role: "viewer",
      });

      const [own] = await listProjectsForUser(owner.id, NOW);
      const [shared] = await listProjectsForUser(viewer.id, NOW);

      expect(own!.team).toBeNull();
      expect(shared!.team).toBeNull();
    });
  });

  it("says whether the AI visibility area exists", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      await makeProject({ userId: owner.id });

      const [off] = await listProjectsForUser(owner.id, NOW);
      expect(off!.aiVisibility).toBe(false);

      await updateInstanceSettings(owner.id, {
        "aiVisibility.access": "everyone",
      });
      const [on] = await listProjectsForUser(owner.id, NOW);
      expect(on!.aiVisibility).toBe(true);
    });
  });

  it("names the caller's role and the owner while teams are on", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ name: "Olivia Owner" });
      const editor = await makeUser();
      const viewer = await makeUser();
      const project = await makeProject({ userId: owner.id });
      for (const [user, role] of [
        [editor, "editor"],
        [viewer, "viewer"],
      ] as const) {
        await makeProjectMember({
          projectId: project.id,
          userId: user.id,
          role,
        });
      }
      await updateInstanceSettings(owner.id, { "teams.enabled": true });

      for (const [user, role] of [
        [owner, "owner"],
        [editor, "editor"],
        [viewer, "viewer"],
      ] as const) {
        const [listed] = await listProjectsForUser(user.id, NOW);
        expect(listed!.team).toEqual({
          role,
          ownerName: "Olivia Owner",
          ownerKey: "owner-1",
          team: null,
        });
      }
    });
  });

  it("tells two owners of the same name apart", async () => {
    await withCleanDb(async () => {
      const first = await makeUser({ name: "Alex" });
      const second = await makeUser({ name: "Alex" });
      const viewer = await makeUser();
      for (const owner of [first, first, second]) {
        const project = await makeProject({ userId: owner.id });
        await makeProjectMember({
          projectId: project.id,
          userId: viewer.id,
          role: "viewer",
        });
      }
      await updateInstanceSettings(first.id, { "teams.enabled": true });

      const list = await listProjectsForUser(viewer.id, NOW);

      const keys = list.map((item) => item.team!.ownerKey);
      expect(keys).toHaveLength(3);
      expect(new Set(keys).size).toBe(2);
    });
  });
});
