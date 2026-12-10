import type { StepDefinition } from "../types";

import { queryTokens } from "./tokens";

/**
 * Not every word of the top query occurs in the page title or an H1 of the
 * latest completed run. `null` without a judgeable query or without a read of
 * the page.
 */
export const queryInTitle: StepDefinition = {
  key: "query-in-title",
  source: "gsc",
  evaluate: (facts) => {
    if (!facts.topQuery || facts.audit.status !== "ok") return null;

    const tokens = queryTokens(facts.topQuery);
    if (tokens.length === 0) return null;

    const text = [facts.audit.title ?? "", ...facts.audit.h1Texts]
      .join(" ")
      .toLocaleLowerCase("und");
    const missing = tokens.filter((token) => !text.includes(token));

    return {
      applies: missing.length > 0,
      params: {
        query: facts.topQuery,
        missing: missing.join(", "),
        ...(facts.audit.title ? { title: facts.audit.title } : {}),
      },
      suggestions: [],
      nextCheck: { kind: "audit", date: facts.nextAuditDate },
      evidenceDate: facts.audit.runDate,
    };
  },
};
