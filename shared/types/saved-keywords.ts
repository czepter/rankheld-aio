import type { CostEstimate, ShownAmounts } from "../utils/cost-estimate";
import type { SearchIntent } from "../utils/search-intent";

/**
 * Where a saved keyword came from. `domain` is written by domain research
 * (RANKH-52), `competitor` by the keyword gap (RANKH-53).
 */
export const SAVED_KEYWORD_SOURCES = [
  "research",
  "import",
  "manual",
  "domain",
  "competitor",
] as const;
export type SavedKeywordSource = (typeof SAVED_KEYWORD_SOURCES)[number];

export type KeywordTagDto = {
  id: number;
  name: string;
  /** 1 to 8, mapped to design tokens in one place. */
  color: number;
};

/** A tag of the project's one tag set, with how many keywords carry it. */
export type KeywordTagUsageDto = KeywordTagDto & {
  /** Saved keywords carrying the tag. */
  savedCount: number;
  /** Tracked keywords carrying the tag; 0 until RANKH-47's tracked tags exist. */
  trackedCount: number;
};

/** A tag in a request: an existing id, or a name (created when it is missing). */
export type TagInput = number | string;

export type SavedKeywordDto = {
  id: number;
  keyword: string;
  locationCode: number;
  languageCode: string;
  source: SavedKeywordSource;
  volume: number | null;
  cpc: number | null;
  /** 0 to 1. */
  competition: number | null;
  /** 0 to 100. */
  difficulty: number | null;
  intent: SearchIntent | null;
  /** Where difficulty and intent come from when the market is a city. */
  nationalLocationCode: number | null;
  tags: KeywordTagDto[];
  /** When the metrics were fetched; null while the keyword has none. */
  metricsFetchedAt: string | null;
  /** The project tracks this keyword in this market (any device). */
  isTracked: boolean;
  createdAt: string;
  updatedAt: string;
};

export const SAVED_KEYWORD_SORT_KEYS = [
  "created",
  "keyword",
  "volume",
  "cpc",
  "competition",
  "difficulty",
  "updated",
] as const;
export type SavedKeywordSortKey = (typeof SAVED_KEYWORD_SORT_KEYS)[number];

export type SavedKeywordFilter = {
  q?: string;
  /** The keyword contains every one of these terms. */
  include?: string[];
  /** The keyword contains none of these terms. */
  exclude?: string[];
  volumeMin?: number;
  volumeMax?: number;
  cpcMin?: number;
  cpcMax?: number;
  difficultyMin?: number;
  difficultyMax?: number;
  /** Tag ids, match any. */
  tag?: number[];
  location?: number[];
  /** Keywords without any tag. */
  untagged?: boolean;
};

export type SavedKeywordListQuery = SavedKeywordFilter & {
  sort?: SavedKeywordSortKey;
  dir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type SavedKeywordList = {
  items: SavedKeywordDto[];
  /** Rows matching the filter. */
  total: number;
  page: number;
  pageSize: number;
  /** All saved keywords of the project. */
  count: number;
  /** Saved keywords of the project without a tag. */
  untagged: number;
  /** The location codes the project has saved keywords in. */
  locations: number[];
  /** The project's limit (`research.maxSavedKeywordsPerProject`). */
  limit: number;
};

export type SaveKeywordsResult = {
  created: number;
  updated: number;
  /** Keywords saved without metrics: manual add, or the cached result had expired. */
  withoutMetrics: number;
};

export type BulkResult = { affected: number };

/** Why an import row was not written. `new` rows are written. */
export const IMPORT_ROW_STATUSES = [
  "new",
  "existing",
  "duplicate",
  "invalid",
  "over_limit",
] as const;
export type ImportRowStatus = (typeof IMPORT_ROW_STATUSES)[number];

export type ImportRowReason =
  | "empty"
  | "too_long"
  | "invalid_characters"
  | "repeated_in_input"
  | "already_saved"
  | "over_limit";

export type ImportRow = {
  /** 1-based row of the input, counted after the header. */
  row: number;
  keyword: string;
  status: ImportRowStatus;
  reason: ImportRowReason | null;
};

export type ImportCounts = Record<ImportRowStatus, number>;

export type ImportTagPlan = {
  id: number | null;
  name: string;
  /** The tag does not exist yet; the import creates it. */
  willBeCreated: boolean;
} | null;

export type ImportPreview = {
  counts: ImportCounts;
  /** Every row that is not `new`, in input order. */
  rows: ImportRow[];
  headerSkipped: boolean;
  market: { locationCode: number; languageCode: string };
  tag: ImportTagPlan;
  /** Remaining capacity before the import. */
  remaining: number;
  limit: number;
  /** The first 20 new rows, so the user sees what would be imported. */
  newSample: { row: number; keyword: string }[];
  /**
   * Existing keywords that already carry 20 tags: the import leaves the tag
   * off them (the rest is imported).
   */
  tagLinksSkipped: number;
  /** What "fetch metrics now" would cost for the new rows. */
  estimate: ShownAmounts<CostEstimate & { keywords: number }>;
};

export type ImportResult = {
  counts: ImportCounts;
  rows: ImportRow[];
  headerSkipped: boolean;
  /** The metric refresh started for the imported rows, when asked for. */
  refresh: { cuid: string } | null;
  /**
   * Why no refresh started although one was asked for: another refresh runs
   * (`refresh_open`), or there was nothing to fetch (`nothing_to_fetch`).
   */
  refreshSkipped: "refresh_open" | "nothing_to_fetch" | null;
  /** Existing keywords at 20 tags that did not get the tag. */
  tagLinksSkipped: number;
};

export type RefreshTarget = "saved" | "tracked";
export type RefreshScope = "selection" | "all";

export type RefreshInput = {
  target: RefreshTarget;
  scope: RefreshScope;
  /** Ids of saved keywords or trackings, for the selection. */
  ids?: number[];
};

export type RefreshEstimate = CostEstimate & {
  /** Keywords the refresh would fetch. */
  keywords: number;
  /** Keywords left out because their metrics are younger than 24 hours. */
  skippedFresh: number;
  /** Keywords in a market the data provider list does not know. */
  unsupported: number;
  /** Provider batches (one per 700 keywords of a market). */
  batches: number;
  /**
   * A call of the refresh timed out and may still be billed: it is refused for
   * a few minutes (`provider_timeout`), whatever the estimate shows.
   */
  blocked?: boolean;
};

export const REFRESH_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
] as const;
export type RefreshStatus = (typeof REFRESH_STATUSES)[number];

export type RefreshRunDto = {
  cuid: string;
  target: RefreshTarget;
  status: RefreshStatus;
  /** Keywords the run fetches. */
  total: number;
  done: number;
  failed: number;
  skippedFresh: number;
  /** Set when the run stopped early, for example `spend_limit_reached`. */
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type StartRefreshResult =
  | { started: true; run: RefreshRunDto; skippedFresh: number }
  | { started: false; run: null; skippedFresh: number };
