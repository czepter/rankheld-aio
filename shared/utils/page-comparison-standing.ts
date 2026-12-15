import type {
  BacklinkReadDto,
  ComparisonGap,
  ComparisonLighthouse,
  ComparisonSerpPage,
  FindingValue,
  LighthouseRunValues,
  MatchLevel,
  PageComparisonScore,
  PageComparisonSignals,
  ScoreAreaKey,
  Standing,
} from "../types/page-comparison";
import {
  codePoints,
  hasMeaningfulStructuredData,
  outlineOrderOk,
  SCORE_AREAS,
} from "./page-comparison-score";

export const LEVEL_TOLERANCE_RELATIVE = 0.05;
export type StandingDirection = "higher" | "lower";

type Comparison = -1 | 0 | 1;

function compare(
  own: number,
  rival: number,
  direction: StandingDirection,
  relativeTolerance: number,
): Comparison {
  const tolerance =
    Math.max(Math.abs(rival), Math.abs(own)) * relativeTolerance;
  const difference = direction === "higher" ? own - rival : rival - own;
  if (Math.abs(difference) <= tolerance) return 0;
  return difference > 0 ? 1 : -1;
}

export function standingOf(
  own: number | null,
  rivals: (number | null)[],
  opts: {
    direction?: StandingDirection;
    relativeTolerance?: number;
  } = {},
): Standing | null {
  if (own === null) return null;
  const direction = opts.direction ?? "higher";
  const tolerance = opts.relativeTolerance ?? 0;
  const results = rivals
    .filter((value): value is number => value !== null)
    .map((value) => compare(own, value, direction, tolerance));
  if (results.length === 0) return null;
  if (results.length === 1) {
    return results[0] === -1
      ? "behind_both"
      : results[0] === 0
        ? "level"
        : "ahead";
  }
  if (results.every((value) => value === -1)) return "behind_both";
  if (results.every((value) => value === 1)) return "ahead";
  if (!results.includes(-1)) return "level";
  return "between";
}

export type StandingInput = {
  signals: PageComparisonSignals | null;
  lighthouse: ComparisonLighthouse | null;
  serp: ComparisonSerpPage | null;
  score: PageComparisonScore | null;
  backlinks: BacklinkReadDto | null;
};

const LEVELS: Record<MatchLevel, number> = {
  exact: 3,
  all_words: 2,
  partial: 1,
  none: 0,
};

const flag = (value: boolean) => (value ? 1 : 0);

export function keywordDensityInRange(density: number): boolean {
  return density >= 0.003 && density <= 0.025;
}

/** A page outside the stored top list, ranked behind every ranked page. */
const NOT_RANKED = 21;

type Metric = {
  direction: StandingDirection;
  relativeTolerance?: number;
  area: ScoreAreaKey | null;
  read: (page: StandingInput) => number | null;
};

const fromSignals =
  (read: (signals: PageComparisonSignals) => number | null) =>
  (page: StandingInput) => (page.signals ? read(page.signals) : null);

const fromLighthouse =
  (key: keyof LighthouseRunValues) => (page: StandingInput) =>
    page.lighthouse?.median?.[key] ?? null;

const higher = (area: ScoreAreaKey | null, read: Metric["read"]): Metric => ({
  direction: "higher",
  area,
  read,
});

const lowerWithTolerance = (
  area: ScoreAreaKey,
  key: keyof LighthouseRunValues,
): Metric => ({
  direction: "lower",
  relativeTolerance: LEVEL_TOLERANCE_RELATIVE,
  area,
  read: fromLighthouse(key),
});

const scoreArea = (key: ScoreAreaKey) => (page: StandingInput) =>
  page.score?.areas.find((area) => area.key === key)?.points ?? null;

