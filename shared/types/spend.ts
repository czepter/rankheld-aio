/** What `GET /api/projects/[cuid]/spend` answers (RANKH-43). */

export type SpendScope =
  "project_month" | "account_month" | "instance_day" | "instance_month";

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
   * What a request that is not a planned ranking can still take this month, in
   * whichever limit leaves less: the project's or the owner's account cap. Null
   * when the owners may not see amounts, when no limit applies, or when it
   * comes from the account cap and the reader is not the owner.
   */
  monthFreeUsd: number | null;
  /**
   * Which limit leaves that room, given also while amounts are hidden. Null
   * when no limit applies, and for a reader who is not the owner when it would
   * be the account cap.
   */
  freeLimit: "project" | "account" | null;
  /** Where the project's limit comes from: its own row, the default, or none. */
  limitSource: "own" | "default" | "none";
  /**
   * Share of a limit, in percent, up to which the user's own requests pass.
   * The rest is kept for scheduled checks.
   */
  adhocCeilingPercent: number;
  /** This month per feature; the amounts add up to `monthSpentUsd`. */
  features: ProjectFeatureSpend[];
  /**
   * The free part of the owner's monthly cap cannot take another request,
   * while the planned rankings go on. `resumesOn` is the UTC day from which it
   * is free again, or null when waiting does not help. No amounts.
   */
  accountFreeUsedUp: { resumesOn: string | null } | null;
  /**
   * The reached limit is the owner's cap, and it is too small for any task, so
   * "used up" would be the wrong word. For the owner only while nothing was
   * used this month; for a member it follows the cap's size alone and so says
   * nothing about the owner's spending.
   */
  accountTooSmall: boolean;
  /** What was left out this month because of a limit. */
  skips: { feature: string; scope: SpendScope; units: number; since: string }[];
  /**
   * Only for a Rankheld admin, decided by the server from the session: which
   * limit binds and whose account it is, so "Ausgabenlimit ändern" opens the
   * place where that limit is changed. The key is missing for everyone else.
   */
  adminLimit?: AdminLimitTarget;
};

/**
 * `account`: the owner's monthly cap (changed in the user administration);
 * `project`: the project's own or default limit; `instance`: a day or month
 * limit of the whole instance; null while no limit binds.
 */
export type AdminLimitTarget = {
  binding: "account" | "project" | "instance" | null;
  ownerId: string;
};

/** How far back `GET /api/projects/[cuid]/spend-history` looks. */
export type ProjectSpendPeriod = "month" | "90d" | "months";

/**
 * What `GET /api/projects/[cuid]/spend-history` answers. Counted in units
 * (booked calls), never in money: the history is the same for every owner.
 */
export type ProjectSpendHistory = {
  period: ProjectSpendPeriod;
  /** First and last UTC day of the period, `YYYY-MM-DD`. */
  since: string;
  until: string;
  /** Units over the period. */
  calls: number;
  /**
   * One entry per UTC day of the period, days without units included, with the
   * units per feature (features without units left out). Empty for `months`.
   */
  days: { day: string; calls: number; byFeature: Record<string, number> }[];
  /**
   * The days of the period before, to lay over `days` by position: the whole
   * month before, or the 90 days before. Empty for `months`.
   */
  previousDays: { day: string; calls: number }[];
  /** One entry per calendar month of `months`, oldest first; else empty. */
  months: { month: string; calls: number; byFeature: Record<string, number> }[];
  /**
   * Units expected for the whole month, from the average of the last full days
   * so far. Only for `month`, and only once a day has been completed.
   */
  forecast: number | null;
  /**
   * Most units first. `previousCalls` is the period before over the same span:
   * the same days of the month before, or the 90 days before. 0 for `months`.
   */
  features: { feature: string; calls: number; previousCalls: number }[];
  /** First UTC day the ledger has data for this project, or null. */
  recordedSince: string | null;
};

/** What `GET/PUT /api/admin/users/[id]/spend-limit` answers. */
export type AccountSpendLimit = {
  /** The monthly cap, or null for unlimited. */
  monthlySpendUsd: number | null;
  /** Booked this month plus open reservations. */
  spentUsd: number;
  /** Expected cost of the planned rankings still to come this month. */
  remainingPlannedUsd: number;
};
