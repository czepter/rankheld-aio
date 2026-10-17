import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as repo from "#server/repositories/cwv-run.repo";
import {
  makeCwvRun,
  makePage,
  makeProject,
  makeUser,
  FIXED_NOW,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// Fixtures are stamped at FIXED_NOW, but the lookback windows read the wall
// clock — without a frozen Date this test rots once FIXED_NOW ages out.
beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * `listByProjectIdOrderedByCapturedAtDesc` used to read `cwv_runs` with no
 * date predicate at all -- an unbounded Append-scan across every chunk a
 * project ever had. It now carries a 90-day lower bound (the only caller,
 * getCwvReport, reduces to the latest run per page in JS). These tests
 * prove the bound lands exactly where intended.
 */

function daysAgo(days: number): Date {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date;
}

describeIntegration("cwv-run.repo", () => {
  it("listByProjectIdOrderedByCapturedAtDesc excludes a run just outside the 90-day window and includes one just inside, at both edges", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });

      await makeCwvRun({
        pageId: page.id,
        projectId: project.id,
        capturedAt: daysAgo(90), // just inside (>= is inclusive)
        lcp: 1.1,
      });
      await makeCwvRun({
        pageId: page.id,
        projectId: project.id,
        capturedAt: daysAgo(91), // just outside
        lcp: 9.9,
      });

      const rows = await repo.listByProjectIdOrderedByCapturedAtDesc(
        project.id,
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]!.lcp).toBe(1.1);
    });
  });

  it("listByProjectIdOrderedByCapturedAtDesc excludes another project's rows", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      const pageA = await makePage({
        projectId: projectA.id,
        url: "https://a.example.com/a",
      });
      const pageB = await makePage({
        projectId: projectB.id,
        url: "https://b.example.com/b",
      });

      await makeCwvRun({ pageId: pageA.id, projectId: projectA.id });
      await makeCwvRun({ pageId: pageB.id, projectId: projectB.id });

      const rows = await repo.listByProjectIdOrderedByCapturedAtDesc(
        projectA.id,
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]!.pageId).toBe(pageA.id);
    });
  });
});