export const STANDING_METRICS: Record<string, Metric> = {
  "score.total": higher(null, (p) => p.score?.total ?? null),
  ...Object.fromEntries(
    SCORE_AREAS.map(({ key }) => [
      `score.${key}`,
      higher(null, scoreArea(key)),
    ]),
  ),
  titleMatch: higher(
    "search",
    fromSignals((s) => LEVELS[s.search.titleMatch]),
  ),
  urlMatch: higher(
    "search",
    fromSignals((s) => LEVELS[s.search.urlMatch]),
  ),
  hasMetaDescription: higher(
    "search",
    fromSignals((s) => flag(s.search.metaDescriptionLength > 0)),
  ),
  indexable: higher(
    "search",
    fromSignals((s) => flag(s.search.indexable)),
  ),
  citedInAiOverview: higher("search", (p) =>
    p.serp ? flag(p.serp.citedInAiOverview) : null,
  ),
  isFeaturedSnippet: higher("search", (p) =>
    p.serp ? flag(p.serp.isFeaturedSnippet) : null,
  ),
  rank: {
    direction: "lower",
    area: "search",
    read: (p) => (p.serp ? (p.serp.rank ?? NOT_RANKED) : null),
  },
  keywordInH1: higher(
    "content",
    fromSignals((s) => LEVELS[s.content.keywordInH1]),
  ),
  keywordDensityInRange: higher(
    "content",
    fromSignals((s) => flag(keywordDensityInRange(s.content.keywordDensity))),
  ),
  keywordInFirst100Words: higher(
    "content",
    fromSignals((s) => flag(s.content.keywordInFirst100Words)),
  ),
  mainWordCount: higher(
    "content",
    fromSignals((s) => s.content.mainWordCount),
  ),
  keywordHits: higher(
    "content",
    fromSignals((s) => s.content.keywordHits),
  ),
  images: higher(
    "content",
    fromSignals((s) => s.content.images),
  ),
  imagesMissingAlt: {
    direction: "lower",
    area: "content",
    read: fromSignals((s) => s.content.imagesMissingAlt),
  },
  videos: higher(
    "content",
    fromSignals((s) => s.content.videos),
  ),
  listsTables: higher(
    "content",
    fromSignals((s) => s.content.lists + s.content.tables),
  ),
  questionsAnswered: higher(
    "content",
    fromSignals((s) => s.content.questionsAnswered),
  ),
  paaMatched: higher(
    "content",
    fromSignals((s) => s.content.paa.matched),
  ),
  h2: higher(
    "headings",
    fromSignals((s) => s.headings.h2),
  ),
  h3: higher(
    "headings",
    fromSignals((s) => s.headings.h3),
  ),
  lighthousePerformance: higher("lighthouse", fromLighthouse("performance")),
  lighthouseAccessibility: higher(
    "lighthouse",
    fromLighthouse("accessibility"),
  ),
  lighthouseBestPractices: higher(
    "lighthouse",
    fromLighthouse("bestPractices"),
  ),
  lighthouseSeo: higher("lighthouse", fromLighthouse("seo")),
  lcp: lowerWithTolerance("lighthouse", "lcpSeconds"),
  cls: lowerWithTolerance("lighthouse", "cls"),
  tbt: lowerWithTolerance("lighthouse", "tbtMs"),
  ttfb: lowerWithTolerance("lighthouse", "ttfbMs"),
  totalByteWeight: lowerWithTolerance("lighthouse", "totalByteWeight"),
  requestCount: lowerWithTolerance("lighthouse", "requestCount"),
  authorNamed: higher(
    "trust",
    fromSignals((s) => flag(s.trust.authorName !== "")),
  ),
  authorPageLinked: higher(
    "trust",
    fromSignals((s) => flag(s.trust.authorPageLinked)),
  ),
  hasDate: higher(
    "trust",
    fromSignals((s) =>
      flag(s.trust.dateModified !== "" || s.trust.datePublished !== ""),
    ),
  ),
  aboutLinked: higher(
    "trust",
    fromSignals((s) => flag(s.trust.aboutLinked)),
  ),
  imprintLinked: higher(
    "trust",
    fromSignals((s) => flag(s.trust.imprintLinked)),
  ),
  contactLinked: higher(
    "trust",
    fromSignals((s) => flag(s.trust.contactLinked)),
  ),
  reviewsCount: higher(
    "trust",
    fromSignals((s) => s.trust.reviews.count),
  ),
  externalSources: higher(
    "trust",
    fromSignals((s) => s.trust.externalSources),
  ),
  internalLinks: higher(
    "links",
    fromSignals((s) => s.links.internal),
  ),
  externalLinks: higher(
    "links",
    fromSignals((s) => s.links.external),
  ),
  referringDomains: higher(
    "links",
    (p) => p.backlinks?.referringDomains ?? null,
  ),
};

export const STANDING_METRIC_KEYS: string[] = Object.keys(STANDING_METRICS);

function valuesOf(key: string, pages: StandingInput[]): (number | null)[] {
  const values = pages.map((page) => STANDING_METRICS[key]!.read(page));
  // Nobody ranks: there is nothing to compare.
  if (
    key === "rank" &&
    values.every((value) => value === null || value === NOT_RANKED)
  ) {
    return values.map(() => null);
  }
  return values;
}

export function computeStandings(
  pages: StandingInput[],
): Record<string, Standing | null> {
  const result: Record<string, Standing | null> = {};
  for (const key of STANDING_METRIC_KEYS) {
    const metric = STANDING_METRICS[key]!;
    const [own = null, ...rivals] = valuesOf(key, pages);
    result[key] = standingOf(own, rivals, {
      direction: metric.direction,
      relativeTolerance: metric.relativeTolerance,
    });
  }
  return result;
}

