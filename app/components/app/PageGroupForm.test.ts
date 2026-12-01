/* The page group form, run for real against the server's storage normalisation,
   its rule tree DTOs and the shared matcher: a save without changes must leave
   the stored rules as they were. */
import { describe, expect, it } from "vitest";
import { toPageGroupRuleNodeDtos } from "../../../server/services/groups/page-group-presentation";
import { normalizePageGroupRules } from "../../../server/utils/page-group-rule-input";
import type { PageGroupRuleInput } from "../../../shared/types/page-groups";
import * as match from "../../../shared/utils/page-group-match";
import * as format from "../../utils/prototype-format";
import * as rows from "../../utils/rule-rows";
import { loadSfc, vue } from "../../test/load-sfc";

type FormState = {
  submit: () => void;
  previewNames: { value: string[] };
  treeActions: {
    addGroup: (path: number[]) => void;
    addRule: (path: number[]) => void;
    removeNode: (path: number[]) => void;
    setRuleField: (path: number[], field: "url" | "title") => void;
    setRuleTerm: (path: number[], term: string) => void;
    toggleGroupNot: (path: number[]) => void;
  };
};

const leaf = (
  term: string,
  not?: true,
  field: "url" | "title" = "url",
): PageGroupRuleInput => ({
  field,
  mode: "contains",
  term,
  ...(not ? { not } : {}),
});
const group = (
  operator: "and" | "or",
  rules: PageGroupRuleInput[],
  not?: true,
): PageGroupRuleInput => ({
  kind: "group",
  operator,
  rules,
  ...(not ? { not } : {}),
});

/** The one stored expression of these rules. */
const store = (rules: PageGroupRuleInput[]) =>
  normalizePageGroupRules(rules)[0]!.term;
const storedRows = (term: string) => [
  {
    id: 1,
    groupId: 1,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    cuid: "rule",
    field: "url",
    mode: match.PAGE_GROUP_EXPRESSION_MODE,
    term,
    normalizedTerm: term,
  },
];

/** The shape of a stored expression without the derived term. */
type Shape = string | { operator: string; not?: boolean; rules: Shape[] };
const shape = (node: match.PageGroupRuleTreeNode): Shape =>
  node.kind === "rule"
    ? `${node.not ? "!" : ""}${node.field}:${node.term}`
    : {
        operator: node.operator,
        ...(node.not ? { not: true } : {}),
        rules: node.rules.map(shape),
      };
const storedShape = (term: string) => shape(JSON.parse(term));

const PAGES = [
  "",
  "a",
  "b",
  "c",
  "d",
  "a b",
  "a c",
  "b c",
  "a b c",
  "a b c d",
  "x",
].flatMap((url, index) =>
  ["", "a", "b", "c"].map((title) => ({
    id: `${index}-${title}`,
    url: `/${url}`,
    title: `${url}|${title}`,
  })),
);
const matched = (term: string) =>
  match.filterPagesByRuleNodes(
    PAGES,
    match.toPageGroupRuleNodes(storedRows(term)),
  ).matched;

const modules = {
  "~/components/ui/input": { Input: {} },
  "~/components/ui/label": { Label: {} },
  "./KeywordGroupRuleBuilderNode.vue": { default: {} },
  "~~/shared/utils/page-group-match": match,
  "~/utils/prototype-format": format,
  "~/utils/rule-rows": rows,
};

async function openForm(term: string | null) {
  const component = (await loadSfc("app/components/app/PageGroupForm.vue", {
    modules,
    globals: {
      useI18n: () => ({ t: (key: string) => key }),
    },
  })) as unknown as {
    setup: (props: object, context: object) => FormState;
  };
  const saved: PageGroupRuleInput[][] = [];
  const state = component.setup(
    vue.reactive({
      variant: "drawer",
      pages: PAGES,
      initial: term
        ? {
            name: "Gruppe",
            ruleTree: toPageGroupRuleNodeDtos(storedRows(term)),
            rules: [],
          }
        : null,
    }),
    {
      expose: () => {},
      emit: (event: string, payload: { rules: PageGroupRuleInput[] }) => {
        if (event === "submit") saved.push(payload.rules);
      },
    },
  );
  const save = () => {
    state.submit();
    return JSON.parse(JSON.stringify(saved.at(-1))) as PageGroupRuleInput[];
  };
  return { state, save };
}

