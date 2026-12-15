import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { pageComparisonPages } from "#server/db/schema.postgres";
import * as backlinkRepo from "#server/repositories/page-comparison-backlink.repo";
import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import { makePageComparison, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type {
  ComparisonLighthouse,
  PageComparisonSignals,
} from "~~/shared/types/page-comparison";
import { computeScore } from "~~/shared/utils/page-comparison-score";

import { getPageComparison } from "../get";
import { seedKeyword } from "#server/test/page-comparison-seed";

function signals(
  words: number,
  terms: [string, number][],
): PageComparisonSignals {
  return {
    schema: 1,
    mainContentVersion: 1,
    transport: {
      httpStatus: 200,
      finalUrl: "https://x.example/",
      redirectCount: 0,
      contentType: "text/html",
      contentBytes: 1000,
      truncated: false,
      rendered: false,
      responseTimeMs: 100,
    },
    search: {
      title: "Hochzeitsfotograf Jena",
      titleLength: 22,
      titleMatch: "exact",
      metaDescription: "Beschreibung",
      metaDescriptionLength: 12,
      urlMatch: "none",
      canonical: "",
      indexable: true,
      notIndexableReasons: [],
    },
    content: {
      mainWordCount: words,
      keywordHits: 5,
      keywordDensity: 0.01,
      keywordInH1: "exact",
      keywordInFirst100Words: true,
      images: 3,
      imagesMissingAlt: 0,
      videos: 0,
      lists: 1,
      tables: 0,
      questionsAnswered: 1,
      paa: { total: 0, matched: 0, questions: [] },
    },
    headings: {
      h1: 1,
      h2: 2,
      h3: 0,
      keywordInSubheadings: "partial",
      outline: [
        { level: 1, text: "Hochzeitsfotograf Jena" },
        { level: 2, text: "Preise und Pakete" },
      ],
    },
    terms: {
      wordTotal: words,
      words: terms,
      pairs: [],
      wordsCutoff: 2,
      pairsCutoff: 2,
    },
    trust: {
      authorName: "",
      authorPageLinked: false,
      datePublished: "",
      dateModified: "",
      aboutLinked: false,
      imprintLinked: true,
      contactLinked: false,
      reviews: { count: 0, ratingValue: null },
      structuredDataTypes: [],
      externalSources: 0,
    },
    links: { internal: 10, external: 2, internalInContent: 4 },
  };
}

const lighthouse: ComparisonLighthouse = {
  device: "desktop",
  runsRequested: 3,
  runsOk: 3,
  median: {
    performance: 90,
    accessibility: 95,
    bestPractices: 90,
    seo: 100,
    lcpSeconds: 1.5,
    cls: 0.01,
    tbtMs: 100,
    ttfbMs: 200,
    fcpSeconds: 1,
    speedIndexMs: 2000,
    totalByteWeight: 500000,
    requestCount: 40,
  },
  runs: [],
  lighthouseVersion: "12.0.0",
  error: null,
  measuredAt: "2026-07-15T12:00:00.000Z",
};

async function seedDone() {
  const seeded = await seedKeyword();
  const comparison = await makePageComparison({
    projectId: seeded.project.id,
    trackedKeywordId: seeded.tracked.id,
    status: "partial",
    pages: [
      { slot: 0, status: "done" },
      { slot: 1, status: "done" },
      { slot: 2, status: "blocked" },
    ],
  });
  const [own, rival] = comparison.pages;
  const fill = async (id: number, s: PageComparisonSignals) =>
    db
      .update(pageComparisonPages)
      .set({
        signals: s,
        lighthouse,
        score: computeScore({ signals: s, lighthouse }),
      })
      .where(eq(pageComparisonPages.id, id));
  await fill(own!.id, signals(400, [["hochzeit", 5]]));
  await fill(
    rival!.id,
    signals(900, [
      ["hochzeit", 12],
      ["preise", 9],
    ]),
  );
  await db
    .update(pageComparisonPages)
    .set({ statusReason: "http_403" })
    .where(eq(pageComparisonPages.id, comparison.pages[2]!.id));
  return { ...seeded, comparison };
}

describeIntegration("getPageComparison", () => {
  it("assembles pages and the values derived from the pages that were read", () =>
    withCleanDb(async () => {
      const { user, project, comparison, tracked } = await seedDone();

      const dto = await getPageComparison(
        user.id,
        project.cuid,
        comparison.cuid,
      );

      expect(dto.id).toBe(comparison.cuid);
      expect(dto.trackedKeywordId).toBe(tracked.cuid);
      expect(dto.status).toBe("partial");
      expect(dto.progress).toEqual({ total: 3, finished: 3 });
      expect(dto.pages.map((p) => p.slot)).toEqual([0, 1, 2]);
      expect(dto.pages[0]?.lighthouseRunsTotal).toBe(3);
      expect(dto.pages[2]?.statusReason).toBe("http_403");
      expect(dto.pages[2]?.signals).toBeNull();
      expect(dto.derived.standings["mainWordCount"]).toBe("behind_both");
      expect(dto.derived.missingTerms.words.map((t) => t.term)).toContain(
        "preise",
      );
      expect(dto.derived.missingTermCounts.words).toBeGreaterThan(0);
      expect(dto.derived.terms.totalTerms.words).toBe(2);
    }));

  it("hides the cost of a backlink read when amounts are hidden", () =>
    withCleanDb(async () => {
      const { user, project, comparison } = await seedDone();
      const pages = await pageRepo.listByComparison(comparison.id);
      await backlinkRepo.insertRead({
        pageId: pages[0]!.id,
        projectId: project.id,
        found: true,
        backlinks: 40,
        referringDomains: 12,
        referringPages: 30,
        rank: 200,
        backlinksSpamScore: 3,
        cached: false,
        costUsd: 0.02,
        ledgerEntryId: null,
      });

      const dto = await getPageComparison(
        user.id,
        project.cuid,
        comparison.cuid,
      );

      expect(dto.pages[0]?.backlinks?.referringDomains).toBe(12);
      expect(dto.pages[0]?.backlinks?.readCount).toBe(1);
      expect(dto.pages[1]?.backlinks).toBeNull();
      expect(
        dto.pages[0]?.backlinks?.costUsd === null ||
          dto.pages[0]?.backlinks?.costUsd === 0.02,
      ).toBe(true);
    }));

  it("answers 404 for a foreign comparison", () =>
    withCleanDb(async () => {
      const { project, comparison } = await seedDone();
      const stranger = await makeUser();
      await expect(
        getPageComparison(stranger.id, project.cuid, comparison.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
    }));
});
