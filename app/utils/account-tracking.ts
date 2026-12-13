import {
  MAX_MONTHLY_BUDGET_USD,
  SERP_BUDGET_EXCEEDED_CODE,
  type AccountTrackingDefaults,
  type AccountTrackingPatch,
} from "~~/shared/utils/account-tracking";
import {
  DEFAULT_SERP_DEVICE,
  DEFAULT_SERP_FETCH_FREQUENCY,
  DEFAULT_SERP_LANGUAGE,
  DEFAULT_SERP_LOCATION_CODE,
} from "~~/shared/utils/serp-tracking-defaults";

export const SYSTEM_TRACKING_DEFAULTS = {
  locationCode: DEFAULT_SERP_LOCATION_CODE,
  languageCode: DEFAULT_SERP_LANGUAGE,
  device: DEFAULT_SERP_DEVICE,
  fetchFrequency: DEFAULT_SERP_FETCH_FREQUENCY,
} as const;

export type EffectiveTrackingDefaults = {
  locationCode: number;
  languageCode: string;
  device: "desktop" | "mobile";
  fetchFrequency: "low" | "medium" | "high";
};

/** The account's value where it has one, else the system default. */
export function effectiveTrackingDefaults(
  stored: AccountTrackingDefaults | null | undefined,
): EffectiveTrackingDefaults {
  return {
    locationCode: stored?.locationCode ?? SYSTEM_TRACKING_DEFAULTS.locationCode,
    languageCode: stored?.languageCode ?? SYSTEM_TRACKING_DEFAULTS.languageCode,
    device: stored?.device ?? SYSTEM_TRACKING_DEFAULTS.device,
    fetchFrequency:
      stored?.fetchFrequency ?? SYSTEM_TRACKING_DEFAULTS.fetchFrequency,
  };
}

/** Only the keys whose value differs from what the form started with. */
export function trackingDefaultsPatch(
  initial: EffectiveTrackingDefaults,
  current: EffectiveTrackingDefaults,
): AccountTrackingPatch {
  const defaults: Partial<EffectiveTrackingDefaults> = {};
  if (current.locationCode !== initial.locationCode) {
    defaults.locationCode = current.locationCode;
  }
  if (current.languageCode !== initial.languageCode) {
    defaults.languageCode = current.languageCode;
  }
  if (current.device !== initial.device) defaults.device = current.device;
  if (current.fetchFrequency !== initial.fetchFrequency) {
    defaults.fetchFrequency = current.fetchFrequency;
  }
  return Object.keys(defaults).length > 0 ? { defaults } : {};
}

/**
 * Clears every default the account has stored, so each falls back to the
 * system value again. Empty when nothing is stored.
 */
export function clearTrackingDefaultsPatch(
  stored: AccountTrackingDefaults | null | undefined,
): AccountTrackingPatch {
  if (!stored) return {};
  const defaults: Partial<AccountTrackingDefaults> = {};
  for (const key of [
    "locationCode",
    "languageCode",
    "device",
    "fetchFrequency",
  ] as const) {
    if (stored[key] !== null) defaults[key] = null;
  }
  return Object.keys(defaults).length > 0 ? { defaults } : {};
}

export type BudgetInput =
  { ok: true; value: number | null } | { ok: false; reason: "invalid" };

/**
 * The budget field as typed. Empty means "no limit"; a comma counts as the
 * decimal separator. A budget is 0 or more and at most the server cap.
 */
export function parseBudgetInput(raw: string): BudgetInput {
  const text = raw.trim().replace(",", ".");
  if (text === "") return { ok: true, value: null };
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > MAX_MONTHLY_BUDGET_USD) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, value: Math.round(value * 100) / 100 };
}

export type BudgetExceeded = {
  limitUsd: number;
  forecastBeforeUsd: number;
  forecastAfterUsd: number;
};

/**
 * The budget facts of a 409 `serp_budget_exceeded` response, or null for any
 * other error. A $fetch error carries the h3 body as `data`, whose own
 * `data` holds what the service attached.
 */
export function budgetExceededFromError(error: unknown): BudgetExceeded | null {
  const outer = (error as { data?: unknown } | null)?.data;
  const inner = (outer as { data?: unknown } | null)?.data ?? outer;
  const payload = inner as Partial<BudgetExceeded> & { code?: unknown };
  if (!payload || payload.code !== SERP_BUDGET_EXCEEDED_CODE) return null;
  const { limitUsd, forecastBeforeUsd, forecastAfterUsd } = payload;
  if (
    typeof limitUsd !== "number" ||
    typeof forecastBeforeUsd !== "number" ||
    typeof forecastAfterUsd !== "number"
  ) {
    return null;
  }
  return { limitUsd, forecastBeforeUsd, forecastAfterUsd };
}

/**
 * Whether an error is the budget refusal at all. Owners who may not see amounts
 * get it without the figures, so `budgetExceededFromError` answers null.
 */
export function isBudgetRefusal(error: unknown): boolean {
  const outer = (error as { data?: unknown } | null)?.data;
  const inner = (outer as { data?: unknown } | null)?.data ?? outer;
  return (
    (inner as { code?: unknown } | null | undefined)?.code ===
    SERP_BUDGET_EXCEEDED_CODE
  );
}

/** Share of a bar, 0 to 1. */
export function meterShare(part: number, whole: number): number {
  if (!(whole > 0) || !(part > 0)) return 0;
  return Math.min(1, part / whole);
}