/** Saved twice without a change: the stored term never moves. */
async function expectUnchanged(term: string) {
  let current = term;
  for (let round = 0; round < 2; round += 1) {
    const { state, save } = await openForm(current);
    expect(state.previewNames.value).toEqual(
      matched(current).map((page) => page.title || page.url),
    );
    current = store(save());
    expect(current).toBe(term);
  }
}

describe("PageGroupForm round trip", () => {
  it("keeps nested rules, with the same leaf in two groups", async () => {
    const term = store([
      group("and", [leaf("a"), leaf("b", undefined, "title")]),
      group("and", [leaf("a"), leaf("c")]),
    ]);

    expect(storedShape(term)).toEqual({
      operator: "or",
      rules: [
        { operator: "and", rules: ["url:a", "title:b"] },
        { operator: "and", rules: ["url:a", "url:c"] },
      ],
    });
    await expectUnchanged(term);
  });

  it("keeps a negated rule and a negated group, also with one rule", async () => {
    const term = store([
      group("and", [leaf("a"), leaf("b", true)]),
      group("and", [leaf("c")], true),
      group("or", [leaf("d"), leaf("a", true, "title")], true),
    ]);

    expect(storedShape(term)).toEqual({
      operator: "or",
      rules: [
        { operator: "and", rules: ["url:a", "!url:b"] },
        { operator: "and", not: true, rules: ["url:c"] },
        { operator: "or", not: true, rules: ["url:d", "!title:a"] },
      ],
    });
    await expectUnchanged(term);
  });

  it.each([
    ["one rule", [leaf("a")]],
    ["alternatives", [leaf("a"), leaf("b")]],
    ["all of them", [group("and", [leaf("a"), leaf("b")])]],
    ["a negated rule on its own", [leaf("a", true)]],
    ["a negated group on its own", [group("and", [leaf("a")], true)]],
    ["negated alternatives", [group("or", [leaf("a"), leaf("b")], true)]],
    [
      "a wrapped single rule beside another",
      [leaf("a"), group("or", [leaf("b")])],
    ],
    [
      "groups three levels deep",
      [
        leaf("d"),
        group("and", [
          leaf("a"),
          group("or", [leaf("b"), group("and", [leaf("c"), leaf("a")], true)]),
        ]),
      ],
    ],
  ])("keeps %s", async (_label, input) => {
    await expectUnchanged(store(input));
  });

  it("may shrink repeated wrappers without changing what matches", async () => {
    const term = store([
      group("or", [group("or", [group("and", [leaf("a"), leaf("b")])])]),
    ]);

    const { save } = await openForm(term);
    const next = store(save());

    expect(storedShape(next)).toEqual({
      operator: "or",
      rules: [{ operator: "and", rules: ["url:a", "url:b"] }],
    });
    expect(matched(next)).toEqual(matched(term));
  });
});

describe("PageGroupForm editing", () => {
  it("starts a new group as alternatives with one empty URL rule", async () => {
    const { state, save } = await openForm(null);
    state.treeActions.setRuleTerm([0], " /blog/ ");
    (state as unknown as { name: { value: string } }).name.value = "Blog";

    expect(save()).toEqual([
      { field: "url", mode: "contains", term: "/blog/" },
    ]);
  });

  it("drops empty rules and empty groups from what it saves", async () => {
    const term = store([leaf("a"), leaf("b")]);
    const { state, save } = await openForm(term);

    state.treeActions.addRule([]);
    state.treeActions.addGroup([]);
    state.treeActions.toggleGroupNot([3]);

    expect(store(save())).toBe(term);
  });

  it("changes the field of a nested rule and adds no group below one", async () => {
    const { state, save } = await openForm(
      store([group("and", [leaf("a"), leaf("b")]), leaf("c")]),
    );

    state.treeActions.setRuleField([0, 1], "title");
    state.treeActions.addGroup([0]);

    expect(storedShape(store(save()))).toEqual({
      operator: "or",
      rules: [{ operator: "and", rules: ["url:a", "title:b"] }, "url:c"],
    });
  });
});
