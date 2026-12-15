import { expect, it } from "vitest";

import { db } from "#server/db";
import { serpDayWithheld } from "#server/db/schema.postgres";
import { listDirectoryDomains } from "#server/services/serp/competitors";
import { ServiceError } from "#server/services/errors";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedCompetitor,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import { getComparisonCandidates } from "../candidates";
import {
  OWN_ROOT,
  seedKeyword,
  serpItem,
} from "#server/test/page-comparison-seed";

const NOW = new Date("2026-07-15T12:00:00.000Z");

describeIntegration("getComparisonCandidates", () => {
  it("offers the ranking page as default and flags the target without dropping it", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seedKeyword({
        targetPageUrl: "https://meine-seite.example/preise/",
        items: [
          serpItem(1, "konkurrenz-beispiel.de"),
          serpItem(4, "meine-seite.example", "/hochzeit/"),
          serpItem(20, "meine-seite.example", "/preise/"),
        ],
      });

      const result = await getComparisonCandidates(
        user.id,
        project.cuid,
        tracked.cuid,
        NOW,
      );

      expect(result.keyword).toBe("hochzeitsfotograf jena");
      expect(result.serpDate).toBe("2026-07-14");
      expect(result.own.defaultUrl).toBe(
        "https://meine-seite.example/hochzeit/",
      );
      expect(
        result.own.options.map((o) => [o.source, o.rank, o.isTarget]),
      ).toEqual([
        ["ranking", 4, false],
        ["duplicate", 20, true],
      ]);
      expect(result.serp.find((s) => s.rank === 4)?.own).toBe(true);
      expect(result.serp.some((s) => s.directory)).toBe(false);
      expect(result.maxRivals).toBe(2);
    }));

  it("preselects the two best pages of tracked competitors, matched by domain equality", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seedKeyword({
        items: [
          serpItem(1, "zufall-beispiel.de"),
          serpItem(2, "www.rivale-eins.example"),
          serpItem(3, "sub.rivale-zwei.example"),
          serpItem(5, "rivale-zwei.example"),
          serpItem(6, "rivale-drei.example"),
        ],
      });
      await makeTrackedCompetitor({
        projectId: project.id,
        domain: "rivale-eins.example",
        label: "Rivale Eins",
      });
      await makeTrackedCompetitor({
        projectId: project.id,
        domain: "rivale-zwei.example",
      });
      await makeTrackedCompetitor({
        projectId: project.id,
        domain: "rivale-drei.example",
      });

      const result = await getComparisonCandidates(
        user.id,
        project.cuid,
        tracked.cuid,
        NOW,
      );

      const preselected = result.serp.filter((s) => s.preselected);
      expect(preselected.map((s) => s.rank)).toEqual([2, 5]);
      expect(result.serp.find((s) => s.rank === 2)?.tracked).toEqual({
        label: "Rivale Eins",
      });
      expect(result.serp.find((s) => s.rank === 3)?.tracked).toBeNull();
    }));

  it("fills up with eligible pages, skipping own, aggregators and the preselected", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seedKeyword({
        items: [
          serpItem(1, "meine-seite.example", "/x/"),
          serpItem(2, "wikipedia.org"),
          serpItem(3, "rivale-eins.example"),
          serpItem(4, "andere-beispiel.de"),
          serpItem(5, "weitere-beispiel.de"),
        ],
      });
      await makeTrackedCompetitor({
        projectId: project.id,
        domain: "rivale-eins.example",
      });

      const result = await getComparisonCandidates(
        user.id,
        project.cuid,
        tracked.cuid,
        NOW,
      );

      expect(
        result.serp.filter((s) => s.preselected).map((s) => s.rank),
      ).toEqual([3, 4]);
      expect(result.serp.find((s) => s.rank === 2)?.aggregator).toBe(true);
    }));

  it("answers without a SERP day", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seedKeyword({
        targetPageUrl: "https://meine-seite.example/ziel/",
      });

      const result = await getComparisonCandidates(
        user.id,
        project.cuid,
        tracked.cuid,
        NOW,
      );

      expect(result.serp).toEqual([]);
      expect(result.serpDate).toBeNull();
      expect(result.own.defaultUrl).toBe("https://meine-seite.example/ziel/");
      expect(result.running).toBeNull();
      expect(result.dailyCap).toEqual({ used: 0, max: 5 });
      expect(result.queueBusy).toBe(false);
    }));

  it("answers 404 for a stranger and for a foreign keyword", () =>
    withCleanDb(async () => {
      const { project, tracked } = await seedKeyword({ items: [] });
      const stranger = await makeUser();
      const otherProject = await makeProject({
        userId: stranger.id,
        rootUrl: OWN_ROOT,
      });

      await expect(
        getComparisonCandidates(stranger.id, project.cuid, tracked.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        getComparisonCandidates(stranger.id, otherProject.cuid, tracked.cuid),
      ).rejects.toBeInstanceOf(ServiceError);
    }));

  it("ignores a SERP day that is withheld from the project", () =>
    withCleanDb(async () => {
      const { user, project, unit, tracked } = await seedKeyword({
        items: [serpItem(1, "neu-beispiel.de")],
        date: "2026-07-14",
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-07-13",
        items: [serpItem(1, "alt-beispiel.de")],
      });
      await db.insert(serpDayWithheld).values({
        projectId: project.id,
        serpKeywordId: unit.id,
        date: "2026-07-14",
      });

      const result = await getComparisonCandidates(
        user.id,
        project.cuid,
        tracked.cuid,
        NOW,
      );

      expect(result.serpDate).toBe("2026-07-13");
      expect(result.serp.map((s) => s.domain)).toEqual(["alt-beispiel.de"]);
    }));
});

describeIntegration("listDirectoryDomains", () => {
  it("flags a domain that is in most keywords and ranks deep, and no other", () =>
    withCleanDb(async () => {
      // The suggestion logic reads the last 90 days from today's date.
      const yesterday = new Date(Date.now() - 86_400_000)
        .toISOString()
        .slice(0, 10);
      const user = await makeUser();
      const project = await makeProject({ userId: user.id, rootUrl: OWN_ROOT });
      for (const keyword of ["eins kw", "zwei kw", "drei kw"]) {
        const unit = await makeSerpKeyword({
          keyword,
          normalizedKeyword: keyword,
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword,
          normalizedKeyword: keyword,
        });
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: yesterday,
          items: [
            serpItem(2, "fachseite-beispiel.de"),
            serpItem(15, "verzeichnis-beispiel.de"),
          ],
        });
      }

      const directories = await listDirectoryDomains(project.id, OWN_ROOT);

      expect([...directories]).toEqual(["verzeichnis-beispiel.de"]);
    }));
});
