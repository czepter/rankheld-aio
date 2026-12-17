/** What `GET /api/projects/[cuid]/spend` answers (RANKH-43). */

export type SpendScope = "project_month" | "instance_day" | "instance_month";

export type ProjectSpendState = "ok" | "warning" | "reached";

export type ProjectFeatureSpend = {
  feature: string;
  /** Booked calls, cached answers included: the unit the admin view counts. */
  calls: number;
  /**
   * Charged plus still reserved for running requests. Null when the owners may
   * not see amounts.
   */
  amountUsd: number | null;
};

export type ProjectSpend = {
  state: ProjectSpendState;
  /** What the state is about, or null while it is `ok`. */
  scope: SpendScope | null;
  /** The UTC month the figures are for, `YYYY-MM`. */
  month: string;
  /**
   * While `reached`: the UTC day (`YYYY-MM-DD`) from which every limit that
   * blocks has started anew. Null otherwise, and when a limit is so low that a
   * new period would be blocked from its start.
   */
  limitEndsOn: string | null;
  /** Null when the owners may not see amounts. */
  monthSpentUsd: number | null;
  /** Null when there is no limit, or when the owners may not see amounts. */
  monthLimitUsd: number | null;
  /**
   * Share of a limit, in percent, up to which the user's own requests pass.
   * The rest is kept for scheduled checks.
   */
  adhocCeilingPercent: number;
  /** This month per feature; the amounts add up to `monthSpentUsd`. */
  features: ProjectFeatureSpend[];
  /** What was left out this month because of a limit. */
  skips: { feature: string; scope: SpendScope; units: number; since: string }[];
};

/** How far back `GET /api/projects/[cuid]/spend-history` looks. */
export type ProjectSpendPeriod = "month" | "90d";

/** What `GET /api/projects/[cuid]/spend-history` answers. */
export type ProjectSpendHistory = {
  period: ProjectSpendPeriod;
  /** First and last UTC day of the period, `YYYY-MM-DD`. */
  since: string;
  until: string;
  /** False while the owners may not see amounts: every amount is then null. */
  amountsVisible: boolean;
  /** Charged over the period; null when amounts are hidden. */
  totalUsd: number | null;
  calls: number;
  cachedCalls: number;
  /**
   * The same figures for the period before: the month before, or the 90 days
   * before. Null when nothing was booked then.
   */
  previous: { totalUsd: number | null; calls: number } | null;
  /** One entry per UTC day of the period, days without cost included. */
  days: { day: string; usd: number | null; calls: number }[];
  /** Highest amount first; with amounts hidden, the most calls first. */
  features: {
    feature: string;
    calls: number;
    cachedCalls: number;
    amountUsd: number | null;
  }[];
  /** First UTC day the ledger has data for this project, or null. */
  recordedSince: string | null;
};
