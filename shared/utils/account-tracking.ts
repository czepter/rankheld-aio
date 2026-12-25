import type { SpendScope } from "~~/shared/types/spend";
import {
  isSerpFetchFrequency,
  type SerpFetchFrequency,
} from "./serp-fetch-frequency";
import type { MeasurementQuota } from "./measurement-quota";
import type { ProjectCostForecast, UsdRange } from "./serp-cost-estimate";

/**
 * Account-level SERP tracking settings and the cost overview across all of a
 * user's projects. Shared by the server (validation, storage) and the UI.
 */

/**
 * What a new tracked keyword uses when the request does not say. `null` means
 * "no account preference": the project default (location and language) or the
 * system default applies.
 */
export type AccountTrackingDefaults = {
  locationCode: number | null;
  languageCode: string | null;
  fetchFrequency: SerpFetchFrequency | null;
};

export type AccountTrackingSettings = {
  /** Monthly limit in USD for the typical forecast of all projects. `null` = no limit. */
  monthlyBudgetUsd: number | null;
  defaults: AccountTrackingDefaults;
};

/** Body of `PATCH /api/account/tracking`. Absent keys stay untouched, `null` clears. */
export type AccountTrackingPatch = {
  monthlyBudgetUsd?: number | null;
  defaults?: Partial<AccountTrackingDefaults>;
};

export type AccountProjectCost = {
  cuid: string;
  name: string;
  domain: string;
  keywords: number;
  /** Every USD figure here is `null` while amounts are hidden from owners. */
  total: UsdRange | null;
  forecast: Omit<
    ProjectCostForecast,
    "serp" | "volumeUsd" | "total" | "quota"
  > & {
    serp: UsdRange | null;
    volumeUsd: number | null;
    total: UsdRange | null;
  };
  /** Measurements per month of the active keywords, at their frequencies. */
  monthlyUnits: number;
  /** The running UTC month, from the same figures as `GET …/spend`. */
  month: {
    spentUsd: number | null;
    units: number;
    /** `null`: no limit, or amounts hidden. */
    limitUsd: number | null;
    limitSource: "own" | "default" | "none";
    /**
     * Which limit leaves less room for requests that are not planned rankings:
     * the project's or the account's cap. `null` without either.
     */
    freeLimit: "project" | "account" | null;
    /** Spent share of the limit in percent; `null` without a limit. */
    limitUsedPercent: number | null;
    reached: boolean;
    /** The limit that is reached, the project's own first. */
    reachedScope: SpendScope | null;
    /** The reached account cap is too small for any task and nothing was used. */
    accountTooSmall: boolean;
    /** When a reached limit ends by waiting, `YYYY-MM-DD`. */
    endsOn: string | null;
  };
};

/**
 * Why the owner's cap stops new orders, and from which UTC day it runs again
 * (null: waiting does not help). Decided once on the server; the cost page's
 * header and its notice both read it, so they name the same reason and date.
 * `tooSmall`: the cap is below the cheapest task, nothing was spent.
 * `usedUp`: spending reached the cap. `planned`: the planned rankings fill the
 * rest of it, they go on and pausing keywords frees budget.
 */
export type AccountCapReason = {
  kind: "tooSmall" | "usedUp" | "planned";
  resumesOn: string | null;
};

/**
 * This month against the account's cap. The cap and the spend are always
 * shown to the owner; planned and free are null while amounts are hidden.
 */
export type AccountSpendState = {
  limitUsd: number;
  spentUsd: number;
  /** Expected cost of the planned rankings still to come this month. */
  plannedUsd: number | null;
  freeUsd: number | null;
  /** Null while the cap still takes the smallest task. */
  reason: AccountCapReason | null;
};

/** Response of `GET /api/account/tracking-costs`. */
export type AccountCostOverview = {
  /** `spend.ownersSeeAmounts` for this user: false nulls every USD figure. */
  amountsVisible: boolean;
  budgetUsd: number | null;
  pricesAsOf: string;
  /** Sum over every project the user owns. */
  total: UsdRange | null;
  /** Active tracked keywords over every project. */
  keywords: number;
  /** `budgetUsd` is set and the typical total is above it. */
  overBudget: boolean;
  /** The signed-in user's weekly measurement quota; `null` = unlimited. */
  quota: MeasurementQuota | null;
  /** The signed-in user's monthly spend cap; `null` = unlimited. */
  accountSpend: AccountSpendState | null;
  /**
   * Sorted by `total.typicalUsd`, highest first; by `monthlyUnits` while
   * amounts are hidden.
   */
  projects: AccountProjectCost[];
};

/**
 * Effect of one change on the account's typical monthly forecast, compared to
 * the budget. `exceeds` is only true for a change that raises the forecast and
 * lands above the limit: lowering or keeping the cost is always allowed.
 */
export type SerpBudgetCheck = {
  limitUsd: number;
  forecastBeforeUsd: number;
  forecastAfterUsd: number;
  exceeds: boolean;
};

/** Upper bound for the monthly budget, to catch typos (extra zeros). */
export const MAX_MONTHLY_BUDGET_USD = 1_000_000;

export const EMPTY_ACCOUNT_TRACKING_DEFAULTS: AccountTrackingDefaults = {
  locationCode: null,
  languageCode: null,
  fetchFrequency: null,
};

export type ParseResult<T> =
  { ok: true; value: T } | { ok: false; message: string };

const ok = <T>(value: T): ParseResult<T> => ({ ok: true, value });
const fail = <T>(message: string): ParseResult<T> => ({ ok: false, message });