export function computeBest(pages: StandingInput[]): {
  best: Record<string, number[]>;
  leadCounts: Record<ScoreAreaKey, number[]>;
} {
  const best: Record<string, number[]> = {};
  const leadCounts = Object.fromEntries(
    SCORE_AREAS.map(({ key }) => [key, pages.map(() => 0)]),
  ) as Record<ScoreAreaKey, number[]>;

  for (const key of STANDING_METRIC_KEYS) {
    const metric = STANDING_METRICS[key]!;
    const tolerance = metric.relativeTolerance ?? 0;
    const values = valuesOf(key, pages);
    const present = values.filter((value): value is number => value !== null);
    if (present.length === 0) {
      best[key] = [];
      continue;
    }
    const top =
      metric.direction === "higher"
        ? Math.max(...present)
        : Math.min(...present);
    best[key] = values.flatMap((value, slot) =>
      value !== null &&
      Math.abs(value - top) <=
        Math.max(Math.abs(value), Math.abs(top)) * tolerance
        ? [slot]
        : [],
    );
    if (metric.area) {
      for (const slot of best[key]!) leadCounts[metric.area][slot]! += 1;
    }
  }
  return { best, leadCounts };
}

export const GAP_FINDINGS: {
  key: string;
  area: ScoreAreaKey;
  checks: string[];
}[] = [
  { key: "wordCount", area: "content", checks: ["wordCount"] },
  { key: "keywordInH1", area: "content", checks: ["keywordInH1"] },
  { key: "keywordEarly", area: "content", checks: ["keywordEarly"] },
  { key: "keywordDensity", area: "content", checks: ["keywordDensity"] },
  { key: "images", area: "content", checks: ["images"] },
  { key: "questions", area: "content", checks: ["questions"] },
  { key: "paaHeadings", area: "content", checks: ["paaHeadings"] },
  { key: "listsTables", area: "content", checks: ["listsTables"] },
  { key: "videos", area: "content", checks: ["videos"] },
  { key: "titleKeyword", area: "search", checks: ["titleKeyword"] },
  { key: "titleLength", area: "search", checks: ["titleLength"] },
  { key: "metaDescription", area: "search", checks: ["metaDescription"] },
  { key: "urlKeyword", area: "search", checks: ["urlKeyword"] },
  { key: "indexable", area: "search", checks: ["indexable"] },
  { key: "h1", area: "headings", checks: ["h1"] },
  {
    key: "keywordInSubheadings",
    area: "headings",
    checks: ["keywordInSubheadings"],
  },
  { key: "sections", area: "headings", checks: ["h2Count", "h3Count"] },
  { key: "order", area: "headings", checks: ["order"] },
  { key: "performance", area: "lighthouse", checks: ["performance"] },
  { key: "lcp", area: "lighthouse", checks: ["lcp"] },
  { key: "cls", area: "lighthouse", checks: ["cls"] },
  { key: "tbt", area: "lighthouse", checks: ["tbt"] },
  { key: "ttfb", area: "lighthouse", checks: ["ttfb"] },
  { key: "quality", area: "lighthouse", checks: ["quality"] },
  {
    key: "authorDate",
    area: "trust",
    checks: ["author", "authorPage", "date"],
  },
  { key: "about", area: "trust", checks: ["about"] },
  { key: "imprint", area: "trust", checks: ["imprint"] },
  { key: "contact", area: "trust", checks: ["contact"] },
  { key: "reviews", area: "trust", checks: ["reviews"] },
  { key: "structuredData", area: "trust", checks: ["structuredData"] },
  { key: "sources", area: "trust", checks: ["sources"] },
  { key: "internalLinks", area: "links", checks: ["internalLinks"] },
  { key: "internalInContent", area: "links", checks: ["internalInContent"] },
  { key: "externalLinks", area: "links", checks: ["externalLinks"] },
];

const areaOrder = (area: ScoreAreaKey) =>
  SCORE_AREAS.findIndex((entry) => entry.key === area);

const pointsOf = (
  score: PageComparisonScore,
  area: ScoreAreaKey,
  checks: string[],
): number =>
  score.areas
    .find((entry) => entry.key === area)!
    .checks.filter((item) => checks.includes(item.id))
    .reduce((total, item) => total + item.points, 0);

const hasLighthouseArea = (score: PageComparisonScore) =>
  score.areas.find((area) => area.key === "lighthouse")?.points !== null;

