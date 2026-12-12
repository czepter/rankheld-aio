import { expect, it } from "vitest";

import { db } from "#server/db";
import { serpDayWithheld } from "#server/db/schema.postgres";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import { listRankStates } from "../tracked-keyword.repo";

const NOW = new Date("2026-12-10T12:00:00Z");

const items = (rank: number) => [
  { rank, url: "https://a.de/x", domain: "a.de", title: "A" },
];

describeIntegration("listRankStates and withheld days", () => {
  it("does not read a day the project was not charged for", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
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
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-12-08",
        items: items(3),
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-12-09",
        items: items(9),
      });
      await db.insert(serpDayWithheld).values({
        projectId: project.id,
        serpKeywordId: unit.id,
        date: "2026-12-09",
      });

      const [state] = await listRankStates(project.id, "a.de", NOW);

      // The 9th was paid for by someone else; the project sees the 8th.
      expect(state).toMatchObject({ measuredAt: "2026-12-08", rank: 3 });
    });
  });

  it("still reads the day for a project that was charged", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({
        userId: owner.id,
        rootUrl: "https://a.de/",
      });
      const other = await makeProject({
        userId: owner.id,
        rootUrl: "https://b.de/",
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
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-12-09",
        items: items(9),
      });
      await db.insert(serpDayWithheld).values({
        projectId: other.id,
        serpKeywordId: unit.id,
        date: "2026-12-09",
      });

      const [state] = await listRankStates(project.id, "a.de", NOW);

      expect(state).toMatchObject({ measuredAt: "2026-12-09", rank: 9 });
    });
  });
});
