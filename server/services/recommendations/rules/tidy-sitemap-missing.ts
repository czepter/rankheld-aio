import type { RuleFacts } from "./facts";
import type { RuleOutput } from "../types";

/** Pages that no live sitemap lists. */
export function tidySitemapMissing(facts: RuleFacts): RuleOutput {
  const found = facts.notInSitemap;
  if (found.count <= 0) return null;

  return {
    key: "tidy-sitemap-missing",
    source: "onpage",
    count: found.count,
    clicksAtStake: null,
    params: { url: found.exampleUrl ?? "" },
    path: "/onpage/pages?problem=notInSitemap",
  };
}