export function computeGaps(
  pages: {
    score: PageComparisonScore | null;
    value: (findingKey: string) => FindingValue;
  }[],
  limit = 5,
): ComparisonGap[] {
  const own = pages[0]?.score;
  const rivals = pages
    .slice(1)
    .map((page) => page.score)
    .filter((score): score is PageComparisonScore => score !== null);
  if (!own || rivals.length === 0) return [];
  const taking = [own, ...rivals];

  const gaps: ComparisonGap[] = [];
  for (const finding of GAP_FINDINGS) {
    if (finding.area === "lighthouse" && !taking.every(hasLighthouseArea)) {
      continue;
    }
    const ownPoints = pointsOf(own, finding.area, finding.checks);
    const rivalPoints = rivals.map((score) =>
      pointsOf(score, finding.area, finding.checks),
    );
    const bestRivalPoints = Math.max(...rivalPoints);
    const pointsLost = bestRivalPoints - ownPoints;
    if (pointsLost <= 0) continue;
    gaps.push({
      key: finding.key,
      area: finding.area,
      pointsLost,
      ownPoints,
      bestRivalPoints,
      ownWorseThanBoth: rivalPoints.every((points) => ownPoints < points),
      values: pages.map((page) => page.value(finding.key)),
    });
  }
  gaps.sort(
    (a, b) =>
      b.pointsLost - a.pointsLost ||
      areaOrder(a.area) - areaOrder(b.area) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  return gaps.slice(0, limit);
}

export function findingValue(page: StandingInput, key: string): FindingValue {
  const s = page.signals;
  const m = page.lighthouse?.median ?? null;
  const fromS = (read: (signals: PageComparisonSignals) => FindingValue) =>
    s ? read(s) : null;
  switch (key) {
    case "wordCount":
      return fromS((x) => x.content.mainWordCount);
    case "sections":
      return fromS((x) => x.headings.h2 + x.headings.h3);
    case "paaHeadings":
      return fromS((x) => ({
        matched: x.content.paa.matched,
        total: x.content.paa.total,
      }));
    case "questions":
      return fromS((x) => x.content.questionsAnswered);
    case "authorDate":
      return fromS((x) => {
        const date =
          x.trust.dateModified !== "" || x.trust.datePublished !== "";
        const author = x.trust.authorName !== "";
        return author && date
          ? "both"
          : author
            ? "author_only"
            : date
              ? "date_only"
              : "none";
      });
    case "lcp":
      return m ? m.lcpSeconds : null;
    case "keywordInH1":
      return fromS((x) => x.content.keywordInH1);
    case "titleKeyword":
      return fromS((x) => x.search.titleMatch);
    case "urlKeyword":
      return fromS((x) => x.search.urlMatch);
    case "keywordInSubheadings":
      return fromS((x) => x.headings.keywordInSubheadings);
    case "keywordEarly":
      return fromS((x) => x.content.keywordInFirst100Words);
    case "indexable":
      return fromS((x) => x.search.indexable);
    case "order":
      return fromS((x) => outlineOrderOk(x.headings.outline));
    case "about":
      return fromS((x) => x.trust.aboutLinked);
    case "imprint":
      return fromS((x) => x.trust.imprintLinked);
    case "contact":
      return fromS((x) => x.trust.contactLinked);
    case "structuredData":
      return fromS((x) =>
        hasMeaningfulStructuredData(x.trust.structuredDataTypes),
      );
    case "titleLength":
      return fromS((x) => codePoints(x.search.title));
    case "metaDescription":
      return fromS((x) => codePoints(x.search.metaDescription));
    case "h1":
      return fromS((x) => x.headings.h1);
    case "h2Count":
      return fromS((x) => x.headings.h2);
    case "h3Count":
      return fromS((x) => x.headings.h3);
    case "images":
      return fromS((x) => x.content.imagesMissingAlt);
    case "videos":
      return fromS((x) => x.content.videos);
    case "listsTables":
      return fromS((x) => x.content.lists + x.content.tables);
    case "keywordDensity":
      return fromS((x) => x.content.keywordDensity);
    case "internalLinks":
      return fromS((x) => x.links.internal);
    case "internalInContent":
      return fromS((x) => x.links.internalInContent);
    case "externalLinks":
      return fromS((x) => x.links.external);
    case "reviews":
      return fromS((x) => x.trust.reviews.count);
    case "sources":
      return fromS((x) => x.trust.externalSources);
    case "performance":
      return m ? m.performance : null;
    case "cls":
      return m ? m.cls : null;
    case "tbt":
      return m ? m.tbtMs : null;
    case "ttfb":
      return m ? m.ttfbMs : null;
    case "quality":
      return m && m.accessibility !== null && m.bestPractices !== null
        ? Math.min(m.accessibility, m.bestPractices)
        : null;
    default:
      return null;
  }
}
