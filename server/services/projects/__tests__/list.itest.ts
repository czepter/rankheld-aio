import { expect, it } from "vitest";

import { listProjectsForUser } from "#server/services/projects/list";
import {
  makeDaily,
  makeGscProperty,
  makeProject,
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
});
