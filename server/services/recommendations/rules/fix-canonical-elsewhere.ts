import type { RuleFacts } from "./facts";
import type { RuleOutput } from "../types";

/** Pages with clicks whose canonical points to another URL. */
export function fixCanonicalElsewhere(facts: RuleFacts): RuleOutput {
  const found = facts.canonicalElsewhere;
  if (!facts.hasClicks || found.count <= 0) return null;

  return {
    key: "fix-canonical-elsewhere",
    source: "onpage",
    count: found.count,
    clicksAtStake: found.clicks,
    params: {
      url: found.exampleUrl ?? "",
      clicks: found.exampleClicks ?? 0,
    },
    path: "/onpage/pages?problem=canonicalElsewhere",
  };
}
