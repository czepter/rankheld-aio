import {
  SERP_OPERATOR_MULTIPLIER,
  SERP_PAGE_USD,
  SERP_POISON_CHECK_PAGES,
  SERP_RESULTS_PER_PAGE,
  VOLUME_KEYWORDS_PER_TASK,
} from "./serp-cost-prices";
import type { SerpBudgetCheck } from "./account-tracking";
import type { CostEstimate, ShownAmounts } from "./cost-estimate";
import type {
  MeasurementQuota,
  MeasurementQuotaCheck,
} from "./measurement-quota";
import type { SerpFetchFrequency } from "./serp-fetch-frequency";

/**
 * Pure cost arithmetic for DataForSEO runs. No `process.env`, no I/O: depth and
 * retries are parameters so the same code runs on server and client and is
 * testable. Prices live in ./serp-cost-prices.ts.
 */

/** A USD amount as the typical case and the worst case (all retries used). */
export type UsdRange = { typicalUsd: number; worstCaseUsd: number };

export const ZERO_USD_RANGE: UsdRange = { typicalUsd: 0, worstCaseUsd: 0 };

/**
 * Search operators DataForSEO bills at the operator factor (14, from the
 * public price page). Detection looks for `<operator>:` directly followed by a
 * non-space character at the start of a token, so everyday text such as
 * "how to define: x" or "valid:ation" is not flagged.
 *
 * NOT VERIFIED: how several operators in one keyword are billed. The price
 * page says "x5 base price per operator used", the task_post docs say "the
 * charge per task will be multiplied by 5". Neither states a rule for
 * combinations, so the estimate uses a flat factor 5 per keyword regardless of
 * how many operators it contains. Compare with a real `cost` before relying on
 * it for multi-operator keywords.
 */
export const SERP_OPERATORS = [
  "site",
  "inurl",
  "intitle",
  "intext",
  "filetype",
  "link",
  "define",
  "id",
  "info",
  "inanchor",
  "allinurl",
  "allintitle",
  "allintext",
  "allinanchor",
] as const;

const OPERATOR_PATTERN = new RegExp(
  `(?:^|[\\s("'+-])(?:${SERP_OPERATORS.join("|")}):\\S`,
  "i",
);

export function hasSerpOperator(keyword: string): boolean {
  return OPERATOR_PATTERN.test(keyword);
}

/** Number of keywords (not operators) that contain at least one operator. */
export function countSerpOperatorKeywords(keywords: readonly string[]): number {
  return keywords.filter(hasSerpOperator).length;
}

/** Billed pages for a requested depth: rounded up to full tens, at least one. */
export function serpPagesForDepth(depth: number): number {
  return Math.max(1, Math.ceil(depth / SERP_RESULTS_PER_PAGE));
}

/**
 * Upper bound for the price of one SERP task (undelivered pages are refunded).
 * The poisoned-SERP check runs on every task and bills one extra page. NOT
 * VERIFIED: whether the operator factor also applies to that page; the estimate
 * applies it, which keeps the figure an upper bound.
 */
export function serpTaskUsd(params: {
  depth: number;
  hasOperator: boolean;
}): number {
  const base =
    (serpPagesForDepth(params.depth) + SERP_POISON_CHECK_PAGES) * SERP_PAGE_USD;
  return params.hasOperator ? base * SERP_OPERATOR_MULTIPLIER : base;
}

/** Days between two measurements of a unit on this cadence (see isSerpKeywordDue). */
export const FREQUENCY_INTERVAL_DAYS: Record<SerpFetchFrequency, number> = {
  low: 30,
  medium: 7,
  high: 1,
};

const DAYS_PER_MONTH = 30.4375;

export function measurementsPerMonth(frequency: SerpFetchFrequency): number {
  return DAYS_PER_MONTH / FREQUENCY_INTERVAL_DAYS[frequency];
}

/**
 * Typical = one reading per measurement; worst case = the first task plus
 * every allowed retry, each billed as a separate task.
 */
export function usdRange(
  unitUsd: number,
  maxRetries: number,
  measurements = 1,
): UsdRange {
  return {
    typicalUsd: unitUsd * measurements,
    worstCaseUsd: unitUsd * measurements * (1 + maxRetries),
  };
}

export function addUsdRanges(a: UsdRange, b: UsdRange): UsdRange {
  return {
    typicalUsd: a.typicalUsd + b.typicalUsd,
    worstCaseUsd: a.worstCaseUsd + b.worstCaseUsd,
  };
}

/** Round to 1e-6 USD so floating-point noise does not leak into responses. */
export function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function roundUsdRange(range: UsdRange): UsdRange {
  return {
    typicalUsd: roundUsd(range.typicalUsd),
    worstCaseUsd: roundUsd(range.worstCaseUsd),
  };
}

