import { expect, it } from "vitest";

import { getTrackedKeywordDetail } from "#server/services/serp/detail";
import {
  makeDailyQuery,
  makeGscProperty,
  makeKeywordQuery,
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("getTrackedKeywordDetail clock injection", () => {
  it("uses the injected `now`, not the real wall clock, for its since28/since56 GSC windows", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "clock-owner" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "clock-project",
        rootUrl: "https://clock.example.com",
      });
      const unit = await makeSerpKeyword({
        keyword: "clock keyword",
        normalizedKeyword: "clock keyword",
      });
      const tracked = await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "clock keyword",
        normalizedKeyword: "clock keyword",
      });

      const keywordQuery = await makeKeywordQuery({
        projectId: project.id,
        query: "clock keyword",
        normalizedQuery: "clock keyword",
      });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: owner.id,
      });

      // Fixture is deliberately anchored around an INJECTED `now` far from the
      // real wall clock (today, ~2026-07-27) — inside the injected window,
      // outside the real one.
      const injectedNow = new Date("2020-06-15T12:00:00.000Z");
      await makeDailyQuery({
        propertyId: property.id,
        date: "2020-06-01", // inside since28(injectedNow) = 2020-05-18..
        query: keywordQuery.query,
        clicks: 42,
        impressions: 100,
        position: 5,
      });

      const detail = await getTrackedKeywordDetail(
        project.id,
        "clock.example.com",
        tracked.cuid,
        { startDate: "2020-05-01", endDate: "2020-06-15", compare: "previous" },
        injectedNow,
      );

      // Real wall-clock windows (since28/since56 around today) contain none of
      // this fixture data, so a correct clock-injected read must still see it.
      expect(detail?.gscClicks).toBe(42);
    });
  });
});
