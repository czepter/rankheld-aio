import type {
  SerpAiOverviewSection,
  SerpFeatureFlag,
  SerpFeatureItem,
  SerpResultItem,
} from "~~/shared/types/serp-rankings";
import type {
  SerpKeywordDevice,
  SerpKeywordUnit,
} from "~~/shared/utils/serp-keyword-normalize";

/**
 * Provider-agnostic SERP + search-volume interfaces (see docs/superpowers/specs/
 * 2026-07-15-dataforseo-serp-provider-design.md §3). Everything above these
 * interfaces (hypertable writes, UI, alerts) stays vendor-neutral so a second
 * backend (self-scrape) can be swapped in without touching callers.
 *
 * Tracking is standard queue + postback only (decision in the spec, kept by
 * ADR-010). Live (synchronous) calls exist only behind the provider gateway
 * (`server/services/provider`), which caches the answer and writes the cost
 * ledger; they are not part of these interfaces.
 */

export type SerpFetchInput = {
  /** = normalizedKeyword; the technical unit is the fetch target, not a project. */
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: SerpKeywordDevice;
  /** 10 | 20 | 100 — the cost lever. Only 100 when competitor tracking is on. */
  depth: number;
  /** reconciliation tag: `${runCuid}:${serpKeywordId}` */
  tag: string;
  /**
   * Whether DataForSEO should load an asynchronous AI Overview (+$0.0006/task
   * when an AIO is present). Defaults to `true`; multi-read `serp_preview`
   * disables it on reads 2..N whose SERP features are discarded.
   */
  loadAsyncAiOverview?: boolean;
};

export type SerpResult = {
  tag: string;
  items: SerpResultItem[];
  features: SerpFeatureFlag[];
  /** Non-organic feature-block entries with position + owner, see SerpFeatureItem. */
  featureItems: SerpFeatureItem[];
  /** The AI overview's answer; empty when the page has none. */
  aiOverviewSections: SerpAiOverviewSection[];
  resultCount: number;
  /** SERP-level metadata straight off the result row; null/empty when absent. */
  seResultsCount: number | null;
  checkUrl: string | null;
  itemTypes: string[];
  spellCorrection: string | null;
  refinementChips: string[];
  providerTaskId: string | null;
  /** actual DataForSEO charge for this task, in USD; null when the field is absent. */
  cost: number | null;
  /**
   * Technical unit echoed back in the task's `data` block (keyword × location ×
   * language × device). The tag-independent fallback for attributing a task
   * whose reconciliation tag is missing or malformed — matches the unique
   * `serp_keywords` index. Null when `data` lacks keyword/location/language.
   */
  unitKey: SerpKeywordUnit | null;
  /**
   * The day the SERP was actually crawled (YYYY-MM-DD), read from the result
   * row's `datetime`. Used as the `serp_rankings.date` so a recovered/late task
   * lands on its real day instead of the import day. Null when the payload
   * carries no parseable datetime — callers fall back to today.
   */
  measuredDate: string | null;
  /**
   * The depth we asked for, echoed back in the task's `data.depth`. Null when
   * the payload does not carry it (callers fall back to the configured depth).
   */
  depthRequested: number | null;
  /**
   * True when DataForSEO's poisoned-SERP check replaced results with those from
   * Google's Web mode (`from_web` in a `checks` array). The page we stored is
   * the corrected one; this says the first answer was poisoned.
   */
  restoredFromWeb: boolean;
};

export type VolumeFetchInput = {
  keyword: string; // = normalizedKeyword
  locationCode: number;
  languageCode: string;
};

export type VolumeResult = {
  keyword: string;
  locationCode: number | null;
  languageCode: string | null;
  searchVolume: number | null;
  cpc: number | null;
  competitionIndex: number | null;
  /** DataForSEO's LOW|MEDIUM|HIGH label, null if absent. */
  competition: string | null;
  lowTopOfPageBid: number | null;
  highTopOfPageBid: number | null;
  monthlySearches: { year: number; month: number; searchVolume: number }[];
};

/** What DataForSEO answered for one posted SERP task. */
export type SerpTaskPost = {
  /** Null when the task was not accepted (see `rejectedStatusCode`) or came back without an id. */
  providerTaskId: string | null;
  /**
   * The task's own `status_code` when the provider refused this task inside an
   * otherwise successful answer (an empty balance, a bad parameter). A refused
   * task costs nothing and must never be logged, charged or stamped.
   */
  rejectedStatusCode?: number;
  /** The `cost` of the task_post answer, in USD; null when the field is absent. */
  costUsd: number | null;
};

/** One posted search-volume task: a location/language group of keywords. */
export type VolumeTaskPost = {
  providerTaskId: string;
  /** The `cost` of the task_post answer, in USD; null when the field is absent. */
  costUsd: number | null;
  locationCode: number;
  languageCode: string;
  /** The keywords of this task, normalised. */
  keywords: string[];
};

/** A volume group the provider refused inside an otherwise successful answer. */
export type RejectedVolumeGroup = {
  locationCode: number;
  languageCode: string;
  keywords: string[];
  /** The task's own `status_code` (40210 for an empty balance). */
  statusCode: number;
};

export interface SerpProvider {
  /** Standard task_post; returns one entry per input in request order, null where DataForSEO omitted an id for that slot. */
  enqueue(inputs: SerpFetchInput[]): Promise<SerpTaskPost[]>;
  /** Normalize a single postback task result into a SerpResult. */
  parse(payload: unknown): SerpResult;
}

export type VolumeDatasetStatus = {
  /** Whether Google Ads has published the previous calendar month's data yet. */
  actualData: boolean;
  /** YYYY-MM-DD date of the latest Google Ads keyword-data refresh. */
  dateUpdate: string | null;
  lastYear: number | null;
  lastMonth: number | null;
};

export interface KeywordVolumeProvider {
  enqueueVolume(inputs: VolumeFetchInput[]): Promise<VolumeTaskPost[]>;
  parseVolume(payload: unknown): VolumeResult[];
  /** Free status endpoint reporting when Google Ads last refreshed monthly volumes. */
  fetchVolumeStatus?(): Promise<VolumeDatasetStatus>;
}
