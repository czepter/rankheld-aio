import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { pageInspectionEvents } from "#server/db/schema.postgres";
import { getPageGoogleIndex } from "#server/services/performance/google-index";
import {
  FIXED_NOW,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const daysAgo = (days: number) =>
  new Date(FIXED_NOW.getTime() - days * 86_400_000);

describeIntegration("getPageGoogleIndex", () => {
  it("is null before the first inspection", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      expect(await getPageGoogleIndex(page)).toBeNull();
    });
  });

  it("reads the newest successful inspection, skipping failed attempts", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      const row = (
        capturedAt: Date,
        extra: Partial<typeof pageInspectionEvents.$inferInsert>,
      ) =>
        db.insert(pageInspectionEvents).values({
          pageId: page.id,
          projectId: project.id,
          capturedAt,
          ...extra,
        });

      await row(daysAgo(9), { verdict: "PASS", coverageState: "Old" });
      await row(daysAgo(3), {
        verdict: "NEUTRAL",
        coverageState: "Crawled - currently not indexed",
        googleCanonical: "https://example.com/other",
        lastCrawlTime: daysAgo(4),
        richResultIssues: [
          { type: "Breadcrumbs", severity: "ERROR", message: "A" },
          { type: "Breadcrumbs", severity: "WARNING", message: "B" },
          { type: "FAQ", severity: "WARNING", message: "C" },
        ],
      });
      await row(daysAgo(1), { errorMessage: "Quota" });

      const index = await getPageGoogleIndex(page);
      expect(index).toMatchObject({
        checkedAt: daysAgo(3).toISOString(),
        inspectedAt: daysAgo(3).toISOString(),
        verdict: "NEUTRAL",
        indexed: false,
        coverageState: "Crawled - currently not indexed",
        lastCrawlTime: daysAgo(4).toISOString(),
        googleCanonical: "https://example.com/other",
        richResultIssues: [
          { type: "Breadcrumbs", errors: 1, warnings: 1 },
          { type: "FAQ", errors: 0, warnings: 1 },
        ],
      });
      // The full answer, and the one before it for "was X, is Y".
      expect(index?.latest).toMatchObject({
        pageId: page.cuid,
        url: "https://example.com/a",
        verdict: "NEUTRAL",
        richResults: {
          byType: [
            { type: "Breadcrumbs", errors: 1, warnings: 1 },
            { type: "FAQ", errors: 0, warnings: 1 },
          ],
        },
      });
      expect(index?.previous).toMatchObject({
        verdict: "PASS",
        coverageState: "Old",
        inspectedAt: daysAgo(9).toISOString(),
      });
    });
  });

  it("names the Google canonical only when it is not the page itself", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      await db.insert(pageInspectionEvents).values({
        pageId: page.id,
        projectId: project.id,
        capturedAt: daysAgo(1),
        verdict: "PASS",
        googleCanonical: "https://example.com/a/",
      });
      const index = await getPageGoogleIndex(page);
      expect(index).toMatchObject({ indexed: true, googleCanonical: null });
    });
  });
});
