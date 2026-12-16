import type { SerpKeywordDevice } from "../utils/serp-keyword-normalize";
import type { LighthouseDevice } from "./lighthouse";

export const PAGE_COMPARISON_SIGNALS_SCHEMA = 1;
export const MAX_COMPARISON_RIVALS = 2;
export const COMPARISON_SLOTS = [0, 1, 2] as const;

export type PageComparisonStatus = "running" | "done" | "partial" | "failed";
export type ComparisonPageStatus =
  "queued" | "fetching" | "lighthouse" | "done" | "blocked" | "failed";
export type ComparisonPageRole = "own" | "rival";
export type MatchLevel = "exact" | "all_words" | "partial" | "none";

export type ComparisonBlockedReason =
  | "http_401"
  | "http_403"
  | "http_429"
  | "http_451"
  | "url_refused"
  | "bot_challenge";
export type ComparisonFailedReason =
  | "http_3xx"
  | "http_404"
  | "http_4xx"
  | "http_5xx"
  | "timeout"
  | "network"
  | "not_html"
  | "empty_page"
  | "redirect_loop"
  | "deadline"
  | "internal";
export type ComparisonPageReason =
  ComparisonBlockedReason | ComparisonFailedReason;

/* ---- SERP facts pinned at creation ---- */
export type ComparisonSerpContext = {
  date: string; // SERP day used, YYYY-MM-DD
  depth: number; // items stored that day (<= 20 normally)
  paaQuestions: string[]; // people_also_ask questions of that day, trimmed, de-duplicated
  features: string[]; // SerpFeatureFlag[] of that day
  aiOverviewUrls: string[]; // sourceUrls of ai_overview_sections + ai_overview feature_items urls
  featuredSnippetUrl: string | null;
};
export type ComparisonSerpPage = {
  rank: number | null; // organic rank on that day, null = not in the stored list
  title: string | null; // the SERP row's title for this URL
  description: string | null; // SERP snippet description
  citedInAiOverview: boolean;
  isFeaturedSnippet: boolean;
};

/* ---- Signals read from the page (jsonb `signals`) ---- */
export type TermCount = [term: string, count: number];
export type ComparisonHeading = { level: 1 | 2 | 3; text: string };
/** Encoding rule inside this type: the whole `signals` object is null when a page was not read, so nested values never use null for
 *  "absent". Absent text is "", absent dates are "", a missing H1 gives keywordInH1 "none" (headings.h1 = 0 says why), a missing
 *  title gives titleMatch "none". The one documented exception is reviews.ratingValue: null together with count 0. */
export type PageComparisonSignals = {
  schema: typeof PAGE_COMPARISON_SIGNALS_SCHEMA;
  mainContentVersion: number; // main-content.ts EXTRACTION_VERSION when read
  transport: {
    httpStatus: number | null;
    finalUrl: string;
    redirectCount: number;
    contentType: string | null;
    contentBytes: number | null;
    truncated: boolean;
    rendered: boolean;
    responseTimeMs: number | null;
  };
  search: {
    title: string;
    titleLength: number /* code points, not UTF-16 units */;
    titleMatch: MatchLevel;
    metaDescription: string;
    metaDescriptionLength: number /* code points */;
    urlMatch: MatchLevel;
    canonical: string; // "" = none
    indexable: boolean;
    notIndexableReasons: (
      "http_status" | "noindex_meta" | "noindex_header" | "canonical_elsewhere"
    )[];
  };
  content: {
    mainWordCount: number;
    keywordHits: number;
    keywordDensity: number; // density = hits * keyword words / mainWordCount, 0..1, 4 decimals
    keywordInH1: MatchLevel; // "none" = no H1 or no match; read from the WHOLE document (base.h1Texts)
    keywordInFirst100Words: boolean;
    images: number;
    imagesMissingAlt: number;
    videos: number;
    lists: number;
    tables: number;
    questionsAnswered: number;
    paa: {
      total: number;
      matched: number;
      questions: { question: string; heading: string | null }[];
    };
  };
  headings: {
    h1: number; // whole document (base.h1Count); header/hero H1s outside <main> are frame to main-content.ts and must still count
    h2: number;
    h3: number; // content headings only (extra fields, never used for H1)
    keywordInSubheadings: MatchLevel; // best matchLevel over content H2/H3, computed at extract time so computeScore needs no keyword
    outline: ComparisonHeading[]; // base.headingOutline (whole page, H1..H3, max 100)
  };
  terms: {
    wordTotal: number;
    words: TermCount[];
    pairs: TermCount[]; // every term with count >= 2, up to TERM_HARD_LIMIT (2000) each, count desc then term asc (code-unit order)
    wordsCutoff: number;
    pairsCutoff: number; // 2 when nothing was cut; else lowest kept count + 1. "Not in the list" means count < cutoff, never 0.
  };
  trust: {
    authorName: string;
    authorPageLinked: boolean; // "" = none
    datePublished: string;
    dateModified: string; // ISO 8601, "" = none
    aboutLinked: boolean;
    imprintLinked: boolean;
    contactLinked: boolean;
    reviews: { count: number; ratingValue: number | null }; // count 0 = read, none found (ratingValue null: the one exception to the "" rule)
    structuredDataTypes: string[];
    externalSources: number; // external, non-social links in main content
  };
  links: { internal: number; external: number; internalInContent: number };
};

