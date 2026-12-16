import { expect, it } from "vitest";

import {
  makePageComparison,
  makeSerpRanking,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import { getComparisonPositionHistory } from "../positions";
import { seedKeyword, serpItem } from "#server/test/page-comparison-seed";

describeIntegration("getComparisonPositionHistory", () => {
  async function seed() {
    const seeded = await seedKeyword({
      date: "2026-06-30",
      items: [
        serpItem(4, "meine-seite.example", "/hochzeit/"),
        serpItem(2, "rivale-beispiel.de", "/a/"),
      ],
    });
    await makeSerpRanking({
      serpKeywordId: seeded.unit.id,
      date: "2026-07-01",
      items: [
        serpItem(3, "meine-seite.example", "/hochzeit/"),
        serpItem(7, "rivale-beispiel.de", "/andere-seite/"),
        serpItem(9, "rivale-beispiel.de", "/noch-eine/"),
      ],
    });
    await makeSerpRanking({
      serpKeywordId: seeded.unit.id,
      date: "2026-07-08",
      items: [serpItem(5, "meine-seite.example", "/hochzeit/")],
    });
    const comparison = await makePageComparison({
      projectId: seeded.project.id,
      trackedKeywordId: seeded.tracked.id,
      createdAt: new Date("2026-07-15T12:00:00.000Z"),
      pages: [
        {
          slot: 0,
          url: "https://meine-seite.example/hochzeit/",
          domain: "meine-seite.example",
        },
        {
          slot: 1,
          url: "https://rivale-beispiel.de/a/",
          domain: "rivale-beispiel.de",
        },
      ],
    });
    return { ...seeded, comparison };
  }

  it("gives one point per ISO week, the last stored day of the week winning", () =>
    withCleanDb(async () => {
      const { user, project, comparison } = await seed();

      const history = await getComparisonPositionHistory(
        user.id,
        project.cuid,
        comparison.cuid,
      );

      const week = (monday: string) => history.weeks.indexOf(monday);
      expect(history.weeks[0]).toBe("2026-04-13");
      expect(history.weeks.at(-1)).toBe("2026-07-13");
      const own = history.series.find((s) => s.slot === 0)!;
      expect(own.ranks[week("2026-06-29")]).toBe(3);
      expect(own.ranks[week("2026-07-06")]).toBe(5);
    }));

  it("matches the url first, then the best result of the domain, and leaves empty weeks null", () =>
    withCleanDb(async () => {
      const { user, project, comparison } = await seed();

      const history = await getComparisonPositionHistory(
        user.id,
        project.cuid,
        comparison.cuid,
      );

      const week = (monday: string) => history.weeks.indexOf(monday);
      const rival = history.series.find((s) => s.slot === 1)!;
      expect(rival.ranks[week("2026-06-29")]).toBe(7);
      expect(rival.ranks[week("2026-07-06")]).toBeNull();
      expect(rival.ranks[week("2026-07-13")]).toBeNull();
      expect(history.series).toHaveLength(2);
    }));

  it("answers 404 for a foreign comparison", () =>
    withCleanDb(async () => {
      const { project, comparison } = await seed();
      const stranger = await makeUser();
      await expect(
        getComparisonPositionHistory(
          stranger.id,
          project.cuid,
          comparison.cuid,
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
    }));
});
