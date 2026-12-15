import type {
  ComparisonHeading,
  ComparisonLighthouse,
  MatchLevel,
  PageComparisonScore,
  PageComparisonSignals,
  ScoreArea,
  ScoreAreaKey,
  ScoreCheck,
} from "../types/page-comparison";

/** Changing any number below is a version bump. */
export const SCORE_VERSION = 1;

export const SCORE_AREAS: { key: ScoreAreaKey; max: number }[] = [
  { key: "content", max: 30 },
  { key: "search", max: 15 },
  { key: "headings", max: 15 },
  { key: "lighthouse", max: 15 },
  { key: "trust", max: 15 },
  { key: "links", max: 10 },
];

const PLAIN_STRUCTURED_TYPES = new Set([
  "WebPage",
  "WebSite",
  "BreadcrumbList",
  "ImageObject",
  "SearchAction",
  "ListItem",
]);

export function hasMeaningfulStructuredData(types: string[]): boolean {
  return types.some((type) => !PLAIN_STRUCTURED_TYPES.has(type));
}

/** An outline never goes down more than one level at a time; going up is free. */
export function outlineOrderOk(outline: ComparisonHeading[]): boolean {
  if (outline.length === 0) return false;
  return outline.every(
    (heading, index) =>
      index === 0 || heading.level <= outline[index - 1]!.level + 1,
  );
}

export const codePoints = (value: string) => [...value].length;

const strong = (level: MatchLevel) =>
  level === "exact" || level === "all_words";

const tier = (value: number, steps: [number, number][]) =>
  steps.find(([min]) => value >= min)?.[1] ?? 0;

const check = (id: string, max: number, points: number): ScoreCheck => ({
  id,
  max,
  points: Math.max(0, Math.min(max, points)),
});

const sum = (checks: ScoreCheck[]) =>
  checks.reduce((total, item) => total + item.points, 0);

function contentChecks(s: PageComparisonSignals): ScoreCheck[] {
  const c = s.content;
  const density = c.keywordDensity;
  const densityPoints =
    density >= 0.003 && density <= 0.025
      ? 3
      : (density > 0 && density < 0.003) || (density > 0.025 && density <= 0.03)
        ? 1
        : 0;
  const imagePoints =
    (c.images >= 3 ? 2 : c.images >= 1 ? 1 : 0) +
    (c.images >= 1 && c.imagesMissingAlt === 0 ? 1 : 0);
  const listsTables = c.lists + c.tables;
  return [
    check(
      "wordCount",
      7,
      tier(c.mainWordCount, [
        [1200, 7],
        [800, 5],
        [500, 4],
        [300, 2],
      ]),
    ),
    check(
      "keywordInH1",
      4,
      strong(c.keywordInH1) ? 4 : c.keywordInH1 === "partial" ? 2 : 0,
    ),
    check("keywordEarly", 3, c.keywordInFirst100Words ? 3 : 0),
    check("keywordDensity", 3, densityPoints),
    check("images", 3, imagePoints),
    check("questions", 4, Math.min(4, c.questionsAnswered)),
    check(
      "paaHeadings",
      3,
      c.paa.total === 0 ? 3 : Math.round((3 * c.paa.matched) / c.paa.total),
    ),
    check("listsTables", 2, listsTables >= 3 ? 2 : listsTables >= 1 ? 1 : 0),
    check("videos", 1, c.videos >= 1 ? 1 : 0),
  ];
}

function searchChecks(s: PageComparisonSignals): ScoreCheck[] {
  const { search } = s;
  const titleLength = codePoints(search.title);
  const metaLength = codePoints(search.metaDescription);
  const titlePoints =
    search.titleMatch === "exact"
      ? 5
      : search.titleMatch === "all_words"
        ? 4
        : search.titleMatch === "partial"
          ? 2
          : 0;
  return [
    check("titleKeyword", 5, search.title ? titlePoints : 0),
    check(
      "titleLength",
      2,
      titleLength >= 30 && titleLength <= 60
        ? 2
        : (titleLength >= 20 && titleLength <= 29) ||
            (titleLength >= 61 && titleLength <= 70)
          ? 1
          : 0,
    ),
    check(
      "metaDescription",
      3,
      metaLength === 0 ? 0 : metaLength >= 70 && metaLength <= 160 ? 3 : 1,
    ),
    check(
      "urlKeyword",
      2,
      strong(search.urlMatch) ? 2 : search.urlMatch === "partial" ? 1 : 0,
    ),
    check("indexable", 3, search.indexable ? 3 : 0),
  ];
}

