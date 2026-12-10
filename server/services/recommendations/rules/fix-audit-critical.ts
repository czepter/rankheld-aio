import type { RuleFacts } from "./facts";
import type { RuleOutput } from "../types";

/** Critical findings of the latest completed audit run that still stand. */
export function fixAuditCritical(facts: RuleFacts): RuleOutput {
  const audit = facts.auditCritical;
  if (!audit || audit.count <= 0) return null;

  return {
    key: "fix-audit-critical",
    source: "audit",
    count: audit.count,
    clicksAtStake: null,
    params: audit.runDate ? { date: audit.runDate } : {},
    path: `/onpage/audit/${audit.runCuid}?tab=issues&severity=critical`,
  };
}
