import type { RecommendationStepKey } from "~~/shared/types/recommendations";

import type { StepDefinition, StepFacts } from "../types";

type AuditOk = Extract<StepFacts["audit"], { status: "ok" }>;

/**
 * A step that is open while the latest completed audit run has one of the
 * given findings on the URL. `null` when no run read the URL.
 */
export function findingStep(config: {
  key: RecommendationStepKey;
  checks: readonly string[];
  params: (
    audit: AuditOk,
    hit: string | null,
  ) => Record<string, string | number>;
}): StepDefinition {
  return {
    key: config.key,
    source: "audit",
    evaluate: (facts) => {
      if (facts.audit.status !== "ok") return null;

      const audit = facts.audit;
      const hit =
        config.checks.find((check) => audit.checks.has(check)) ?? null;

      return {
        applies: hit !== null,
        params: hit === null ? {} : config.params(audit, hit),
        suggestions: [],
        nextCheck: { kind: "audit", date: facts.nextAuditDate },
        evidenceDate: audit.runDate,
      };
    },
  };
}
