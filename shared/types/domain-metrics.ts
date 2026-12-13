import type { CostEstimate, ShownAmounts } from "../utils/cost-estimate";
import type { DomainWatchInterval } from "../utils/domain-metrics";

export type WatchedLink = {
  sourceUrl: string;
  targetUrl: string | null;
  /** Rank of the linking domain, 0-100. */
  sourceRank: number | null;
  spamScore: number | null;
};

/** One reading of one domain. A figure the provider has not is `null`. */
export type DomainMetric = {
  domain: string;
  /** UTC day of the reading. */
  day: string;
  fetchedAt: string;
  /** Estimate of the data provider for one market. */
  estimatedTraffic: number | null;
  organicKeywords: number | null;
  /** Domain rank 0-100, from the link profile. */
  rank: number | null;
  referringDomains: number | null;
  backlinks: number | null;
  spamScore: number | null;
  market: { locationCode: number; languageCode: string };
};

export type DomainAlert =
  | { kind: "traffic_drop"; from: number; to: number }
  | { kind: "rank_drop"; from: number; to: number }
  | { kind: "links_lost"; links: WatchedLink[] }
  | { kind: "spam_links"; links: WatchedLink[] };

export type DomainComparison = {
  /** The own domain first, then the tracked competitors that are read. */
  domains: {
    domain: string;
    own: boolean;
    /** `null` until it was read once. */
    metric: DomainMetric | null;
  }[];
  /** Whether rank and backlinks can be read on this instance. */
  backlinksAvailable: boolean;
};

export type DomainWatchStatus = {
  interval: DomainWatchInterval;
  domain: string;
  /** Scheduled readings of the own domain, newest first. */
  history: (DomainMetric & { alerts: DomainAlert[] })[];
  backlinksAvailable: boolean;
};

export type DomainWatchEstimate = ShownAmounts<CostEstimate> & {
  interval: DomainWatchInterval;
};
