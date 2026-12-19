import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { pageComparisonPages } from "#server/db/schema.postgres";
import { makePageComparison } from "#server/test/factories";
import { OWN_ROOT, seedKeyword } from "#server/test/page-comparison-seed";
import type {
  ComparisonLighthouse,
  PageComparisonSignals,
} from "~~/shared/types/page-comparison";
import { computeScore } from "~~/shared/utils/page-comparison-score";

function signals(words: number): PageComparisonSignals {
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
      words: [["hochzeit", 5]],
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

type Seeded = Awaited<ReturnType<typeof seedKeyword>>;

/**
 * A finished comparison of one own and one rival page, the own one thinner, so
 * that it has gaps. Pass `seeded` to make a second comparison of the same
 * keyword.
 */
export async function seedFinishedComparison(seeded?: Seeded) {
  const base = seeded ?? (await seedKeyword());
  const comparison = await makePageComparison({
    projectId: base.project.id,
    trackedKeywordId: base.tracked.id,
    status: "done",
    pages: [
      {
        slot: 0,
        status: "done",
        url: `${OWN_ROOT}/hochzeit/`,
        domain: "meine-seite.example",
      },
      {
        slot: 1,
        status: "done",
        url: "https://rivale-beispiel.de/a/",
        domain: "rivale-beispiel.de",
        rank: 2,
      },
    ],
  });
  await fillComparisonSignals(comparison);
  return { ...base, comparison };
}

/** Signals, Lighthouse and score for slots 0 (150 words) and 1 (1200 words): the own page has gaps. */
export async function fillComparisonSignals(comparison: {
  pages: { id: number }[];
}) {
  for (const [page, words] of [
    [comparison.pages[0]!, 150],
    [comparison.pages[1]!, 1200],
  ] as const) {
    const read = signals(words);
    await db
      .update(pageComparisonPages)
      .set({
        signals: read,
        lighthouse,
        score: computeScore({ signals: read, lighthouse }),
      })
      .where(eq(pageComparisonPages.id, page.id));
  }
}
