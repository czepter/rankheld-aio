import type { RecommendationRule } from "~~/shared/types/recommendations";

import type { RuleOutput } from "../types";

import type { RuleFacts } from "./facts";
import { fixAuditCritical } from "./fix-audit-critical";
import { fixCanonicalElsewhere } from "./fix-canonical-elsewhere";
import { fixHttpErrors } from "./fix-http-errors";
import { fixLeftTop10 } from "./fix-left-top-10";
import { fixNoindexWithTraffic } from "./fix-noindex-with-traffic";
import { tidyQueriesWithoutTarget } from "./tidy-queries-without-target";
import { tidySitemapMissing } from "./tidy-sitemap-missing";
import { tidyUntrackedTopQueries } from "./tidy-untracked-top-queries";

const FIX_RULES: Array<(facts: RuleFacts) => RuleOutput> = [
  fixHttpErrors,
  fixNoindexWithTraffic,
  fixCanonicalElsewhere,
  fixLeftTop10,
  fixAuditCritical,
];

const TIDY_RULES: Array<(facts: RuleFacts) => RuleOutput> = [
  tidySitemapMissing,
  tidyQueriesWithoutTarget,
  tidyUntrackedTopQueries,
];

/** Clicks at stake first (none last), then the larger count. */
const byImpact = (a: RecommendationRule, b: RecommendationRule) =>
  (b.clicksAtStake ?? -1) - (a.clicksAtStake ?? -1) ||
  b.count - a.count ||
  a.key.localeCompare(b.key);

function evaluate(
  rules: Array<(facts: RuleFacts) => RuleOutput>,
  section: RecommendationRule["section"],
  facts: RuleFacts,
): RecommendationRule[] {
  return rules
    .map((rule) => rule(facts))
    .filter((rule): rule is NonNullable<RuleOutput> => rule !== null)
    .map((rule) => ({ ...rule, section }))
    .sort(byImpact);
}

/** All rows of both sections, each sorted by impact. */
export function evaluateRules(facts: RuleFacts): {
  fix: RecommendationRule[];
  tidy: RecommendationRule[];
} {
  return {
    fix: evaluate(FIX_RULES, "fix", facts),
    tidy: evaluate(TIDY_RULES, "tidy", facts),
  };
}

export type { RuleFacts } from "./facts";
