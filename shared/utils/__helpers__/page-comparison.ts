import type {
  ComparisonLighthouse,
  PageComparisonSignals,
} from "../../types/page-comparison";

export function signalsOf(
  over: DeepPartial<PageComparisonSignals> = {},
): PageComparisonSignals {
  const base: PageComparisonSignals = {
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
      title: "",
      titleLength: 0,
      titleMatch: "none",
      metaDescription: "",
      metaDescriptionLength: 0,
      urlMatch: "none",
      canonical: "",
      indexable: false,
      notIndexableReasons: [],
    },
    content: {
      mainWordCount: 0,
      keywordHits: 0,
      keywordDensity: 0,
      keywordInH1: "none",
      keywordInFirst100Words: false,
      images: 0,
      imagesMissingAlt: 0,
      videos: 0,
      lists: 0,
      tables: 0,
      questionsAnswered: 0,
      paa: { total: 3, matched: 0, questions: [] },
    },
    headings: {
      h1: 0,
      h2: 0,
      h3: 0,
      keywordInSubheadings: "none",
      outline: [],
    },
    terms: {
      wordTotal: 0,
      words: [],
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
      imprintLinked: false,
      contactLinked: false,
      reviews: { count: 0, ratingValue: null },
      structuredDataTypes: [],
      externalSources: 0,
    },
    links: { internal: 0, external: 0, internalInContent: 0 },
  };
  return merge(base, over) as PageComparisonSignals;
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object
    ? T[K] extends unknown[]
      ? T[K]
      : DeepPartial<T[K]>
    : T[K];
};

function merge(a: unknown, b: unknown): unknown {
  if (typeof b !== "object" || b === null || Array.isArray(b))
    return b === undefined ? a : b;
  const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
  for (const [key, value] of Object.entries(b))
    out[key] = merge(out[key], value);
  return out;
}

export const perfectSignals = signalsOf({
  search: {
    title: "a".repeat(45),
    titleLength: 45,
    titleMatch: "exact",
    metaDescription: "b".repeat(120),
    metaDescriptionLength: 120,
    urlMatch: "exact",
    indexable: true,
  },
  content: {
    mainWordCount: 1500,
    keywordHits: 10,
    keywordDensity: 0.01,
    keywordInH1: "exact",
    keywordInFirst100Words: true,
    images: 5,
    videos: 1,
    lists: 2,
    tables: 1,
    questionsAnswered: 5,
    paa: { total: 3, matched: 3 },
  },
  headings: {
    h1: 1,
    h2: 8,
    h3: 4,
    keywordInSubheadings: "all_words",
    outline: [
      { level: 1, text: "a" },
      { level: 2, text: "b" },
      { level: 3, text: "c" },
    ],
  },
  trust: {
    authorName: "Anna",
    authorPageLinked: true,
    datePublished: "2024-01-01T00:00:00.000Z",
    dateModified: "2025-01-01T00:00:00.000Z",
    aboutLinked: true,
    imprintLinked: true,
    contactLinked: true,
    reviews: { count: 5, ratingValue: 4.8 },
    structuredDataTypes: ["Article"],
    externalSources: 4,
  },
  links: { internal: 50, external: 6, internalInContent: 6 },
});

export const goodMedian = {
  performance: 100,
  accessibility: 95,
  bestPractices: 95,
  seo: 100,
  lcpSeconds: 1.5,
  cls: 0.01,
  tbtMs: 50,
  ttfbMs: 200,
  fcpSeconds: 1,
  speedIndexMs: 1000,
  totalByteWeight: 100_000,
  requestCount: 20,
};

export const lighthouseOf = (
  median: { [K in keyof typeof goodMedian]?: number | null } | null,
): ComparisonLighthouse => ({
  device: "mobile",
  runsRequested: 3,
  runsOk: median ? 3 : 0,
  median: median ? { ...goodMedian, ...median } : null,
  runs: [],
  lighthouseVersion: "12",
  error: median ? null : "lighthouse_failed",
  measuredAt: "2026-12-14T00:00:00.000Z",
});
