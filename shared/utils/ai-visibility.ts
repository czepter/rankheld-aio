import { AI_VISIBILITY_PRICES_AS_OF } from "./ai-visibility-prices";
import { roundLedgerUsd, type CostEstimate } from "./cost-estimate";

/** Limits and pure rules of the AI visibility feature (RANKH-110, ADR-015). */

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
/** A month holds at most five weekly runs. */
const MAX_RUNS_PER_MONTH = 5;

/** What the weekly runs cost per month: the usual month and a five-week one. */
export function aiVisibilityMonthlyEstimate({
  activeQuestions,
  engines,
}: {
  activeQuestions: number;
  engines: readonly { listPriceUsd: number }[];
}): CostEstimate {
  const perRun =
    activeQuestions *
    engines.reduce((sum, engine) => sum + engine.listPriceUsd, 0);
  return {
    expectedUsd: roundLedgerUsd(perRun * WEEKS_PER_MONTH),
    maxUsd: roundLedgerUsd(perRun * MAX_RUNS_PER_MONTH),
    units: Math.round(activeQuestions * engines.length * WEEKS_PER_MONTH),
    assumptions: [],
    pricesAsOf: AI_VISIBILITY_PRICES_AS_OF,
  };
}
