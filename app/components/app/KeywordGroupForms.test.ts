/* Both rule forms, run for real against the server's storage normalisation and
   the shared matcher: what is opened and saved must mean what was stored. */
import { describe, expect, it } from "vitest";
import { normalizeKeywordGroupRules } from "../../../server/utils/keyword-group-rule-input";
import type { KeywordGroupRuleInput } from "../../../shared/types/keyword-groups";
import * as match from "../../../shared/utils/keyword-group-match";
import * as normalize from "../../../shared/utils/keyword-query-normalize";
import * as format from "../../utils/prototype-format";
import * as queryLabels from "../../utils/query-label";
import * as saveAsGroup from "../../utils/save-as-group";
import * as rows from "../../utils/rule-rows";
import { loadSfc, vue } from "../../test/load-sfc";

type Draft = {
  kind: "group" | "rule";
  operator?: "and" | "or";
  not: boolean;
  rules?: Draft[];
};

type FormState = {
  draft: { value: Draft };
  simpleMode: { value: boolean };
  submit: () => void;
  treeActions: { removeNode: (path: number[]) => void };
};

const leaf = (term: string, not?: true): KeywordGroupRuleInput => ({
  mode: "contains",
  term,
  ...(not ? { not } : {}),
});
const group = (
  operator: "and" | "or",
  rules: KeywordGroupRuleInput[],
  not?: true,
): KeywordGroupRuleInput => ({
  kind: "group",
  operator,
  rules,
  ...(not ? { not } : {}),
});

/** What the API reads back after these rules were saved. */
const store = (rules: KeywordGroupRuleInput[]) =>
  match.toKeywordGroupRuleNodes(normalizeKeywordGroupRules(rules));

const QUERIES = ["", "a", "b", "c", "a b", "a c", "b c", "a b c", "x"];
const matched = (tree: match.KeywordGroupRuleTreeNode[]) =>
  QUERIES.filter((query) => match.queryMatchesRuleNodes(query, tree));

const modules = {
  "~/components/ui/input": { Input: {} },
  "~/components/ui/label": { Label: {} },
  "./KeywordGroupRuleBuilderNode.vue": { default: {} },
  "~~/shared/utils/keyword-group-match": match,
  "~~/shared/utils/keyword-query-normalize": normalize,
  "~/utils/prototype-format": format,
  "~/utils/query-label": queryLabels,
  "~/utils/rule-rows": rows,
  "~/utils/save-as-group": saveAsGroup,
};

const FORMS = [
  { name: "KeywordGroupForm", props: { queries: [], variant: "drawer" } },
  { name: "TrackedKeywordGroupForm", props: { variant: "drawer" } },
];

async function openForm(
  form: (typeof FORMS)[number],
  ruleTree: match.KeywordGroupRuleTreeNode[],
  extraProps: Record<string, unknown> = {},
) {
  const component = (await loadSfc(`app/components/app/${form.name}.vue`, {
    modules,
    globals: { useI18n: () => ({ t: (key: string) => key }) },
  })) as unknown as {
    setup: (props: object, context: object) => FormState;
  };
  const saved: KeywordGroupRuleInput[][] = [];
  const state = component.setup(
    vue.reactive({
      ...form.props,
      initial: { name: "Gruppe", ruleTree, rules: [] },
      ...extraProps,
    }),
    {
      expose: () => {},
      emit: (event: string, payload: { rules: KeywordGroupRuleInput[] }) => {
        if (event === "submit") saved.push(payload.rules);
      },
    },
  );
  const save = () => {
    state.submit();
    return JSON.parse(JSON.stringify(saved.at(-1))) as KeywordGroupRuleInput[];
  };
  return { state, save };
}

describe.each(FORMS)("$name", (form) => {
  it("keeps a flat group flat over repeated saves without changes", async () => {
    const flat = group("or", [leaf("a"), leaf("b")]);
    /* A seeded row: the stored wrapper holds the rules directly. */
    let tree = store([leaf("a"), leaf("b")]);

    for (let round = 0; round < 3; round += 1) {
      const { state, save } = await openForm(form, tree);
      expect(state.simpleMode.value).toBe(true);
      expect(state.draft.value.rules!.map((node) => node.kind)).toEqual([
        "rule",
        "rule",
      ]);
      const payload = save();
      expect(payload).toEqual([flat]);
      tree = store(payload);
      expect(rows.hasNestedRules(tree)).toBe(false);
      expect(rows.ruleRows(tree).map((row) => [row.kind, row.depth])).toEqual([
        ["rule", 0],
        ["rule", 0],
      ]);
    }
  });

  it("opens rules that earlier saves wrapped several times", async () => {
    const { state, save } = await openForm(
      form,
      store([
        group("or", [group("or", [group("and", [leaf("a"), leaf("b")])])]),
      ]),
    );

    expect(state.simpleMode.value).toBe(true);
    expect(state.draft.value.operator).toBe("and");
    expect(save()).toEqual([group("and", [leaf("a"), leaf("b")])]);
  });

  it.each([
    ["alternatives", [leaf("a"), leaf("b")]],
    ["all of them", [group("and", [leaf("a"), leaf("b", true)])]],
    ["a negated group", [group("or", [leaf("a"), leaf("b")], true)]],
    [
      "a wrapped negated group",
      [group("or", [group("and", [leaf("a"), leaf("b")], true)])],
    ],
    [
      "a negated wrapper",
      [group("or", [group("and", [leaf("a"), leaf("b")])], true)],
    ],
    [
      "a negated negated wrapper",
      [group("and", [group("and", [leaf("a"), leaf("b")], true)], true)],
    ],
    ["a negated single rule", [group("or", [leaf("a")], true)]],
    [
      "nested groups",
      [group("or", [leaf("a"), group("and", [leaf("b"), leaf("c")])])],
    ],
  ])("saves %s without changing what matches", async (_label, input) => {
    const tree = store(input);
    const { save } = await openForm(form, tree);

    expect(matched(store(save()))).toEqual(matched(tree));
  });

  it("keeps the inner operator when a lone subgroup is made simple", async () => {
    const { state, save } = await openForm(
      form,
      store([leaf("c"), group("and", [leaf("a"), leaf("b")])]),
    );
    expect(state.simpleMode.value).toBe(false);

    /* Removing the sibling leaves the editor with a wrapper of its own. */
    state.treeActions.removeNode([0]);
    state.simpleMode.value = true;
    await vue.nextTick();

    expect(save()).toEqual([group("and", [leaf("a"), leaf("b")])]);
  });
});

describe("KeywordGroupForm as a card", () => {
  it("does not turn a wrapped AND group into alternatives", async () => {
    const { save } = await openForm(
      FORMS[0]!,
      store([group("and", [leaf("a"), leaf("b")])]),
      { variant: "card" },
    );

    expect(save()).toEqual([group("and", [leaf("a"), leaf("b")])]);
  });
});