export function roundToCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** `null` clears the limit; otherwise a finite number >= 0, rounded to cents. */
export function parseMonthlyBudgetUsd(
  value: unknown,
): ParseResult<number | null> {
  if (value === null) return ok(null);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fail("monthlyBudgetUsd must be a finite number or null");
  }
  if (value < 0) return fail("monthlyBudgetUsd must not be negative");
  if (value > MAX_MONTHLY_BUDGET_USD) {
    return fail(`monthlyBudgetUsd must not exceed ${MAX_MONTHLY_BUDGET_USD}`);
  }
  return ok(roundToCents(value));
}

export function parseLocationCode(value: unknown): ParseResult<number | null> {
  if (value === null) return ok(null);
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    return fail("locationCode must be a positive integer or null");
  }
  return ok(value);
}

const LANGUAGE_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,15}$/;

/** `null` and the empty string both clear the language. */
export function parseLanguageCode(value: unknown): ParseResult<string | null> {
  if (value === null) return ok(null);
  if (typeof value !== "string") {
    return fail("languageCode must be a string or null");
  }
  const trimmed = value.trim();
  if (trimmed === "") return ok(null);
  if (!LANGUAGE_CODE_PATTERN.test(trimmed)) {
    return fail("languageCode is not a valid language code");
  }
  return ok(trimmed);
}

export function parseFetchFrequency(
  value: unknown,
): ParseResult<SerpFetchFrequency | null> {
  if (value === null) return ok(null);
  if (!isSerpFetchFrequency(value)) {
    return fail("fetchFrequency must be low, medium, high or null");
  }
  return ok(value);
}

const DEFAULT_PARSERS = {
  locationCode: parseLocationCode,
  languageCode: parseLanguageCode,
  fetchFrequency: parseFetchFrequency,
} as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates a partial defaults object. Unknown keys are rejected. */
export function parseAccountTrackingDefaultsPatch(
  value: unknown,
): ParseResult<Partial<AccountTrackingDefaults>> {
  if (!isPlainObject(value)) return fail("defaults must be an object");
  const result: Partial<AccountTrackingDefaults> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (raw === undefined) continue;
    if (!(key in DEFAULT_PARSERS)) return fail(`Unknown defaults key: ${key}`);
    const parsed = DEFAULT_PARSERS[key as keyof typeof DEFAULT_PARSERS](raw);
    if (!parsed.ok) return fail(parsed.message);
    (result as Record<string, unknown>)[key] = parsed.value;
  }
  return ok(result);
}

/** Validates the PATCH body. Unknown keys are rejected. */
export function parseAccountTrackingPatch(
  value: unknown,
): ParseResult<AccountTrackingPatch> {
  if (value === undefined || value === null) return ok({});
  if (!isPlainObject(value)) return fail("Body must be an object");

  const patch: AccountTrackingPatch = {};
  for (const [key, raw] of Object.entries(value)) {
    if (raw === undefined) continue;
    if (key === "monthlyBudgetUsd") {
      const parsed = parseMonthlyBudgetUsd(raw);
      if (!parsed.ok) return fail(parsed.message);
      patch.monthlyBudgetUsd = parsed.value;
    } else if (key === "defaults") {
      const parsed = parseAccountTrackingDefaultsPatch(raw);
      if (!parsed.ok) return fail(parsed.message);
      patch.defaults = parsed.value;
    } else {
      return fail(`Unknown key: ${key}`);
    }
  }
  return ok(patch);
}

export function applyAccountTrackingPatch(
  current: AccountTrackingSettings,
  patch: AccountTrackingPatch,
): AccountTrackingSettings {
  return {
    monthlyBudgetUsd:
      patch.monthlyBudgetUsd !== undefined
        ? patch.monthlyBudgetUsd
        : current.monthlyBudgetUsd,
    defaults: { ...current.defaults, ...patch.defaults },
  };
}

/**
 * Reads whatever is stored, tolerating junk: every field that does not
 * validate falls back to "not set" instead of failing the whole read.
 */
export function normalizeStoredAccountTracking(
  raw: unknown,
): AccountTrackingSettings {
  const source = isPlainObject(raw) ? raw : {};
  const rawDefaults = isPlainObject(source.defaults) ? source.defaults : {};

  const budget = parseMonthlyBudgetUsd(source.monthlyBudgetUsd ?? null);
  const defaults: AccountTrackingDefaults = {
    ...EMPTY_ACCOUNT_TRACKING_DEFAULTS,
  };
  for (const key of Object.keys(DEFAULT_PARSERS) as Array<
    keyof AccountTrackingDefaults
  >) {
    const parsed = DEFAULT_PARSERS[key](rawDefaults[key] ?? null);
    if (parsed.ok) (defaults as Record<string, unknown>)[key] = parsed.value;
  }

  return {
    monthlyBudgetUsd: budget.ok ? budget.value : null,
    defaults,
  };
}

/** Pure budget comparison; both amounts in USD, compared at 1e-6 precision. */
export function evaluateSerpBudget(
  limitUsd: number,
  forecastBeforeUsd: number,
  forecastAfterUsd: number,
): SerpBudgetCheck {
  const round = (n: number) => Math.round(n * 1_000_000) / 1_000_000;
  const before = round(forecastBeforeUsd);
  const after = round(forecastAfterUsd);
  return {
    limitUsd,
    forecastBeforeUsd: before,
    forecastAfterUsd: after,
    exceeds: after > before && after > limitUsd,
  };
}
