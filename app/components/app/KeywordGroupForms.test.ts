/* Both rule forms, run for real against the server's storage normalisation,
   its DTO builders and the shared matcher: what is opened and saved must mean,
   and without a change be, what was stored. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  buildKeywordGroupSummary,
  matchGroupQueries,
  type KeywordGroupRecord,
} from "../../../server/services/groups/keyword-group-shared";
import { listTrackedKeywordGroupDtos } from "../../../server/services/serp/groups";
import {
  keywordGroupBodySchema,
  normalizeKeywordGroupRules,
} from "../../../server/utils/keyword-group-rule-input";
import type { KeywordGroupRuleInput } from "../../../shared/types/keyword-groups";
import * as match from "../../../shared/utils/keyword-group-match";
import * as normalize from "../../../shared/utils/keyword-query-normalize";
import {
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "../../../shared/utils/project-unassigned-keyword";
import * as format from "../../utils/prototype-format";
import * as queryLabels from "../../utils/query-label";
import * as saveAsGroup from "../../utils/save-as-group";
import * as rows from "../../utils/rule-rows";
import { serpGroupRuleTree } from "../../utils/serp-group-rule-tree";
import { loadSfc, vue } from "../../test/load-sfc";

/* The DTO builders are real; only what would reach the database is replaced. */
const serpDb = vi.hoisted(() => ({
  ruleRows: [] as Array<{
    groupId: number;
    mode: string;
    term: string;
    normalizedTerm: string;
  }>,
}));
vi.mock("#server/repositories/keyword-group.repo", () => ({}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: async () => [],
}));
vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  listByProject: async () => [
    { id: 1, cuid: "serpgroup", name: "Gruppe", createdAt: new Date(0) },
  ],
  listRulesByGroupIds: async () => serpDb.ruleRows,
}));
vi.mock("../../../server/services/serp/list", () => ({
  listTrackedKeywordDtos: async () => [],
}));

type Draft = {
  kind: "group" | "rule";
  operator?: "and" | "or";
  not: boolean;
  mode?: string;
  term?: string;
  rules?: Draft[];
};