/* ---- Lighthouse (jsonb `lighthouse`) ---- */
export type LighthouseRunValues = {
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null; // 0..100
  lcpSeconds: number | null;
  cls: number | null;
  tbtMs: number | null;
  ttfbMs: number | null;
  fcpSeconds: number | null;
  speedIndexMs: number | null;
  totalByteWeight: number | null;
  requestCount: number | null;
};
export type ComparisonLighthouse = {
  device: LighthouseDevice;
  runsRequested: number;
  runsOk: number;
  median: LighthouseRunValues | null;
  runs: (LighthouseRunValues & { durationMs: number })[];
  lighthouseVersion: string | null;
  error:
    | "browserless_not_configured"
    | "timeout"
    | "lighthouse_failed"
    | "no_metrics"
    | "deadline"
    | null;
  measuredAt: string;
};

/* ---- Score (jsonb `score`) ---- */
export const SCORE_AREA_KEYS = [
  "content",
  "search",
  "headings",
  "lighthouse",
  "trust",
  "links",
] as const;
export type ScoreAreaKey = (typeof SCORE_AREA_KEYS)[number];
export type ScoreCheck = { id: string; points: number; max: number };
export type ScoreArea = {
  key: ScoreAreaKey;
  points: number | null;
  max: number;
  checks: ScoreCheck[];
};
export type PageComparisonScore = {
  version: number;
  total: number; // 0..100 = round(rawPoints / max * 100); comparable between pages whose areas differ
  rawPoints: number;
  max: number; // max < 100 when an area is null (85 without Lighthouse)
  complete: boolean;
  areas: ScoreArea[];
};

/* ---- Standing ---- */
export type Standing = "behind_both" | "between" | "level" | "ahead";

/* ---- DTOs ---- */
export type FindingValue =
  number | string | boolean | null | { matched: number; total: number };
