/**
 * Public share links: the owner's list of links and, per view, the one payload
 * `GET /api/share/:token` answers with. Every payload type is an allow-list:
 * what is not named here never leaves the server.
 */
import type { SerpFeatureFlag, SerpRankBuckets } from "./serp-rankings";
import type { SerpKeywordDevice } from "../utils/serp-keyword-normalize";

export const SHARE_VIEWS = [
  "serp_keyword",
  "serp_group",
  "serp_overview",
] as const;
export type ShareView = (typeof SHARE_VIEWS)[number];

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
  /** Keyword text or group name; null for the overview. */
  targetLabel: string | null;
  /** The target's id as the app's own page URL uses it; null for the overview. */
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
  /** Tracked keyword or keyword group; left out for the overview. */
  targetId?: string;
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
  domain: string;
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
  /** One point per measured day of the period, oldest first. */
  history: { date: string; position: number | null }[];
  /** SERP features on the latest result page. */
  features: ShareFeature[];
  /** Rows of the latest result page. */
  results: ShareResultRow[];
  /** Tracked competitors that stand on that result page, by domain only. */
  competitors: { domain: string; position: number }[];
};

export type ShareGroupRow = {
  keyword: string;
  location: string | null;
  device: SerpKeywordDevice;
  position: number | null;
  change: number | null;
  rankingUrl: string | null;
  lastMeasuredOn: string | null;
};

export type ShareGroupData = {
  name: string;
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
  change: number;
};

export type ShareOverviewData = {
  trend: {
    date: string;
    visibility: number | null;
    averagePosition: number | null;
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
  };
  /**
   * As of the newest day on which every result is known, with the keywords
   * measured then. Without such a day the three counts are null.
   */
  counts: {
    keywordCount: number;
    rankingCount: number | null;
    top3: number | null;
    top10: number | null;
  };
  winners: ShareMover[];
  losers: ShareMover[];
  competitors: { domain: string; isOwn: boolean; visibility: number }[];
};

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
  | ShareEnvelope<"serp_overview", ShareOverviewData>;
