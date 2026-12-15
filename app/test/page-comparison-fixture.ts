/* Test-only: a comparison of the own page against two rivals, with the derived
   parts set by hand so a test controls bold and red cells. */
import type {
  PageComparisonDto,
  PageComparisonPageDto,
  PageComparisonScore,
  PageComparisonSignals,
  ScoreAreaKey,
} from "../../shared/types/page-comparison";
import {
  signalsOf,
  type DeepPartial,
} from "../../shared/utils/__helpers__/page-comparison";

export const scoreOf = (
  points: Partial<Record<ScoreAreaKey, number | null>>,
): PageComparisonScore => ({
  version: 1,
  total: 50,
  rawPoints: 50,
  max: 100,
  complete: true,
  areas: (
    [
      ["content", 30],
      ["search", 15],
      ["headings", 15],
      ["lighthouse", 15],
      ["trust", 15],
      ["links", 10],
    ] as const
  ).map(([key, max]) => ({
    key,
    points: points[key] ?? null,
    max,
    checks: [],
  })),
});

export function pageOf(
  slot: 0 | 1 | 2,
  over: Partial<Omit<PageComparisonPageDto, "signals">> & {
    signals?: DeepPartial<PageComparisonSignals> | null;
  } = {},
): PageComparisonPageDto {
  const { signals, ...rest } = over;
  return {
    id: `p${slot}`,
    slot,
    role: slot === 0 ? "own" : "rival",
    url: `https://site-${slot}.de/hochzeitsfotograf-jena/`,
    finalUrl: null,
    domain: `site-${slot}.de`,
    path: "/hochzeitsfotograf-jena/",
    status: "done",
    statusReason: null,
    httpStatus: 200,
    rendered: false,
    lighthouseRunsDone: 0,
    lighthouseRunsTotal: 0,
    serp: {
      rank: slot + 1,
      title: `Hochzeitsfotograf Jena ${slot}`,
      description: "Beschreibung",
      citedInAiOverview: false,
      isFeaturedSnippet: false,
    },
    signals: signals === null ? null : signalsOf(signals ?? {}),
    lighthouse: null,
    score: null,
    backlinks: null,
    versions: { extraction: 1, score: 1 },
    ...rest,
  };
}

export function comparisonOf(
  pages: PageComparisonPageDto[],
  derived: Partial<PageComparisonDto["derived"]> = {},
): PageComparisonDto {
  return {
    id: "c1",
    trackedKeywordId: "k1",
    keyword: "hochzeitsfotografie jena",
    device: "desktop",
    locationCode: 2276,
    languageCode: "de",
    status: "done",
    createdAt: "2026-12-14T09:40:00.000Z",
    startedAt: null,
    finishedAt: null,
    serpDate: "2026-12-14",
    serp: { paaQuestions: [], features: [] },
    progress: { total: pages.length, finished: pages.length },
    scoreVersion: 1,
    extractionVersion: 1,
    pages,
    derived: {
      scoreStanding: null,
      standings: {},
      best: {},
      leadCounts: {
        content: [],
        search: [],
        headings: [],
        lighthouse: [],
        trust: [],
        links: [],
      },
      gaps: [],
      missingSections: [],
      missingTerms: { words: [], pairs: [] },
      missingTermCounts: { words: 0, pairs: 0 },
      terms: { words: [], pairs: [], totalTerms: { words: 0, pairs: 0 } },
      ...derived,
    },
  };
}
