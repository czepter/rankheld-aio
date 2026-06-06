import { z } from "zod";

import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  KEYWORD_GROUP_RULE_MODES,
  type KeywordGroupRuleMode,
} from "~~/shared/utils/keyword-group-match";

/** Request body shared by create (POST) and replace (PUT). */
export const keywordGroupBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    rules: z
      .array(
        z.object({
          mode: z.enum(KEYWORD_GROUP_RULE_MODES),
          term: z.string().trim().min(1).max(200),
        }),
      )
      .min(1)
      .max(50),
  })
  .strict();

export type NormalizedKeywordGroupRule = {
  mode: KeywordGroupRuleMode;
  term: string;
  normalizedTerm: string;
};

/**
 * Normalize each rule's term and drop duplicates by (mode, normalizedTerm) and
 * any rule whose term normalizes to empty. Mirrors annotations' normalizeLinks.
 */
export function normalizeKeywordGroupRules(
  rules: ReadonlyArray<{ mode: KeywordGroupRuleMode; term: string }>,
): NormalizedKeywordGroupRule[] {
  const seen = new Set<string>();
  const result: NormalizedKeywordGroupRule[] = [];

  for (const rule of rules) {
    const normalizedTerm = normalizeProjectKeywordQuery(rule.term);
    if (!normalizedTerm) continue;

    const key = `${rule.mode}:${normalizedTerm}`;
    if (seen.has(key)) continue;
    seen.add(key);

    result.push({ mode: rule.mode, term: rule.term.trim(), normalizedTerm });
  }

  return result;
}
