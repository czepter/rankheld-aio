import { expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import {
  FIXED_NOW,
  makeDaily,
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
});