type FormState = {
  draft: { value: Draft };
  simpleMode: { value: boolean };
  simpleBlocked: { value: boolean };
  submit: () => void;
  previewNames: { value: string[] };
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
  props?: Record<string, unknown>,
) {
  const component = (await loadSfc(`app/components/app/${form.name}.vue`, {
    modules,
    globals: { useI18n: () => ({ t: (key: string) => key }) },
  })) as unknown as {
    setup: (props: object, context: object) => FormState;
  };
  const saved: KeywordGroupRuleInput[][] = [];
  const state = component.setup(
    props ??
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
      /* Sent as the rules themselves: storing adds the "or" group again. */
      expect(payload).toEqual([leaf("a"), leaf("b")]);
      expect(store(payload)).toEqual(tree);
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

/* The simple editor holds one list of rules. */
describe.each(FORMS)("$name switching to the simple editor", (form) => {
  const switchToSimple = async (state: FormState) => {
    state.simpleMode.value = true;
    await vue.nextTick();
    await vue.nextTick();
  };

  it.each([
    [
      "a subgroup",
      [group("or", [leaf("a"), group("and", [leaf("b"), leaf("c")])])],
    ],
    [
      "a negated subgroup",
      [group("and", [leaf("a"), group("or", [leaf("b"), leaf("c")], true)])],
    ],
    [
      "a negated wrapper",
      [group("or", [group("and", [leaf("a"), leaf("b")])], true)],
    ],
    [
      "two subgroups",
      [
        group("or", [
          group("and", [leaf("a"), leaf("b")]),
          group("and", [leaf("c")], true),
        ]),
      ],
    ],
  ])("is refused with %s, and saving changes nothing", async (_, rules) => {
    const tree = store(rules);
    const { state, save } = await openForm(form, tree);
    const before = save();
    const draft = JSON.stringify(state.draft.value);
    expect(state.simpleMode.value).toBe(false);
    expect(state.simpleBlocked.value).toBe(true);

    await switchToSimple(state);

    expect(state.simpleMode.value).toBe(false);
    expect(JSON.stringify(state.draft.value)).toBe(draft);
    expect(save()).toEqual(before);
    expect(store(save())).toEqual(tree);
  });

  it("is offered again once the subgroup is removed", async () => {
    const { state, save } = await openForm(
      form,
      store([group("or", [leaf("a"), group("and", [leaf("b"), leaf("c")])])]),
    );

    state.treeActions.removeNode([1]);
    await vue.nextTick();
    expect(state.simpleBlocked.value).toBe(false);
    const before = matched(store(save()));
    await switchToSimple(state);

    expect(state.simpleMode.value).toBe(true);
    expect(matched(store(save()))).toEqual(before);
  });

  /* A row without a term is not saved, so it must not decide the matter, and
     dropping it with its group must not turn AND into OR. */
  it("ignores a subgroup that holds no term", async () => {
    const { state, save } = await openForm(
      form,
      store([
        group("or", [
          group("and", [leaf("a"), leaf("b")]),
          group("and", [leaf("c")]),
        ]),
      ]),
    );
    state.draft.value.rules![1]!.rules![0]!.term = "  ";
    await vue.nextTick();
    expect(state.simpleBlocked.value).toBe(false);
    const before = save();

    await switchToSimple(state);

    expect(state.simpleMode.value).toBe(true);
    expect(state.draft.value.operator).toBe("and");
    expect(save()).toEqual(before);
  });

  it("keeps the negation of a flat group", async () => {
    const tree = store([group("or", [leaf("a"), leaf("b", true)], true)]);
    const { state, save } = await openForm(form, tree);
    state.simpleMode.value = false;
    await vue.nextTick();
    expect(state.simpleBlocked.value).toBe(false);

    await switchToSimple(state);

    expect(state.simpleMode.value).toBe(true);
    expect(state.draft.value.not).toBe(true);
    expect(matched(store(save()))).toEqual(matched(tree));
  });
});

describe("KeywordGroupForm with a group that arrives later", () => {
  it("does not flatten a nested one in the simple editor", async () => {
    const nested = store([
      group("or", [leaf("a"), group("and", [leaf("b"), leaf("c")], true)]),
    ]);
    const props = vue.reactive({
      queries: [],
      variant: "drawer",
      initial: { name: "Flach", ruleTree: store([leaf("a")]), rules: [] },
    });
    const { state, save } = await openForm(
      FORMS[0]!,
      [],
      {},
      props as Record<string, unknown>,
    );
    expect(state.simpleMode.value).toBe(true);

    props.initial = { name: "Verschachtelt", ruleTree: nested, rules: [] };
    await vue.nextTick();
    await vue.nextTick();

    expect(state.simpleMode.value).toBe(false);
    expect(store(save())).toEqual(nested);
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

/* ── Load, save without a change, compare what is stored ─────────────── */

type StoredRow = { mode: string; term: string; normalizedTerm: string };

const storedLeaf = (term: string, mode = "contains", not?: true) => ({
  kind: "rule",
  mode,
  term,
  normalizedTerm: term,
  ...(not ? { not } : {}),
});
const storedGroup = (
  operator: "and" | "or",
  children: object[],
  not?: true,
) => ({
  kind: "group",
  operator,
  ...(not ? { not } : {}),
  rules: children,
});
const exprRow = (node: object): StoredRow => {
  const term = JSON.stringify(node);
  return { mode: "expr", term, normalizedTerm: term };
};
const flatRow = (term: string, mode = "contains"): StoredRow => ({
  mode,
  term,
  normalizedTerm: term,
});
const asRecord = (ruleRows: StoredRow[]) =>
  ({
    id: 1,
    cuid: "group",
    name: "Gruppe",
    rules: ruleRows.map((row, index) => ({
      ...row,
      id: index + 1,
      cuid: `rule${index}`,
      groupId: 1,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    })),
  }) as KeywordGroupRecord;

/** What travels over HTTP. */
const json = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T;

const LOADERS = [
  {
    ...FORMS[0]!,
    /* GET group -> the detail page hands the DTO to the form as it is. */
    load: async (ruleRows: StoredRow[]) => ({
      initial: json(
        buildKeywordGroupSummary({
          group: asRecord(ruleRows),
          matched: [],
          capped: false,
          metricsByQuery: new Map(),
        }),
      ),
    }),
  },
  {
    ...FORMS[1]!,
    /* GET group list -> the detail page's mapping -> the form. */
    load: async (ruleRows: StoredRow[]) => {
      serpDb.ruleRows = ruleRows.map((row) => ({ ...row, groupId: 1 }));
      const [dto] = json(await listTrackedKeywordGroupDtos(1, "example.com"));
      return {
        initial: { name: dto!.name, ruleTree: serpGroupRuleTree(dto!.rules) },
      };
    },
  },
];

type Loader = (typeof LOADERS)[number];

async function loadAndSave(loader: Loader, ruleRows: StoredRow[]) {
  const opened = await openForm(loader, [], await loader.load(ruleRows));
  const body = keywordGroupBodySchema.parse(
    json({ name: "Gruppe", rules: opened.save() }),
  );
  return { ...opened, saved: normalizeKeywordGroupRules(body.rules) };
}

/** Saved twice without a change: the stored term never moves. */
async function expectUnchanged(loader: Loader, term: string) {
  let ruleRows = [exprRow(JSON.parse(term))];
  for (let round = 0; round < 2; round += 1) {
    const { saved } = await loadAndSave(loader, ruleRows);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.term).toBe(term);
    ruleRows = saved;
  }
}

/** Operators, negations and leaves, as the editor or the store holds them. */
const draftShape = (node: Draft): unknown =>
  node.kind === "rule"
    ? `${node.not ? "!" : ""}${node.mode}:${node.term}`
    : {
        operator: node.operator,
        ...(node.not ? { not: true } : {}),
        rules: node.rules!.map(draftShape),
      };

const NESTED = JSON.stringify(
  storedGroup("or", [
    storedGroup("or", [
      storedGroup("and", [storedLeaf("hochzeit"), storedLeaf("jena")]),
      storedGroup("and", [
        storedLeaf("hochzeit"),
        storedLeaf("standesamt", "starts_with"),
      ]),
    ]),
  ]),
);
/* No rule repeats here, so the duplicate removal never touched it. */
const NEGATED = JSON.stringify(
  storedGroup("or", [
    storedGroup("and", [
      storedLeaf("hochzeit"),
      storedGroup("or", [storedLeaf("preise"), storedLeaf("kosten")], true),
      storedLeaf("hochzeit", "exact", true),
    ]),
  ]),
);
const NESTED_AND_NEGATED = JSON.stringify(
  storedGroup("or", [
    storedGroup("or", [
      storedGroup("and", [
        storedLeaf("hochzeit"),
        storedLeaf("preise", "contains", true),
      ]),
      storedGroup(
        "and",
        [
          storedLeaf("hochzeit"),
          storedGroup(
            "or",
            [storedLeaf("jena"), storedLeaf("weimar", "ends_with")],
            true,
          ),
        ],
        true,
      ),
    ]),
  ]),
);
/* Several rules were sent at once: the outer "or" holds them directly. */
const UNWRAPPED = JSON.stringify(
  storedGroup("or", [
    storedGroup("and", [storedLeaf("hochzeit"), storedLeaf("jena")]),
    storedGroup(
      "or",
      [storedLeaf("preise"), storedLeaf("kosten", "contains", true)],
      true,
    ),
  ]),
);

describe.each(LOADERS)("$name load and save without a change", (loader) => {
  it.each([
    ["nested rules with a repeat in another branch", NESTED],
    ["a negated group and a negated rule", NEGATED],
    ["nested and negated groups with a repeat", NESTED_AND_NEGATED],
    ["nested and negated groups right below the outer one", UNWRAPPED],
    [
      "a single rule right below the outer group",
      JSON.stringify(storedGroup("or", [storedLeaf("a")])),
    ],
  ])("keeps %s string-identical", async (_label, term) => {
    await expectUnchanged(loader, term);
  });

  it.each([
    ["NESTED", NESTED],
    ["NEGATED", NEGATED],
    ["NESTED_AND_NEGATED", NESTED_AND_NEGATED],
    ["UNWRAPPED", UNWRAPPED],
  ])("opens %s in the nested editor, nothing lost", async (_label, term) => {
    const { state } = await loadAndSave(loader, [exprRow(JSON.parse(term))]);
    const stored = JSON.parse(term) as Draft;
    /* An outer group around one group says nothing and is not shown. */
    const shown = stored.rules!.length === 1 ? stored.rules![0]! : stored;

    expect(state.simpleMode.value).toBe(false);
    expect(draftShape(state.draft.value)).toEqual(
      draftShape(
        json(
          match.toKeywordGroupRuleNodes([exprRow(shown)])[0]!,
        ) as unknown as Draft,
      ),
    );
  });

  /* Rows from before the single expression row. Saving turns them into one,
     which has to match the same and then stay put. */
  it.each([
    ["one flat row", [flatRow("a", "exact")]],
    ["several flat rows", [flatRow("a"), flatRow("b", "starts_with")]],
    [
      "several expression rows",
      [
        exprRow(storedGroup("and", [storedLeaf("a"), storedLeaf("b")])),
        exprRow(storedGroup("and", [storedLeaf("a"), storedLeaf("c")], true)),
      ],
    ],
    [
      "a flat row beside an expression row",
      [
        flatRow("c"),
        exprRow(storedGroup("and", [storedLeaf("a"), storedLeaf("b")])),
      ],
    ],
  ])("turns %s into one stable expression", async (_label, legacy) => {
    const first = await loadAndSave(loader, legacy);

    expect(first.saved).toHaveLength(1);
    const root = JSON.parse(first.saved[0]!.term) as Draft;
    expect(root.operator).toBe("or");
    /* One level per stored row, no extra wrapper around them. */
    expect(root.rules).toHaveLength(legacy.length);
    expect(matched(match.toKeywordGroupRuleNodes(first.saved))).toEqual(
      matched(match.toKeywordGroupRuleNodes(legacy)),
    );
    await expectUnchanged(loader, first.saved[0]!.term);
  });
});

describe("KeywordGroupForm as a card with nested rules", () => {
  it("opens them nested and saves them unchanged", async () => {
    const loader = LOADERS[0]!;
    const { state, save } = await openForm(loader, [], {
      ...(await loader.load([exprRow(JSON.parse(NEGATED))])),
      variant: "card",
    });

    expect(state.simpleMode.value).toBe(false);
    expect(normalizeKeywordGroupRules(save())[0]!.term).toBe(NEGATED);
  });
});

describe("the SERP group detail page", () => {
  it("builds the form's rule tree with the tested mapping", () => {
    const page = readFileSync(
      "app/pages/project/[project]/serp-tracking/keywords/groups/[groupId].vue",
      "utf8",
    );
    expect(page).toContain("serpGroupRuleTree(listed.rules)");
  });
});

/* ── The row for clicks without a search query ───────────────────────── */

/* A search query someone really typed; only the app's own row is special. */
const REAL_QUERY = "nicht zugeordnet";
const SAVED_CANDIDATES = [
  {
    cuid: "unassigned",
    query: UNASSIGNED_KEYWORD_QUERY,
    normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  },
  ...[REAL_QUERY, "hochzeit jena", "xyz"].map((query) => ({
    cuid: query,
    query,
    normalizedQuery: query,
  })),
];
const LISTED_QUERIES = SAVED_CANDIDATES.map(({ query }) => ({ query }));

describe("the unassigned row", () => {
  it.each([
    ["contains zugeordnet", leaf("zugeordnet"), [REAL_QUERY]],
    ["contains unassigned", leaf("unassigned"), []],
    ["contains rankheld", leaf("rankheld"), []],
    ["not contains xyz", leaf("xyz", true), [REAL_QUERY, "hochzeit jena"]],
    [
      "a negated group",
      group("or", [leaf("xyz"), leaf("hochzeit")], true),
      [REAL_QUERY],
    ],
  ])(
    "is in no group, preview and saved group alike: %s",
    async (_label, rule, expected) => {
      const ruleRows = normalizeKeywordGroupRules([rule]);
      const saved = matchGroupQueries(
        asRecord(ruleRows),
        SAVED_CANDIDATES,
      ).matched.map((candidate) => candidate.query);
      const { state } = await openForm(LOADERS[0]!, [], {
        ...(await LOADERS[0]!.load(ruleRows)),
        queries: LISTED_QUERIES,
      });

      expect(saved).toEqual(expected);
      expect(state.previewNames.value).toEqual(expected);
    },
  );

  it("is left ungrouped by the matcher behind the 'Ungruppiert' bucket", () => {
    const nodes = match.toKeywordGroupRuleNodes(
      normalizeKeywordGroupRules([leaf("xyz", true)]),
    );
    const ungrouped = LISTED_QUERIES.filter(
      ({ query }) =>
        !match.candidateMatchesRuleNodes(
          {
            query,
            normalizedQuery: normalize.normalizeProjectKeywordQuery(query),
          },
          nodes,
        ),
    );

    expect(ungrouped.map(({ query }) => query)).toEqual([
      UNASSIGNED_KEYWORD_QUERY,
      "xyz",
    ]);
  });

  it("is judged by that matcher on the queries page", () => {
    const page = readFileSync(
      "app/pages/project/[project]/search-console/queries.vue",
      "utf8",
    );
    expect(page).toContain("!candidateMatchesRuleNodes(");
    expect(page).not.toContain("queryMatchesRuleNodes");
  });
});
