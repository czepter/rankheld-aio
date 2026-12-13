import type {
  SummaryFirstThisWeek,
  SummaryFixKey,
  SummaryStepKey,
} from "#server/emails/templates/rankingSummary";
import {
  RETIRED_STEP_KEYS,
  type RecommendationsResponse,
} from "~~/shared/types/recommendations";

const FIX_KEYS: ReadonlySet<string> = new Set<SummaryFixKey>([
  "fix-http-errors",
  "fix-noindex-with-traffic",
  "fix-canonical-elsewhere",
  "fix-left-top-10",
  "fix-audit-critical",
]);

/** Open cards named in the mail. */
export const FIRST_THIS_WEEK_CARDS = 2;

/**
 * The block "Diese Woche zuerst" of the weekly mail: the top fix row (the
 * list is already sorted by what is at stake) and the top open cards with
 * their first open step. `null` when there is nothing, so the mail leaves the
 * section out.
 */
export function pickFirstThisWeek(
  report: Pick<RecommendationsResponse, "rules" | "cards">,
  link: string,
): SummaryFirstThisWeek | null {
  const fixRule = report.rules.fix.find((rule) => FIX_KEYS.has(rule.key));
  const cards = report.cards.slice(0, FIRST_THIS_WEEK_CARDS).map((card) => ({
    url: card.pageUrl,
    possibleClicks: card.possibleClicks,
    step: (card.steps.find(
      (step) => step.status === "open" && !RETIRED_STEP_KEYS.includes(step.key),
    )?.key ?? null) as SummaryStepKey | null,
  }));

  if (!fixRule && cards.length === 0) return null;

  return {
    fix: fixRule
      ? {
          key: fixRule.key as SummaryFixKey,
          count: fixRule.count,
          clicksAtStake: fixRule.clicksAtStake,
        }
      : null,
    cards,
    link,
  };
}
