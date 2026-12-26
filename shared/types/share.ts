/**
 * Public share links: the owner's list of links and, per view, the one payload
 * `GET /api/share/:token` answers with. Every payload type is an allow-list:
 * what is not named here never leaves the server.
 */
import type { DaySpan } from "../utils/day-span";
import type {
  SerpFeatureFlag,
  SerpGapReason,
  SerpRankBuckets,
} from "./serp-rankings";
import type { SerpKeywordDevice } from "../utils/serp-keyword-normalize";

export const SHARE_VIEWS = [
  "serp_keyword",
  "serp_group",
  "serp_overview",
  "project",
] as const;
export type ShareView = (typeof SHARE_VIEWS)[number];

/** What a project link can show, in the order of its tabs. */
export const SHARE_AREAS = [
  "search_performance",
  "serp_tracking",
  "onpage",
] as const;
export type ShareArea = (typeof SHARE_AREAS)[number];

export const SHARE_PERIOD_DAYS = [28, 90, 365] as const;
export type SharePeriodDays = (typeof SHARE_PERIOD_DAYS)[number];

export const SHARE_EXPIRY_DAYS = [7, 30, 90, 365] as const;
export type ShareExpiryDays = (typeof SHARE_EXPIRY_DAYS)[number];

export const SHARE_LOCALES = ["de", "en"] as const;
export type ShareLocale = (typeof SHARE_LOCALES)[number];

/** Links a project may have open at once. */
export const SHARE_OPEN_LINK_LIMIT = 50;
/** Ended (revoked or expired) links the owner's list still shows. */
export const SHARE_ENDED_LIST_LIMIT = 20;

export type ShareLinkStatus = "active" | "expired" | "revoked";

/** One link in the owner's list. Never carries the token or its hash. */
export type ShareLink = {
  cuid: string;
  view: ShareView;
  /** The shared areas of a project link, in tab order; null for other views. */
  areas: ShareArea[] | null;
  /** Keyword text or group name; null for the overview and a project link. */
  targetLabel: string | null;
  /** The target's id as the app's own page URL uses it; null without one. */
  targetId: string | null;
  periodDays: SharePeriodDays;
  locale: ShareLocale;
  status: ShareLinkStatus;
  createdAt: string;
  expiresAt: string | null;
  lastAccessedAt: string | null;
};

export type ShareLinkListResponse = { links: ShareLink[] };

export type CreateShareLinkRequest = {
  view: ShareView;
  /** Tracked keyword or keyword group; left out for the overview and a project. */
  targetId?: string;
  /** Required for a project link (at least one), refused for other views. */
  areas?: ShareArea[];
  periodDays: SharePeriodDays;
  expiresInDays: ShareExpiryDays | null;
  locale: ShareLocale;
};

export type CreateShareLinkResponse = {
  link: ShareLink;
  /** The only time the address is available: only the token's hash is stored. */
  url: string;
};

export type RevokeShareLinkResponse = { link: ShareLink };

export type ShareResultRow = {
  position: number;
  title: string;
  url: string;
  isOwn: boolean;
};

export type ShareFeature = {
  flag: SerpFeatureFlag;
  /** The shared domain stands in the block; null when the row does not say. */
  owned: boolean | null;
  /** The own place, as the keyword page states it; null when unknown. */
  rank: number | null;
};

export type ShareKeywordData = {
  keyword: string;
  /** Location name; null when the location is not known by name. */
  location: string | null;
  language: string;
  device: SerpKeywordDevice;
  /** Current position; null when not found or not yet measured. */
  position: number | null;
  /** Between the last two ranked days of the period; positive is better. */
  change: number | null;
  /** Best position within the period. */
  bestPosition: number | null;
  rankingUrl: string | null;
  lastMeasuredOn: string | null;
  /**
   * The latest list does not count as measured (it ended before the
   * measurement depth and before Platz 30, or has a hole) and the own page is
   * not in it: the position is unknown, not lost (RANKH-115, RANKH-169).
   * `position` is null.
   */
  positionUnknown: boolean;
  /** Depth the latest list was checked to; null when not recorded. */
  checkedDepth: number | null;
  /** The depth this project measures at: "not in the top {measurementDepth}". */
  measurementDepth: number;
  /**
   * One point per measured day of the period, oldest first. `unknown`: that
   * day's list ended early without the own page; `position` is null then.
   */
  history: {
    date: string;
    position: number | null;
    unknown: boolean;
    checkedDepth: number | null;
  }[];
  /** SERP features on the latest result page. */
  features: ShareFeature[];
  /** Rows of the latest result page. */
  results: ShareResultRow[];
};

export type ShareGroupRow = {
  keyword: string;
  location: string | null;
  device: SerpKeywordDevice;
  position: number | null;
  /** See `ShareKeywordData.positionUnknown`. */
  positionUnknown: boolean;
  checkedDepth: number | null;
  change: number | null;
  rankingUrl: string | null;
  lastMeasuredOn: string | null;
};

export type ShareGroupData = {
  name: string;
  /** The depth this project measures at. */
  measurementDepth: number;
  summary: {
    keywordCount: number;
    averagePosition: number | null;
    top3: number;
    top10: number;
    top20: number;
    top100: number;
  };
  rows: ShareGroupRow[];
};

