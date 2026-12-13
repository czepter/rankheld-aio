/** What `GET /api/admin/provider-costs` answers (ADR-010, RANKH-43). */

export type ProviderCostPeriod = "today" | "month" | "90d";

export type ProviderCostFeatureRow = {
  feature: string;
  actualUsd: number;
  chargedUsd: number;
  marginUsd: number;
  calls: number;
  cachedCalls: number;
};

export type ProviderCostProjectRow = {
  /** Null for the aggregated row of deleted projects. */
  projectCuid: string | null;
  name: string | null;
  deleted: boolean;
  chargedUsd: number;
  /** The project's own limit or the instance default (RANKH-43); null for deleted projects. */
  limit: {
    limitUsd: number | null;
    source: "own" | "default" | "none";
    defaultInvalid?: boolean;
  } | null;
  /**
   * What counts against the project's limit this UTC month, whatever the
   * report's period is: charged plus open reservations, the figure its owner
   * sees in `GET …/spend`.
   */
  monthChargedUsd: number | null;
  byFeature: {
    feature: string;
    chargedUsd: number;
    calls: number;
    cachedCalls: number;
  }[];
};

export type ProviderCostsReport = {
  period: ProviderCostPeriod;
  /** First UTC day of the period, `YYYY-MM-DD`. */
  since: string;
  /** First UTC day the ledger has data for, or null. There is no backfill. */
  recordedSince: string | null;
  /** What the instance paid the provider. */
  actualUsd: number;
  /** The sum of all charges. */
  chargedUsd: number;
  /** Charged minus the actual cost of entries that belong to a project. */
  marginUsd: number;
  /** Actual cost of entries that belong to no project ("Nicht zugeordnet"). */
  unassignedUsd: number;
  byFeature: ProviderCostFeatureRow[];
  /** A project row has no actual cost: shared tasks belong to no single project. */
  projects: ProviderCostProjectRow[];
  /** One entry per UTC day of the period, days without cost included. */
  days: { day: string; actualUsd: number; chargedUsd: number }[];
  /** The running UTC day and month against the instance limits. */
  instance: {
    todayUsd: number;
    dailyLimitUsd: number | null;
    monthUsd: number;
    monthlyLimitUsd: number | null;
  };
};
