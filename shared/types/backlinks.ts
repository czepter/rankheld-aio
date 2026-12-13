import type {
  BacklinkArchiveInterval,
  BacklinkSnapshotSource,
} from "../utils/backlink-archive";
import type {
  BacklinkFigureKey,
  BacklinkUnavailableReason,
} from "../utils/backlink-figures";
import type { CostEstimate } from "../utils/cost-estimate";
import type { ResearchScope } from "../utils/research-target";

/** What a backlink request looks at. */
export type BacklinkTargetInput = {
  target: string;
  scope?: ResearchScope;
};

export type BacklinkTargetSummary = {
  host: string;
  path: string;
  scope: ResearchScope;
  display: string;
};

export type BacklinkEstimateKind = "summary" | "history" | "archive";

/**
 * Amounts of a result. `costUsd` is what the project was charged for this
 * answer, billed failures of the same run included; null when the instance
 * hides amounts from owners (`spend.ownersSeeAmounts`).
 */
export type BacklinkSummaryResult = {
  target: BacklinkTargetSummary;
  figures: Record<BacklinkFigureKey, number | null>;
  unavailable: { key: BacklinkFigureKey; reason: BacklinkUnavailableReason }[];
  /** The request carried the spam filter (links with a high score were asked to be left out). Which figures that changes is not confirmed. */
  spamFiltered: boolean;
  /** False when the provider knows no links for the target: no figures then. */
  hasData: boolean;
  isOwnDomain: boolean;
  /** Today's archive row was written or kept from this answer (own domain, `subdomains`, switch on all). */
  snapshot: BacklinkSnapshotSource | null;
  costUsd: number | null;
  cached: boolean;
  fetchedAt: string;
  /** The figures are past their cache time: loading them again pays again. */
  stale: boolean;
  searchCuid: string | null;
};

export type BacklinkHistoryPoint = {
  /** `YYYY-MM`. */
  month: string;
  /** `YYYY-MM-DD`: the provider's own date of the point (the end of the month in practice). */
  date: string;
  backlinks: number | null;
  referringDomains: number | null;
  newBacklinks: number | null;
  lostBacklinks: number | null;
  newReferringDomains: number | null;
  lostReferringDomains: number | null;
};

export type BacklinkHistoryResult = {
  target: BacklinkTargetSummary;
  points: BacklinkHistoryPoint[];
  /**
   * Whether the points count links of subdomains too. Always `null` (unknown):
   * the provider's history takes a domain and does not say. The chart must not
   * claim either.
   */
  includesSubdomains: boolean | null;
  hasData: boolean;
  costUsd: number | null;
  cached: boolean;
  fetchedAt: string;
  /** The points are past their cache time: loading them again pays again. */
  stale: boolean;
  searchCuid: string | null;
};

export type BacklinkPart = "summary" | "history";

/**
 * A part of an overview that is not there, with the public reason code:
 * `expired` (reopen found no stored answer), `scope_not_supported`, or the code
 * of the failure (`backlinks_not_activated`, `spend_limit_reached`,
 * `cost_above_max`, `provider_failed`, ...).
 */
export type BacklinkMissingPart = { part: BacklinkPart; code: string };

/**
 * Summary and history of one target, per part: what was paid stays in the
 * answer even when the other part failed.
 */
export type BacklinkOverviewResult = {
  target: BacklinkTargetSummary;
  summary: BacklinkSummaryResult | null;
  history: BacklinkHistoryResult | null;
  missing: BacklinkMissingPart[];
  /** Everything this run was charged, failed billed calls included. */
  costUsd: number | null;
};

export type BacklinkSnapshot = {
  /** `YYYY-MM-DD`. */
  day: string;
  source: BacklinkSnapshotSource;
  backlinks: number | null;
  referringDomains: number | null;
  referringPages: number | null;
  rank: number | null;
  backlinksSpamScore: number | null;
  targetSpamScore: number | null;
  brokenBacklinks: number | null;
  brokenPages: number | null;
  newBacklinks: number | null;
  lostBacklinks: number | null;
  newReferringDomains: number | null;
  lostReferringDomains: number | null;
};

export type BacklinkArchiveRunState =
  | "started"
  | "done"
  | "failed"
  | "skipped_disabled"
  | "skipped_spend"
  | "skipped_not_activated"
  | "skipped_provider";

export type BacklinkArchiveStatus = {
  interval: BacklinkArchiveInterval;
  /** First day of a `scheduled` row, for "Eigene Aufzeichnung seit ...". */
  scheduledSince: string | null;
  lastRun: {
    day: string;
    state: BacklinkArchiveRunState;
    code: string | null;
  } | null;
  snapshots: BacklinkSnapshot[];
};

/** The price of switching the archive on or changing it. */
export type BacklinkArchiveEstimate = CostEstimate & {
  cached: boolean;
  interval: BacklinkArchiveInterval;
  /** The one-off seed (provider history); zero when the archive is already on. */
  seed: CostEstimate & { cached: boolean };
  /** The recurring part: an average month and the worst month. */
  monthly: CostEstimate;
};

export type BacklinkArchiveChangeResult = {
  interval: BacklinkArchiveInterval;
  /** Provider months stored by the seed; 0 when nothing was seeded. */
  seededMonths: number;
  /** The provider refused the history at no cost, so the archive started without a seed. */
  seedSkipped: boolean;
  costUsd: number | null;
};
