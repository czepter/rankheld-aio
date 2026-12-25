import { expect, it } from "vitest";

import { db } from "#server/db";
import { serpMeasurements } from "#server/db/schema.postgres";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import { loadRankStates } from "#server/services/recommendations/rank-states";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2026-12-10T12:00:00Z");

describeIntegration("loadRankStates and a short list", () => {
  it("hands the service what it needs to call a short list unknown", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      await quotaRepo.upsertSerpDepth(owner.id, 50, owner.id);
      const project = await makeProject({
        userId: owner.id,
        rootUrl: "https://a.de/",
      });
      const unit = await makeSerpKeyword({
        keyword: "hochzeit",
        normalizedKeyword: "hochzeit",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "hochzeit",
        normalizedKeyword: "hochzeit",
      });
      // One organic result of another domain, measured at 50.
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-12-09",
        items: [{ rank: 1, url: "https://b.de/", domain: "b.de", title: "B" }],
      });
      await db.insert(serpMeasurements).values({
        serpKeywordId: unit.id,
        date: "2026-12-09",
        status: "partial",
        depthRequested: 50,
        depthFetched: 10,
        pagesRequested: 5,
        pagesOk: 1,
        failedPages: [],
        provider: "dataforseo",
        startedAt: NOW,
        finishedAt: NOW,
      });

      const [state] = await loadRankStates(project.id, "a.de", NOW);

      expect(state).toMatchObject({
        rank: null,
        rankKnown: false,
        checkedDepth: 10,
      });
    });
  });
});