export type BacklinkReadDto = {
  referringDomains: number | null;
  backlinks: number | null;
  referringPages: number | null;
  rank: number | null;
  spamScore: number | null;
  found: boolean;
  fetchedAt: string;
  cached: boolean;
  costUsd: number | null /* null when amounts are hidden */;
  readCount: number;
};
export type PageComparisonPageDto = {
  id: string;
  slot: 0 | 1 | 2;
  role: ComparisonPageRole;
  url: string;
  finalUrl: string | null;
  domain: string;
  path: string;
  status: ComparisonPageStatus;
  statusReason: ComparisonPageReason | null;
  httpStatus: number | null;
  rendered: boolean;
  lighthouseRunsDone: number;
  lighthouseRunsTotal: number; // per-page progress while `lighthouse`
  serp: ComparisonSerpPage | null;
  signals: PageComparisonSignals | null;
  lighthouse: ComparisonLighthouse | null;
  score: PageComparisonScore | null;
  backlinks: BacklinkReadDto | null;
  versions: { extraction: number; score: number };
};
export type ComparisonGap = {
  key: string;
  area: ScoreAreaKey;
  pointsLost: number;
  ownPoints: number;
  bestRivalPoints: number;
  ownWorseThanBoth: boolean;
  values: FindingValue[]; /* per slot */
};
export type MissingSection = { text: string; rivalSlots: (1 | 2)[] };
export type MissingTerm = {
  term: string;
  ownPer1000: number;
  rivalPer1000: (number | null)[];
  rivalCounts: (number | null)[];
};
/** counts[i]: null = page not read; a number = count in that page's list; `belowCutoff[i]` true = not in the list, real count < that list's cutoff. */
export type TermRowDto = {
  term: string;
  counts: (number | null)[];
  per1000: (number | null)[];
  belowCutoff: boolean[];
  missingForOwn: boolean;
};
export type PageComparisonDerived = {
  scoreStanding: Standing | null;
  standings: Record<string, Standing | null>; // keys = STANDING_METRIC_KEYS (shared/utils/page-comparison-standing.ts)
  best: Record<string, number[]>; // per standing metric: the slots holding the best value (ties: all), [] when no value
  leadCounts: Record<ScoreAreaKey, number[]>; // per area, per slot: number of that area's standing metrics where the slot is best ("Vorn bei")
  gaps: ComparisonGap[]; // top 5
  missingSections: MissingSection[]; // top 12
  missingTerms: { words: MissingTerm[]; pairs: MissingTerm[] }; // top 20 each; total count = missingTermCounts (the board's "6 Begriffe fehlen" and the "Fehlen bei dir" filter use the same rule, see missing-terms.ts)
  missingTermCounts: { words: number; pairs: number };
  terms: {
    words: TermRowDto[];
    pairs: TermRowDto[];
    totalTerms: { words: number; pairs: number };
  }; // rows capped at 100 by default; totalTerms is the size of the union, the full list is read with ?termLimit=all
};
export type PageComparisonDto = {
  id: string;
  trackedKeywordId: string;
  keyword: string;
  device: SerpKeywordDevice;
  locationCode: number;
  languageCode: string;
  status: PageComparisonStatus;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  serpDate: string | null;
  serp: Pick<ComparisonSerpContext, "paaQuestions" | "features"> | null;
  progress: { total: number; finished: number }; // pages in done|blocked|failed
  scoreVersion: number;
  extractionVersion: number;
  pages: PageComparisonPageDto[]; // slot ascending, 2 or 3 entries
  derived: PageComparisonDerived;
};
export type PageComparisonListItemDto = {
  id: string;
  createdAt: string;
  finishedAt: string | null;
  status: PageComparisonStatus;
  scoreVersion: number;
  pages: {
    slot: 0 | 1 | 2;
    role: ComparisonPageRole;
    url: string;
    domain: string;
    rank: number | null;
    status: ComparisonPageStatus;
    scoreTotal: number | null;
  }[];
};

/* ---- Candidates ---- */
export type ComparisonOwnOption = {
  url: string;
  source: "ranking" | "duplicate" | "target";
  rank: number | null;
  title: string | null;
  isTarget: boolean; /* url is the keyword's target page */
};
/** Weekly rank history for the board's "Position" chart: last 3 months, one point per ISO week (last stored rank of the week). */
export type ComparisonPositionHistoryDto = {
  weeks: string[] /* Monday dates */;
  series: { slot: 0 | 1 | 2; ranks: (number | null)[] }[];
};
export type ComparisonSerpCandidate = {
  rank: number;
  url: string;
  domain: string;
  title: string;
  description: string | null;
  tracked: { label: string | null } | null;
  directory: boolean;
  aggregator: boolean;
  own: boolean;
  preselected: boolean;
};
export type ComparisonCandidatesDto = {
  keyword: string;
  device: SerpKeywordDevice;
  serpDate: string | null;
  own: { options: ComparisonOwnOption[]; defaultUrl: string | null };
  serp: ComparisonSerpCandidate[]; // top 20, rank ascending
  maxRivals: typeof MAX_COMPARISON_RIVALS;
  dailyCap: { used: number; max: number };
  queueBusy: boolean; // instance-wide queue bound reached, create would answer 503 queue_busy
  running: { id: string } | null;
};
