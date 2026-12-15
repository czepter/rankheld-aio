/* "Größte Abstände": titles, values and anchors of the gap rows. */
import type {
  ComparisonGap,
  FindingValue,
  MatchLevel,
  ScoreAreaKey,
} from "~~/shared/types/page-comparison";

import { formatCount } from "./detail-format";
import { formatSeconds } from "./lighthouse";
import {
  DASH,
  formatCls,
  formatDensity,
  formatMs,
  formatPaa,
  formatTtfb,
} from "./page-comparison-format";
import type { Translate } from "./page-comparison-columns";

const NS = "pageComparison.";

/** Gap titles that have a text of their own. */
const OWN_TITLE = new Set([
  "wordCount",
  "sections",
  "paaHeadings",
  "authorDate",
  "lcp",
  "keywordInSubheadings",
  "order",
  "quality",
  "internalInContent",
  "titleLength",
  "imprint",
  "contact",
  "structuredData",
  "h1",
]);

/** The row label of the same finding in its section. */
const ROW_LABEL: Record<string, string> = {
  keywordInH1: "content.inH1",
  keywordEarly: "content.first100",
  keywordDensity: "content.density",
  images: "content.imagesNoAlt",
  questions: "content.questions",
  listsTables: "content.listsTables",
  videos: "content.videos",
  titleKeyword: "search.titleKeyword",
  metaDescription: "search.description",
  urlKeyword: "search.urlKeyword",
  indexable: "search.indexable",
  performance: "lighthouse.performance",
  cls: "lighthouse.cls",
  tbt: "lighthouse.tbt",
  ttfb: "lighthouse.ttfb",
  about: "trust.about",
  reviews: "trust.reviews",
  sources: "trust.sources",
  internalLinks: "links.internal",
  externalLinks: "links.external",
};

/** The i18n key of a gap's title. */
export function gapTitleKey(key: string): string {
  if (OWN_TITLE.has(key)) return `${NS}gaps.title.${key}`;
  return `${NS}${ROW_LABEL[key] ?? `gaps.title.${key}`}`;
}

const ANCHOR: Record<ScoreAreaKey, string> = {
  content: "inhalt",
  search: "suchergebnis",
  headings: "ueberschriften",
  lighthouse: "lighthouse",
  trust: "vertrauen",
  links: "links",
};

/** The id of the section an area's gaps point to. */
export const gapAnchor = (area: ScoreAreaKey): string => ANCHOR[area];

export const gapAreaTitleKey = (area: ScoreAreaKey): string =>
  `${NS}sections.${area}`;

const MATCH_LEVELS = new Set<string>(["exact", "all_words", "partial", "none"]);
const AUTHOR_DATE: Record<string, string> = {
  both: "both",
  author_only: "authorOnly",
  date_only: "dateOnly",
  none: "neither",
};

export function formatGapValue(
  key: string,
  value: FindingValue | undefined,
  t: Translate,
  locale = "de",
): string {
  if (value === null || value === undefined) return DASH;
  if (typeof value === "object") return formatPaa(value, t);
  if (typeof value === "boolean") return t(`${NS}${value ? "yes" : "no"}`);
  if (typeof value === "string") {
    if (key === "authorDate" && AUTHOR_DATE[value]) {
      return t(`${NS}gaps.value.${AUTHOR_DATE[value]}`);
    }
    if (MATCH_LEVELS.has(value)) {
      return t(`${NS}match.${value as MatchLevel}`);
    }
    return value;
  }
  switch (key) {
    case "lcp":
      return formatSeconds(value);
    case "cls":
      return formatCls(value, locale);
    case "tbt":
      return formatMs(value, locale);
    case "ttfb":
      return formatTtfb(value);
    case "keywordDensity":
      return formatDensity(value, locale);
    case "metaDescription":
      return value === 0
        ? t(`${NS}none.feminine`)
        : t(`${NS}search.chars`, { n: formatCount(value, locale) });
    case "titleLength":
      return t(`${NS}search.chars`, { n: formatCount(value, locale) });
    default:
      return formatCount(value, locale);
  }
}

/** The note a gap becomes: "Wörter im Hauptinhalt: 410 gegen 1.200 und 980". */
export function measureNoteText(
  gap: Pick<ComparisonGap, "key" | "values">,
  t: Translate,
  locale = "de",
): string {
  const [own, ...rivals] = gap.values;
  return t(`${NS}gaps.measureNote`, {
    finding: t(gapTitleKey(gap.key)),
    own: formatGapValue(gap.key, own, t, locale),
    rivals: rivals
      .map((value) => formatGapValue(gap.key, value, t, locale))
      .join(` ${t(`${NS}gaps.and`)} `),
  });
}

/** The own value is red when it is worse than every rival's. */
export const isOwnBad = (gap: Pick<ComparisonGap, "ownWorseThanBoth">) =>
  gap.ownWorseThanBoth;
