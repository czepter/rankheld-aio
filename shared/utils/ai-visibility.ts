import { AI_VISIBILITY_PRICES_AS_OF } from "./ai-visibility-prices";
import { roundLedgerUsd, type CostEstimate } from "./cost-estimate";

/** Limits and pure rules of the AI visibility feature (RANKH-110, ADR-015). */

/**
 * The AI searches that are built. The engine registry and the instance setting
 * `aiVisibility.engines` are both typed on this list.
 */
export const AI_VISIBILITY_ENGINE_KEYS = [
  "chatgpt",
  "gemini",
  "google_ai_mode",
] as const;
export type AiVisibilityEngineKey = (typeof AI_VISIBILITY_ENGINE_KEYS)[number];

/** Who the feature exists for (`aiVisibility.access`). */
export const AI_VISIBILITY_ACCESS_TIERS = [
  "off",
  "admins",
  "everyone",
] as const;
export type AiVisibilityAccess = (typeof AI_VISIBILITY_ACCESS_TIERS)[number];

/** Questions of one project that are asked every week. */
export const AI_VISIBILITY_MAX_ACTIVE_QUESTIONS = 10;
export const AI_VISIBILITY_MIN_QUESTION_LENGTH = 3;
export const AI_VISIBILITY_MAX_QUESTION_LENGTH = 300;
export const AI_VISIBILITY_MAX_BRAND_LENGTH = 100;
export const AI_VISIBILITY_MAX_BRAND_VARIANTS = 10;

/** Caps on stored foreign content. */
export const AI_VISIBILITY_MAX_ANSWER_LENGTH = 20_000;
export const AI_VISIBILITY_MAX_SOURCE_TITLE_LENGTH = 300;
export const AI_VISIBILITY_MAX_SOURCES = 50;
export const AI_VISIBILITY_MAX_URL_LENGTH = 2_048;

/** The Monday (UTC) of the ISO week of `date`, `YYYY-MM-DD`. */
export function isoWeekStart(date: Date): string {
  const day = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

const WEEKS_PER_MONTH = 52 / 12;
/**
 * The most runs one calendar month can hold. A month has at most five Mondays,
 * and the first run of a project, queued when it is switched on, can fall on
 * the weekend before the first of them: a month that starts on a Saturday,
 * switched on that Saturday, runs on the 1st, then on the 3rd, 10th, 17th,
 * 24th and 31st. That is six.
 */
export const AI_VISIBILITY_MAX_RUNS_PER_MONTH = 6;

type EnginePrices = readonly { listPriceUsd: number }[];

function perRunUsd(activeQuestions: number, engines: EnginePrices): number {
  return (
    activeQuestions *
    engines.reduce((sum, engine) => sum + engine.listPriceUsd, 0)
  );
}

/** One weekly run: every active question once per AI search. */
export function aiVisibilityRunEstimate({
  activeQuestions,
  engines,
}: {
  activeQuestions: number;
  engines: EnginePrices;
}): CostEstimate {
  const usd = roundLedgerUsd(perRunUsd(activeQuestions, engines));
  return {
    expectedUsd: usd,
    maxUsd: usd,
    units: activeQuestions * engines.length,
    assumptions: [],
    pricesAsOf: AI_VISIBILITY_PRICES_AS_OF,
  };
}

/** What the weekly runs cost per month: 52/12 runs expected, six at most. */
export function aiVisibilityMonthlyEstimate({
  activeQuestions,
  engines,
}: {
  activeQuestions: number;
  engines: EnginePrices;
}): CostEstimate {
  const perRun = perRunUsd(activeQuestions, engines);
  return {
    expectedUsd: roundLedgerUsd(perRun * WEEKS_PER_MONTH),
    maxUsd: roundLedgerUsd(perRun * AI_VISIBILITY_MAX_RUNS_PER_MONTH),
    units: Math.round(activeQuestions * engines.length * WEEKS_PER_MONTH),
    assumptions: [],
    pricesAsOf: AI_VISIBILITY_PRICES_AS_OF,
  };
}
