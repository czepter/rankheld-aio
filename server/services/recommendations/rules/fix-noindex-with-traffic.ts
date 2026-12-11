import type { RuleFacts } from "./facts";
import type { RuleOutput } from "../types";

/** Pages that keep search engines out although they got clicks. */
export function fixNoindexWithTraffic(facts: RuleFacts): RuleOutput {
  const found = facts.noindexWithTraffic;
  if (!facts.hasClicks || found.count <= 0) return null;

  return {
    key: "fix-noindex-with-traffic",
    source: "onpage",
    count: found.count,
    clicksAtStake: found.clicks,
    params: {
      url: found.exampleUrl ?? "",
      clicks: found.exampleClicks ?? 0,
    },
    path: "/onpage/pages?problem=noindex",
  };
}
