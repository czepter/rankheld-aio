/* Which cells of the comparison are drawn bold (best) or red (behind both).
   The server marks far more than the design does, so each row says what it
   shows. A row where every page shares the best value has no best. */
import type {
  PageComparisonDto,
  PageComparisonPageDto,
} from "~~/shared/types/page-comparison";
import { STANDING_METRICS } from "~~/shared/utils/page-comparison-standing";

import { NO_TONE, type CellTone } from "./page-comparison-rows";

type RowTone = "both" | "best" | "bad" | "none";

export const ROW_TONE: Record<string, RowTone> = {
  /* Search result */
  titleMatch: "best",
  hasMetaDescription: "bad",
  urlMatch: "none",
  citedInAiOverview: "best",
  isFeaturedSnippet: "none",
  indexable: "none",
  /* Content */
  mainWordCount: "both",
  keywordHits: "both",
  keywordDensityInRange: "none",
  keywordInH1: "none",
  keywordInFirst100Words: "bad",
  images: "none",
  imagesMissingAlt: "both",
  videos: "none",
  questionsAnswered: "both",
  paaMatched: "both",
  listsTables: "best",
  /* Headings */
  h2: "both",
  h3: "both",
  /* Lighthouse */
  lighthousePerformance: "best",
  lcp: "best",
  cls: "none",
  tbt: "best",
  ttfb: "best",
  totalByteWeight: "best",
  requestCount: "best",
  lighthouseAccessibility: "none",
  lighthouseBestPractices: "none",
  lighthouseSeo: "none",
  /* Trust */
  authorNamed: "none",
  authorPageLinked: "none",
  hasDate: "bad",
  aboutLinked: "none",
  imprintLinked: "none",
  contactLinked: "none",
  reviewsCount: "both",
  externalSources: "both",
  /* Links */
  internalLinks: "both",
  externalLinks: "none",
  referringDomains: "both",
  backlinks: "both",
  /* Score bars: only the own bar can be red */
  "score.content": "bad",
  "score.search": "bad",
  "score.headings": "bad",
  "score.lighthouse": "bad",
  "score.trust": "bad",
  "score.links": "bad",
};

const allowsBest = (tone: RowTone | undefined) =>
  tone === "both" || tone === "best";
const allowsBad = (tone: RowTone | undefined) =>
  tone === "both" || tone === "bad";

/**
 * Tone of one row from the values themselves, for figures that arrive later
 * than the analysis (backlinks). The best value is bold unless all are equal;
 * the own value is red when it is below every rival.
 */
export function valueTone(
  values: (number | null)[],
  slot: number,
  tone: RowTone = "both",
): CellTone {
  const present = values.filter((value): value is number => value !== null);
  const own = values[0] ?? null;
  const rivals = values
    .slice(1)
    .filter((value): value is number => value !== null);
  const top = present.length > 0 ? Math.max(...present) : null;
  const value = values[slot] ?? null;
  const allEqual = present.length > 0 && present.every((v) => v === top);
  return {
    best:
      allowsBest(tone) &&
      value !== null &&
      !allEqual &&
      present.length > 1 &&
      value === top,
    bad:
      allowsBad(tone) &&
      slot === 0 &&
      own !== null &&
      rivals.length > 0 &&
      own < Math.min(...rivals),
  };
}

const backlinkValue =
  (key: string) =>
  (page: PageComparisonPageDto): number | null => {
    const read = page.backlinks;
    if (!read || !read.found) return null;
    return key === "backlinks" ? read.backlinks : read.referringDomains;
  };

export function cellTone({
  cmp,
  key,
  slot,
}: {
  cmp: Pick<PageComparisonDto, "pages" | "derived">;
  key: string;
  slot: number;
}): CellTone {
  const tone = ROW_TONE[key];
  if (tone === undefined || tone === "none") return NO_TONE;
  if (key === "backlinks" || key === "referringDomains") {
    return valueTone(cmp.pages.map(backlinkValue(key)), slot, tone);
  }
  const best = cmp.derived.best[key];
  const metric = STANDING_METRICS[key];
  const withValue = metric
    ? cmp.pages.filter((page) => metric.read(page) !== null).length
    : cmp.pages.length;
  return {
    best:
      allowsBest(tone) &&
      best !== undefined &&
      best.includes(slot) &&
      best.length < withValue,
    bad:
      allowsBad(tone) &&
      slot === 0 &&
      cmp.derived.standings[key] === "behind_both",
  };
}


export const BEST_CLASS = "font-medium text-fg";
export const BAD_CLASS = "text-red";

export const toneClass = (tone: CellTone): string =>
  tone.bad ? BAD_CLASS : tone.best ? BEST_CLASS : "";
