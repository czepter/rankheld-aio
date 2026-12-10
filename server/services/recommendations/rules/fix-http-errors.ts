import type { RuleFacts } from "./facts";
import type { RuleOutput } from "../types";

/** Pages answering 4xx or 5xx at the last status check. */
export function fixHttpErrors(facts: RuleFacts): RuleOutput {
  const found = facts.httpErrors;
  if (found.count <= 0) return null;

  return {
    key: "fix-http-errors",
    source: "onpage",
    count: found.count,
    clicksAtStake: facts.hasClicks ? found.clicks : null,
    params: {
      url: found.exampleUrl ?? "",
      // Without Search Console there is no figure, not a zero.
      ...(facts.hasClicks ? { clicks: found.exampleClicks ?? 0 } : {}),
      clientErrors: found.clientErrors,
      serverErrors: found.serverErrors,
    },
    path: `/onpage/pages?problem=httpError`,
  };
}
