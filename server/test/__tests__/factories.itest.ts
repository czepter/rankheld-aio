import { expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDailyPage,
  gscDailyQuery,
  projects,
} from "#server/db/schema.postgres";
import {
  FIXED_NOW,
  makeDaily,
  makeDailyPage,
  makeDailyQuery,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("factories", () => {
  it("creates a project owned by a user", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const [row] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, project.id));

      expect(row?.userId).toBe(user.id);
      expect(row?.rootUrl).toBe("https://example.com");
    });
  });

  it("creates a property with daily rows at a pinned clock", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({ projectId: project.id });

      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
      });

      expect(FIXED_NOW.toISOString()).toBe("2026-07-15T12:00:00.000Z");
    });
  });

  it("creates gsc_daily_query and gsc_daily_page rows, cleared by withCleanDb", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({ projectId: project.id });

      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-01",
        query: "test query",
        clicks: 5,
        impressions: 50,
        ctr: 0.1,
        position: 3,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-01",
        pageUrl: "https://example.com/page",
        clicks: 7,
        impressions: 70,
        ctr: 0.1,
        position: 2,
      });

      const [queryRow] = await db
        .select()
        .from(gscDailyQuery)
        .where(eq(gscDailyQuery.projectGscPropertyId, property.id));
      const [pageRow] = await db
        .select()
        .from(gscDailyPage)
        .where(eq(gscDailyPage.projectGscPropertyId, property.id));

      expect(queryRow?.query).toBe("test query");
      expect(queryRow?.clicks).toBe(5);
      expect(pageRow?.pageUrl).toBe("https://example.com/page");
      expect(pageRow?.clicks).toBe(7);
    });

    // withCleanDb truncates before each withCleanDb() call, but the property
    // above no longer exists after the truncation below — insert once more
    // outside a nested withCleanDb, then prove a top-level truncateAll clears
    // both tables to zero rows.
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({ projectId: project.id });

      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-02",
        query: "another query",
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-02",
        pageUrl: "https://example.com/another",
      });
    });

    await withCleanDb(async () => {
      const [queryCount] = await db.select().from(gscDailyQuery);
      const [pageCount] = await db.select().from(gscDailyPage);

      expect(queryCount).toBeUndefined();
      expect(pageCount).toBeUndefined();
    });
  });
});
