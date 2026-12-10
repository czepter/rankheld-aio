import { MIN_INBOUND_LINKS, type StepDefinition } from "../types";

/** Fewer than five distinct internal pages link to the URL. */
export const moreInternalLinks: StepDefinition = {
  key: "more-internal-links",
  source: "audit",
  evaluate: (facts) => {
    if (facts.audit.status !== "ok") return null;

    const applies = facts.audit.inboundLinks < MIN_INBOUND_LINKS;

    return {
      applies,
      params: { count: facts.audit.inboundLinks, target: MIN_INBOUND_LINKS },
      suggestions: applies ? facts.audit.linkSuggestions.slice(0, 3) : [],
      nextCheck: { kind: "audit", date: facts.nextAuditDate },
      evidenceDate: facts.audit.runDate,
    };
  },
};