function headingChecks(s: PageComparisonSignals): ScoreCheck[] {
  const h = s.headings;
  return [
    check("h1", 4, h.h1 === 1 ? 4 : h.h1 > 1 ? 2 : 0),
    check(
      "keywordInSubheadings",
      3,
      strong(h.keywordInSubheadings)
        ? 3
        : h.keywordInSubheadings === "partial"
          ? 1
          : 0,
    ),
    check(
      "h2Count",
      4,
      tier(h.h2, [
        [6, 4],
        [4, 3],
        [2, 2],
        [1, 1],
      ]),
    ),
    check(
      "h3Count",
      2,
      tier(h.h3, [
        [3, 2],
        [1, 1],
      ]),
    ),
    check("order", 2, outlineOrderOk(h.outline) ? 2 : 0),
  ];
}

function lighthouseChecks(
  median: NonNullable<ComparisonLighthouse["median"]>,
): ScoreCheck[] {
  const at = (value: number | null, limit: number) =>
    value !== null && value <= limit;
  const pointsFor = (
    value: number | null,
    good: number,
    ok: number,
    top: number,
  ) => (at(value, good) ? top : at(value, ok) ? 1 : 0);
  return [
    check(
      "performance",
      6,
      median.performance === null
        ? 0
        : Math.round((median.performance / 100) * 6),
    ),
    check("lcp", 3, pointsFor(median.lcpSeconds, 2.5, 4, 3)),
    check("cls", 2, pointsFor(median.cls, 0.1, 0.25, 2)),
    check("tbt", 2, pointsFor(median.tbtMs, 200, 600, 2)),
    check("ttfb", 1, at(median.ttfbMs, 800) ? 1 : 0),
    check(
      "quality",
      1,
      median.accessibility !== null &&
        median.bestPractices !== null &&
        median.accessibility >= 90 &&
        median.bestPractices >= 90
        ? 1
        : 0,
    ),
  ];
}

function trustChecks(s: PageComparisonSignals): ScoreCheck[] {
  const t = s.trust;
  return [
    check("author", 3, t.authorName ? 3 : 0),
    check("authorPage", 1, t.authorPageLinked ? 1 : 0),
    check("date", 2, t.dateModified ? 2 : t.datePublished ? 1 : 0),
    check("about", 2, t.aboutLinked ? 2 : 0),
    check("imprint", 1, t.imprintLinked ? 1 : 0),
    check("contact", 1, t.contactLinked ? 1 : 0),
    check("reviews", 2, t.reviews.count > 0 ? 2 : 0),
    check(
      "structuredData",
      1,
      hasMeaningfulStructuredData(t.structuredDataTypes) ? 1 : 0,
    ),
    check(
      "sources",
      2,
      tier(t.externalSources, [
        [3, 2],
        [1, 1],
      ]),
    ),
  ];
}

function linkChecks(s: PageComparisonSignals): ScoreCheck[] {
  const l = s.links;
  return [
    check(
      "internalLinks",
      4,
      tier(l.internal, [
        [40, 4],
        [20, 3],
        [10, 2],
        [3, 1],
      ]),
    ),
    check(
      "internalInContent",
      3,
      tier(l.internalInContent, [
        [5, 3],
        [2, 2],
        [1, 1],
      ]),
    ),
    check(
      "externalLinks",
      3,
      tier(l.external, [
        [5, 3],
        [3, 2],
        [1, 1],
      ]),
    ),
  ];
}

export function computeScore(i: {
  signals: PageComparisonSignals;
  lighthouse: ComparisonLighthouse | null;
}): PageComparisonScore {
  const median = i.lighthouse?.median ?? null;
  const checksOf: Record<ScoreAreaKey, ScoreCheck[] | null> = {
    content: contentChecks(i.signals),
    search: searchChecks(i.signals),
    headings: headingChecks(i.signals),
    lighthouse: median ? lighthouseChecks(median) : null,
    trust: trustChecks(i.signals),
    links: linkChecks(i.signals),
  };

  let rawPoints = 0;
  let max = 0;
  const areas: ScoreArea[] = SCORE_AREAS.map(({ key, max: areaMax }) => {
    const checks = checksOf[key];
    if (checks === null) return { key, points: null, max: areaMax, checks: [] };
    const points = Math.min(areaMax, sum(checks));
    rawPoints += points;
    max += areaMax;
    return { key, points, max: areaMax, checks };
  });

  return {
    version: SCORE_VERSION,
    total: max === 0 ? 0 : Math.round((rawPoints / max) * 100),
    rawPoints,
    max,
    complete: median !== null,
    areas,
  };
}
