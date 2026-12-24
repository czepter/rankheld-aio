import { isSystemContext, type Actor } from "#server/services/context";
import type { SpendContext } from "#server/services/provider/spend-guard";
import { aiVisibilityMonthlyEstimate } from "~~/shared/utils/ai-visibility";
import type { CostEstimate } from "~~/shared/utils/cost-estimate";

import type { AiEngine } from "./engines";

/** The monthly cost of the weekly runs with `activeQuestions` active questions. */
export function estimateFor(
  activeQuestions: number,
  engines: readonly AiEngine[],
): CostEstimate {
  return aiVisibilityMonthlyEstimate({ activeQuestions, engines });
}

/** Who would pay, as the spend guard takes it. */
export function spendContextOf(
  actor: Actor,
  project: { id: number; userId: string },
): SpendContext {
  return {
    projectId: project.id,
    ownerId: project.userId,
    userId: isSystemContext(actor) ? null : actor,
    actorReason: isSystemContext(actor) ? actor.reason : null,
    feature: "ai_visibility",
  };
}
