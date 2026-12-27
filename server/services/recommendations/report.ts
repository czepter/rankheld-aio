import * as cardRepo from "#server/repositories/recommendation-card.repo";
import * as ruleRepo from "#server/repositories/recommendation-rule.repo";
import * as runRepo from "#server/repositories/recommendation-run.repo";
import * as stepRepo from "#server/repositories/recommendation-step.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import { subtractDaysIso } from "#server/utils/date-window";
import { withDbRetry } from "#server/utils/db-retry";
import type {
  RecommendationCard,
  RecommendationDoneCard,
  RecommendationNextCheck,
  RecommendationRule,
  RecommendationRuleKey,
  RecommendationSignals,
  RecommendationsCountResponse,
  RecommendationsResponse,
  RecommendationStep,
  RecommendationStepKey,
} from "~~/shared/types/recommendations";
import { RETIRED_STEP_KEYS } from "~~/shared/types/recommendations";

import type { MeasuredEffect } from "./effect";
import { STEP_DEFINITIONS } from "./steps";
import { EFFECT_HORIZON_DAYS, MAX_OPEN_CARDS } from "./types";

const stepOrder = new Map(
  STEP_DEFINITIONS.map((definition, index) => [
    definition.key as string,
    index,
  ]),
);

/** Steps in display order (the order of the step definitions). */
export function sortSteps<T extends { stepKey: string }>(rows: T[]): T[] {
  const rank = (row: T) => stepOrder.get(row.stepKey) ?? stepOrder.size;

  return [...rows].sort((a, b) => rank(a) - rank(b));
}

/** Done cards returned. */
const DONE_CARDS_RETURNED = 10;

const emptyEffect: MeasuredEffect = {
  daysMeasured: 0,
  before: { clicks: 0, impressions: 0, position: null },
  after: { clicks: 0, impressions: 0, position: null },
  verdict: "measuring",
};

function toRule(
  row: ruleRepo.RecommendationRuleSummaryRow,
): RecommendationRule {
  return {
    key: row.ruleKey as RecommendationRuleKey,
    section: row.section === "tidy" ? "tidy" : "fix",
    source: row.source as RecommendationRule["source"],
    count: row.count,
    clicksAtStake: row.clicksAtStake,
    params: row.params,
    path: row.path,
  };
}

/** A step no rule generates any more; it never reaches a card. */
const isRetired = (key: string) =>
  (RETIRED_STEP_KEYS as readonly string[]).includes(key);

function toStep(row: stepRepo.RecommendationStepRow): RecommendationStep {
  return {
    key: row.stepKey as RecommendationStepKey,
    source: row.source as RecommendationStep["source"],
    status: row.status,
    params: row.params,
    suggestions: row.suggestions,
    doneAt: row.doneAt,
    nextCheck: (row.nextCheck as RecommendationNextCheck | null) ?? null,
  };
}

/**
 * What the job last computed for a project, read from the recommendation
 * tables only (plus the project and property lookup). Nothing is derived here:
 * a request costs the same however large the project is.
 */
export async function getProjectRecommendations(
  actor: Actor,
  projectCuid: string,
): Promise<RecommendationsResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );

  const [properties, run, ruleRows, openCards, doneCards] = await withDbRetry(
    () =>
      Promise.all([
        gscPropertyRepo.findByProjectIds([project.id]),
        runRepo.findByProject(project.id),
        ruleRepo.listByProject(project.id),
        cardRepo.listOpenTop(project.id, MAX_OPEN_CARDS),
        cardRepo.listDoneSince(
          project.id,
          subtractDaysIso(
            new Date().toISOString().slice(0, 10),
            EFFECT_HORIZON_DAYS,
          ),
          DONE_CARDS_RETURNED,
        ),
      ]),
  );

  const stepRows = await withDbRetry(() =>
    stepRepo.listByCardIds([...openCards, ...doneCards].map((card) => card.id)),
  );
  const stepsByCard = new Map<number, stepRepo.RecommendationStepRow[]>();
  for (const row of stepRows) {
    stepsByCard.set(row.cardId, [...(stepsByCard.get(row.cardId) ?? []), row]);
  }
  for (const [cardId, rows] of stepsByCard) {
    stepsByCard.set(cardId, sortSteps(rows));
  }

  const cards: RecommendationCard[] = openCards.map((card) => ({
    id: card.cuid,
    pageUrl: card.pageUrl,
    pageId: card.pageCuid,
    possibleClicks: card.possibleClicks,
    basis: card.basis,
    signals: card.signals as RecommendationSignals,
    steps: (stepsByCard.get(card.id) ?? [])
      .filter((step) => !isRetired(step.stepKey))
      .map(toStep),
  }));

  const done: RecommendationDoneCard[] = doneCards.map((card) => {
    const effect = (card.effect as MeasuredEffect | null) ?? emptyEffect;

    return {
      id: card.cuid,
      pageUrl: card.pageUrl,
      pageId: card.pageCuid,
      cutoff: card.doneAt ?? card.windowEnd,
      steps: (stepsByCard.get(card.id) ?? [])
        .filter((step) => step.status === "done" && !isRetired(step.stepKey))
        .map((step) => ({
          key: step.stepKey as RecommendationStepKey,
          params: step.params,
        })),
      effect: {
        daysMeasured: effect.daysMeasured,
        before: effect.before,
        after: effect.after,
        verdict: effect.verdict,
      },
    };
  });

  const rules = ruleRows.map(toRule);

  return {
    computedAt: run ? run.computedAt.toISOString() : null,
    window:
      run?.windowStart && run.windowEnd
        ? { startDate: run.windowStart, endDate: run.windowEnd }
        : null,
    hasSearchConsole: properties.length > 0,
    rules: {
      fix: rules.filter((rule) => rule.section === "fix"),
      tidy: rules.filter((rule) => rule.section === "tidy"),
    },
    cards,
    done,
  };
}

/** Sidebar badge: fix rows plus open cards (capped at MAX_OPEN_CARDS). */
export async function getProjectRecommendationsCount(
  actor: Actor,
  projectCuid: string,
): Promise<RecommendationsCountResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );

  const [fixRuleCount, openCardCount] = await withDbRetry(() =>
    Promise.all([
      ruleRepo.countFixByProject(project.id),
      cardRepo.countOpen(project.id),
    ]),
  );

  return { count: fixRuleCount + Math.min(openCardCount, MAX_OPEN_CARDS) };
}
