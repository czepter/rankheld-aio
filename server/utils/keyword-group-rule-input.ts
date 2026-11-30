import { z } from "zod";

import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  KEYWORD_GROUP_EXPRESSION_MODE,
  KEYWORD_GROUP_RULE_MODES,
  type KeywordGroupRuleMode,
} from "~~/shared/utils/keyword-group-match";
import type {
  KeywordGroupRuleInput,
  KeywordGroupRuleInputGroup,
} from "~~/shared/types/keyword-groups";

const keywordGroupRuleLeafSchema = z.object({
  kind: z.literal("rule").optional(),
  mode: z.enum(KEYWORD_GROUP_RULE_MODES),
  term: z.string().trim().min(1).max(200),
  not: z.boolean().optional(),
});

const keywordGroupRuleGroupSchema: z.ZodType<KeywordGroupRuleInputGroup> =
  z.lazy(() =>
    z
      .object({
        kind: z.literal("group"),
        operator: z.enum(["and", "or"]),
        not: z.boolean().optional(),
        rules: z.array(keywordGroupRuleSchema).min(1).max(50).default([]),
      })
      .superRefine((value, ctx) => {
        if (value.rules.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "A group must contain at least one rule",
          });
        }
      }),
  );

const keywordGroupRuleSchema: z.ZodType<KeywordGroupRuleInput> = z.lazy(() =>
  z.union([keywordGroupRuleLeafSchema, keywordGroupRuleGroupSchema]),
);

/** Request body shared by create (POST) and replace (PUT). */
export const keywordGroupBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    rules: z.array(keywordGroupRuleSchema).min(1).max(50),
  })
  .strict();

type NormalizedSerializedRuleNode =
  | {
      kind: "rule";
      mode: KeywordGroupRuleMode;
      term: string;
      normalizedTerm: string;
      not?: boolean;
    }
  | {
      kind: "group";
      operator: "and" | "or";
      not?: boolean;
      rules: NormalizedSerializedRuleNode[];
    };

/** `seen` holds the siblings only: a repeat in another branch means something. */
function normalizeRuleForStorage(
  input: KeywordGroupRuleInput,
  seen: Set<string>,
  depth = 0,
): NormalizedSerializedRuleNode | null {
  if (depth > 20) return null;

  if ((input as { kind?: string }).kind === "group") {
    const group = input as Extract<KeywordGroupRuleInput, { kind: "group" }>;
    const rules = normalizeSiblings(group.rules, depth + 1);

    if (rules.length === 0) return null;

    const node: NormalizedSerializedRuleNode = {
      kind: "group",
      operator: group.operator,
      not: group.not,
      rules,
    };

    const key = JSON.stringify(node);
    if (seen.has(key)) return null;
    seen.add(key);

    return node;
  }

  const leaf = input as Extract<KeywordGroupRuleInput, { kind?: "rule" }>;
  const normalizedTerm = normalizeProjectKeywordQuery(leaf.term);
  if (!normalizedTerm) return null;

  const term = leaf.term.trim();
  const key = `rule:${leaf.mode}:${normalizedTerm}:${leaf.not ? "not" : "pos"}`;
  if (seen.has(key)) return null;
  seen.add(key);

  return {
    kind: "rule",
    mode: leaf.mode,
    term,
    normalizedTerm,
    not: leaf.not,
  };
}

function normalizeSiblings(
  rules: ReadonlyArray<KeywordGroupRuleInput>,
  depth: number,
): NormalizedSerializedRuleNode[] {
  const seen = new Set<string>();
  return rules
    .map((rule) => normalizeRuleForStorage(rule, seen, depth))
    .filter((rule): rule is NormalizedSerializedRuleNode => rule !== null);
}

export type NormalizedKeywordGroupRule = {
  mode: KeywordGroupRuleMode | typeof KEYWORD_GROUP_EXPRESSION_MODE;
  term: string;
  normalizedTerm: string;
};

/**
 * Normalize each rule and collapse it into one serialized tree row for storage.
 *
 * - deduplicates identical sibling leaves/groups
 * - drops empty terms/invalid branches
 * - rejects expressions exceeding depth/child bounds (validated by Zod first)
 */
export function normalizeKeywordGroupRules(
  rules: ReadonlyArray<KeywordGroupRuleInput>,
): NormalizedKeywordGroupRule[] {
  const normalizedRules = normalizeSiblings(rules, 0);

  if (normalizedRules.length === 0) return [];

  const root: NormalizedSerializedRuleNode = {
    kind: "group",
    operator: "or",
    rules: normalizedRules,
  };

  const serialized = JSON.stringify(root);
  if (!serialized) return [];

  return [
    {
      mode: KEYWORD_GROUP_EXPRESSION_MODE,
      term: serialized,
      normalizedTerm: serialized,
    },
  ];
}
