import { z } from "zod";

import {
  PAGE_GROUP_EXPRESSION_MODE,
  PAGE_GROUP_RULE_FIELDS,
  PAGE_GROUP_RULE_MODES,
  normalizePageGroupText,
  type PageGroupRuleField,
  type PageGroupRuleMode,
} from "~~/shared/utils/page-group-match";
import type {
  PageGroupRuleInput,
  PageGroupRuleInputGroup,
} from "~~/shared/types/page-groups";

const pageGroupRuleLeafSchema = z.object({
  kind: z.literal("rule").optional(),
  field: z.enum(PAGE_GROUP_RULE_FIELDS),
  mode: z.enum(PAGE_GROUP_RULE_MODES),
  term: z.string().trim().min(1).max(500),
  not: z.boolean().optional(),
});

const pageGroupRuleGroupSchema: z.ZodType<PageGroupRuleInputGroup> = z.lazy(
  () =>
    z
      .object({
        kind: z.literal("group"),
        operator: z.enum(["and", "or"]),
        not: z.boolean().optional(),
        rules: z.array(pageGroupRuleSchema).min(1).max(50).default([]),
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

const pageGroupRuleSchema: z.ZodType<PageGroupRuleInput> = z.lazy(() =>
  z.union([pageGroupRuleLeafSchema, pageGroupRuleGroupSchema]),
);

export const pageGroupBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    rules: z.array(pageGroupRuleSchema).min(1).max(50),
  })
  .strict();

type NormalizedSerializedRuleNode =
  | {
      kind: "rule";
      field: PageGroupRuleField;
      mode: PageGroupRuleMode;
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
  input: PageGroupRuleInput,
  seen: Set<string>,
  depth = 0,
): NormalizedSerializedRuleNode | null {
  if (depth > 20) return null;

  if ((input as { kind?: string }).kind === "group") {
    const group = input as Extract<PageGroupRuleInput, { kind: "group" }>;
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

  const leaf = input as Extract<PageGroupRuleInput, { kind?: "rule" }>;
  const normalizedTerm = normalizePageGroupText(leaf.term);
  if (!normalizedTerm) return null;

  const term = leaf.term.trim();
  const key = `rule:${leaf.field}:${leaf.mode}:${normalizedTerm}:${leaf.not ? "not" : "pos"}`;
  if (seen.has(key)) return null;
  seen.add(key);

  return {
    kind: "rule",
    field: leaf.field,
    mode: leaf.mode,
    term,
    normalizedTerm,
    not: leaf.not,
  };
}

function normalizeSiblings(
  rules: ReadonlyArray<PageGroupRuleInput>,
  depth: number,
): NormalizedSerializedRuleNode[] {
  const seen = new Set<string>();
  return rules
    .map((rule) => normalizeRuleForStorage(rule, seen, depth))
    .filter((rule): rule is NormalizedSerializedRuleNode => rule !== null);
}

export type NormalizedPageGroupRule = {
  field: PageGroupRuleField;
  mode: PageGroupRuleMode | typeof PAGE_GROUP_EXPRESSION_MODE;
  term: string;
  normalizedTerm: string;
};

export function normalizePageGroupRules(
  rules: ReadonlyArray<PageGroupRuleInput>,
): NormalizedPageGroupRule[] {
  const normalizedRules = normalizeSiblings(rules, 0);

  if (normalizedRules.length === 0) return [];

  const root: NormalizedSerializedRuleNode = {
    kind: "group",
    operator: "or",
    rules: normalizedRules,
  };
  const serialized = JSON.stringify(root);

  return [
    {
      field: "url",
      mode: PAGE_GROUP_EXPRESSION_MODE,
      term: serialized,
      normalizedTerm: serialized,
    },
  ];
}