export type ShareMover = {
  keyword: string;
  position: number | null;
  /**
   * Places gained (positive) or lost. Null when the keyword left or entered
   * the list (`crossed`): no difference is made up for it (RANKH-148).
   */
  change: number | null;
  /**
   * The keyword left or entered the complete list, compared up to `depth`,
   * the depth both measurements cover: "4 → 30+". Missing in payloads built
   * before RANKH-148, which only ever hold a `change`.
   */
  crossed?: { kind: "entered" | "left"; depth: number } | null;
  /** The measured day (ISO) `position` and `change` come from. */
  measuredOn: string;
};

export type ShareOverviewData = {
  /** The depth this project measures at: "not in the top {measurementDepth}". */
  measurementDepth: number;
  /**
   * The newest day of the period on which every own position is known. Counts,
   * distribution and competitors speak for it; null without one.
   */
  asOf: string | null;
  trend: {
    date: string;
    visibility: number | null;
    averagePosition: number | null;
  }[];
  /**
   * Why a `trend` figure is null, per metric (RANKH-160): kinds, counts,
   * depths and days only, never a keyword. Absent without such a day.
   */
  trendGaps?: {
    date: string;
    visibility: SerpGapReason[];
    averagePosition: SerpGapReason[];
  }[];
  /**
   * Current minus the period of equal length directly before; a negative
   * position is the better one. Null without a usable measurement there.
   */
  changes: {
    visibility: number | null;
    averagePosition: number | null;
    top3: number | null;
    top10: number | null;
  };
  distribution: {
    /** Null when the period holds no measurement. */
    current: SerpRankBuckets | null;
    /**
     * Only keywords measured then. Null when the previous period holds no
     * measurement.
     */
    previous: SerpRankBuckets | null;
    /**
     * How far the shallowest list of the two days was checked, at most
     * `measurementDepth`: the "not in the top" row names it (RANKH-169).
     */
    checkedDepth?: number;
  };
  /**
   * As of `asOf`, with the keywords measured then. Without such a day the
   * three counts are null.
   */
  counts: {
    keywordCount: number;
    top3: number | null;
    top10: number | null;
  };
  winners: ShareMover[];
  losers: ShareMover[];
  /** The measured days of the listed rows; null for an empty list. */
  winnersAsOf: DaySpan | null;
  losersAsOf: DaySpan | null;
  /** A null visibility is unknown on `asOf`. */
  competitors: { domain: string; isOwn: boolean; visibility: number | null }[];
};

/**
 * `value` is what the tile shows. `compared` and `previous` are the current and
 * the earlier figure over the same sources, unrounded; a change is derived from
 * these two only, and either of them null means there is none.
 */
export type ShareFigure = {
  value: number | null;
  compared: number | null;
  previous: number | null;
};

export type ShareSearchPerformanceData = {
  /** Empty when nothing is connected. */
  sources: ("google" | "bing")[];
  clicks: ShareFigure;
  impressions: ShareFigure;
  /** 0..1 */
  ctr: ShareFigure;
  position: ShareFigure;
  /** Clicks per day, oldest first. */
  days: { date: string; google: number; bing: number }[];
  /**
   * Sources the figures' changes rest on; empty without a comparison. Google
   * alone while Bing's history does not reach over the previous period.
   */
  comparedSources: ("google" | "bing")[];
  /** Top 10 by clicks. */
  queries: {
    query: string;
    clicks: number;
    /** As `ShareFigure`'s `compared` and `previous`. */
    comparedClicks: number | null;
    previousClicks: number | null;
    position: number | null;
  }[];
  /** Top 5 by clicks; the path is relative to the project domain. */
  pages: { path: string; clicks: number; impressions: number }[];
  /** The app's "Klicks nach Position" buckets. */
  positions: { key: string; clicks: number }[];
  /** First day `positions` cover, only when later than the period's start. */
  positionsFrom: string | null;
};

export type ShareOnpageData = {
  pagesLive: ShareFigure;
  httpErrors: ShareFigure;
  cwvGoodPct: ShareFigure;
  sitemapCoveragePct: ShareFigure;
  lighthouse: {
    measuredOn: string;
    device: "mobile" | "desktop";
    performance: number | null;
    accessibility: number | null;
    bestPractices: number | null;
    seo: number | null;
  } | null;
  status: {
    date: string;
    http3xx: number;
    http4xx: number;
    http5xx: number;
  }[];
  cwv: { date: string; goodPct: number }[];
  /** Day of the earlier rollup that the figures' `previous` comes from. */
  comparedOn: string | null;
  /** `key` is a problem type of the app's on-page section. */
  problems: { key: string; pages: number }[];
  sitemaps: {
    path: string;
    urls: number;
    readOn: string | null;
    state: "ok" | "warning" | "error";
  }[];
};

/** A project link answers one area per request. */
export type ShareProjectData = {
  /** Every shared area, in tab order. */
  areas: ShareArea[];
} & (
  | { area: "search_performance"; search: ShareSearchPerformanceData }
  | { area: "serp_tracking"; serp: ShareOverviewData }
  | { area: "onpage"; onpage: ShareOnpageData }
);

type ShareEnvelope<V extends ShareView, D> = {
  view: V;
  projectDomain: string;
  periodDays: SharePeriodDays;
  /** First and last day of the period, `YYYY-MM-DD`, UTC. */
  from: string;
  to: string;
  /** Newest measurement behind the data, ISO; null without any. */
  updatedAt: string | null;
  locale: ShareLocale;
  data: D;
};

export type SharePayload =
  | ShareEnvelope<"serp_keyword", ShareKeywordData>
  | ShareEnvelope<"serp_group", ShareGroupData>
  | ShareEnvelope<"serp_overview", ShareOverviewData>
  | ShareEnvelope<"project", ShareProjectData>;