export type VolumeGroup = {
  locationCode: number;
  languageCode: string;
  keywords: number;
};

/** Search-volume tasks needed: per location and language, up to 1000 keywords each. */
export function volumeTaskCount(groups: readonly VolumeGroup[]): number {
  const totals = new Map<string, number>();
  for (const group of groups) {
    const key = `${group.locationCode}:${group.languageCode}`;
    totals.set(key, (totals.get(key) ?? 0) + group.keywords);
  }
  let tasks = 0;
  for (const total of totals.values()) {
    if (total > 0) tasks += Math.ceil(total / VOLUME_KEYWORDS_PER_TASK);
  }
  return tasks;
}

/** Four decimals below one cent (single SERP tasks are fractions of a cent), else two. */
export function formatUsdEstimate(value: number, locale: string): string {
  const digits = value > 0 && value < 0.01 ? 4 : 2;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export type SerpCostBasis = {
  depth: number;
  pagesPerTask: number;
  pricesAsOf: string;
};

/** Response of `POST …/serp-cost-estimate` with `action: "add"`. */
export type AddCostEstimate = SerpCostBasis & {
  /** Keywords that become new tracking rows and therefore trigger a first task. */
  newKeywords: number;
  /** Keywords the project already tracks as the same unit (cost nothing). */
  alreadyTracked: number;
  /** New keywords that use a search operator (factor 5). */
  operatorKeywords: number;
  /** First measurement plus the first search-volume task, once. */
  oneTime: UsdRange;
  /** SERP measurements of the new keywords on the chosen cadence. */
  monthly: UsdRange;
  /**
   * Effect of adding these keywords on the account's typical monthly forecast
   * against its budget. `null` when the account has no budget.
   */
  budget?: SerpBudgetCheck | null;
  /**
   * Effect on the owner's weekly measurement quota. `null` when the owner has
   * none. Not an amount: it stays visible while USD figures are hidden.
   */
  quota: MeasurementQuotaCheck | null;
};

/** Response of `POST …/serp-cost-estimate` with `action: "bulk"`. */
export type BulkCostEstimate = SerpCostBasis & {
  /** Selected ids that belong to the project. */
  matched: number;
  /**
   * Monthly cost of the selected rows that are active now: the upper bound of
   * what pausing saves. Exact only for units that no other project tracks;
   * revealing whether another project does would expose it, so the own demand
   * stays the answer.
   */
  current: UsdRange;
  /** Monthly cost of the selected active rows if they ran on that cadence. */
  byFrequency: Record<SerpFetchFrequency, UsdRange>;
  /**
   * Like `byFrequency`, but over every selected row, paused ones included: what
   * the selection would cost per month if all of it ran on that cadence.
   */
  byFrequencyAll: Record<SerpFetchFrequency, UsdRange>;
  /** Monthly cost added by reactivating the selected paused rows. */
  reactivate: UsdRange;
  /**
   * Budget check for the action named in the request (`active` and/or
   * `fetchFrequency`), applied to the selected rows. `null` when the account
   * has no budget or the request names no action that could raise the cost.
   */
  budget?: SerpBudgetCheck | null;
  /**
   * The same for the owner's weekly measurement quota; `null` also when the
   * request names no action.
   */
  quota: MeasurementQuotaCheck | null;
};

/** Response of `GET …/serp-cost-estimate`. */
export type ProjectCostForecast = SerpCostBasis & {
  /** Active tracking rows (one per keyword and device). */
  keywords: number;
  /** Measurements per month of those rows: what owners see without amounts. */
  monthlyUnits: number;
  serp: UsdRange;
  /** One search-volume refresh per month and location/language group. */
  volumeUsd: number;
  total: UsdRange;
  /**
   * The owner's weekly measurement quota and its use over all their projects.
   * `null` without a quota and for callers without `project.spend`.
   */
  quota: MeasurementQuota | null;
};

/**
 * The same responses as the caller receives them: every USD figure is `null`
 * while the owner may not see amounts (`spend.ownersSeeAmounts`). `estimate`
 * keeps its units.
 */
type Hidden<T, K extends keyof T> = Omit<T, K> & { [P in K]: T[P] | null };

type WithShownEstimate<T> = T & { estimate: ShownAmounts<CostEstimate> };

export type ShownAddCostEstimate = WithShownEstimate<
  Hidden<AddCostEstimate, "oneTime" | "monthly">
>;

export type ShownBulkCostEstimate = WithShownEstimate<
  Hidden<
    BulkCostEstimate,
    "current" | "byFrequency" | "byFrequencyAll" | "reactivate"
  >
>;

export type ShownProjectCostForecast = WithShownEstimate<
  Hidden<ProjectCostForecast, "serp" | "volumeUsd" | "total">
>;
