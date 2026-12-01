<script setup lang="ts">
import { computed, ref, watch } from "vue";

import type { QueryRow } from "~/composables/useProjectData";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { queryLabel } from "~/utils/query-label";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  KEYWORD_GROUP_MATCH_CAP,
  type KeywordGroupRuleMode,
  type KeywordGroupRuleTreeNode,
  filterQueriesByRuleNodes,
} from "~~/shared/utils/keyword-group-match";
import type {
  DraftKeywordGroupRuleActions,
  DraftKeywordGroupRuleGroup,
  DraftKeywordGroupRuleNode,
  DraftKeywordGroupRuleLeaf,
} from "~/components/app/KeywordGroupRuleBuilderNode.types";
import AppKeywordGroupRuleBuilderNode from "./KeywordGroupRuleBuilderNode.vue";
import { formatInt } from "~/utils/prototype-format";
import type { SectionState } from "~/utils/section-state";
import {
  GROUP_NAME_MAX,
  type KeywordGroupPrefill,
} from "~/utils/save-as-group";
import {
  collapseRuleWrappers,
  hasNestedRules,
  ruleListToSend,
  simpleRuleDraft,
} from "~/utils/rule-rows";
import type {
  KeywordGroupDetail,
  KeywordGroupRuleInput,
  KeywordGroupRuleNodeDto,
} from "~~/shared/types/keyword-groups";

const props = defineProps<{
  queries: QueryRow[];
  initial?: KeywordGroupDetail | null;
  /** Starts a new group with this name and one "contains" rule. */
  prefill?: KeywordGroupPrefill;
  submitting?: boolean;
  errorMessage?: string | null;
  /** How the list behind the match preview stands; ready without it. */
  previewState?: SectionState;
  /** What the preview was matched against, if that is not the whole list. */
  previewNote?: string;
  /** In a drawer the form brings no card or heading of its own. */
  variant?: "card" | "drawer";
}>();

const emit = defineEmits<{
  submit: [payload: { name: string; rules: KeywordGroupRuleInput[] }];
  cancel: [];
}>();

const { t } = useI18n();

const isDrawer = computed(() => props.variant === "drawer");

/** The two words that join rules, as the help text names them. */
const operatorWords = computed(() => ({
  and: t("detail.ruleEditor.and"),
  or: t("detail.ruleEditor.or"),
}));

const name = ref("");
const idSeed = ref(0);
/* Nested rules open in the nested editor: the simple one would flatten them. */
const simpleMode = ref(!hasNestedRules(props.initial?.ruleTree ?? []));
const draft = ref<DraftKeywordGroupRuleGroup | null>(null);

const nextNodeId = (prefix: "group" | "rule") => `${prefix}-${++idSeed.value}`;

const createLeaf = (): DraftKeywordGroupRuleLeaf => ({
  kind: "rule",
  id: nextNodeId("rule"),
  mode: "contains",
  term: "",
  not: false,
});

const createGroup = (
  operator: DraftKeywordGroupRuleGroup["operator"] = "or",
): DraftKeywordGroupRuleGroup => ({
  kind: "group",
  id: nextNodeId("group"),
  operator,
  not: false,
  rules: [createLeaf()],
});

const normalizeDraft = (
  node: DraftKeywordGroupRuleNode,
): DraftKeywordGroupRuleNode => {
  if (node.kind === "group") {
    if (node.rules.length === 0) node.rules.push(createLeaf());
    node.rules = node.rules.map((child) => normalizeDraft(child));
  }
  return node;
};

const cloneNodeFromDto = (
  node: KeywordGroupRuleNodeDto,
): DraftKeywordGroupRuleNode => {
  if (node.kind === "group") {
    const groupNode: DraftKeywordGroupRuleGroup = {
      kind: "group",
      id: nextNodeId("group"),
      operator: node.operator,
      not: node.not ?? false,
      rules: node.rules.map((child) => cloneNodeFromDto(child)),
    };
    return normalizeDraft(groupNode);
  }

  const ruleNode: DraftKeywordGroupRuleLeaf = {
    kind: "rule",
    id: nextNodeId("rule"),
    mode: node.mode,
    term: node.term,
    not: node.not ?? false,
  };
  return ruleNode;
};

const cloneLegacyRules = (
  initial: KeywordGroupDetail,
): DraftKeywordGroupRuleGroup => {
  if (initial.ruleTree.length > 0) {
    const rootNodes = initial.ruleTree.map((node) =>
      cloneNodeFromDto(collapseRuleWrappers(node)),
    );
    if (rootNodes.length === 1 && rootNodes[0]!.kind === "group") {
      return rootNodes[0]!;
    }
    return {
      kind: "group",
      id: nextNodeId("group"),
      operator: "or",
      not: false,
      rules: rootNodes,
    };
  }

  const fallbackRules: DraftKeywordGroupRuleNode[] = initial.rules.length
    ? initial.rules.map((rule) => ({
        kind: "rule",
        id: nextNodeId("rule"),
        mode: rule.mode,
        term: rule.term,
        not: rule.not ?? false,
      }))
    : [createLeaf()];

  return {
    kind: "group",
    id: nextNodeId("group"),
    operator: "or",
    not: false,
    rules: fallbackRules,
  };
};

const buildNewDraft = (
  isSimple = simpleMode.value,
): DraftKeywordGroupRuleGroup => {
  idSeed.value = 0;
  if (isSimple) {
    return {
      kind: "group",
      id: nextNodeId("group"),
      operator: "and",
      not: false,
      rules: [createLeaf()],
    };
  }

  return {
    kind: "group",
    id: nextNodeId("group"),
    operator: "or",
    not: false,
    rules: [
      {
        kind: "group",
        id: nextNodeId("group"),
        operator: "and",
        not: false,
        rules: [createLeaf(), createLeaf()],
      },
    ],
  };
};

const collectSimpleLeaves = (
  node: DraftKeywordGroupRuleNode,
): DraftKeywordGroupRuleLeaf[] => {
  if (node.kind === "rule") return [node];
  return node.rules.flatMap((child) => collectSimpleLeaves(child));
};

/** The draft in the simple editor's shape; null when it does not fit. */
const toSimpleDraft = (
  draftRoot: DraftKeywordGroupRuleGroup,
): DraftKeywordGroupRuleGroup | null => {
  const simple = simpleRuleDraft(draftRoot);
  if (!simple) return null;
  const rules = simple.rules.map((leaf) => ({
    ...leaf,
    id: nextNodeId("rule"),
  }));

  return {
    kind: "group",
    id: nextNodeId("group"),
    operator: simple.operator,
    not: simple.not,
    rules: rules.length > 0 ? rules : [createLeaf()],
  };
};

const buildPrefillDraft = (term: string): DraftKeywordGroupRuleGroup => {
  idSeed.value = 0;
  return {
    kind: "group",
    id: nextNodeId("group"),
    operator: "and",
    not: false,
    rules: [{ ...createLeaf(), term }],
  };
};

const setInitialDraft = (initial?: KeywordGroupDetail | null) => {
  idSeed.value = 0;
  const prefill = initial ? null : props.prefill;
  const baseDraft = initial
    ? cloneLegacyRules(initial)
    : prefill
      ? buildPrefillDraft(prefill.term)
      : buildNewDraft(simpleMode.value);
  const simple = simpleMode.value ? toSimpleDraft(baseDraft) : null;
  if (!simple) simpleMode.value = false;
  draft.value = simple ?? baseDraft;
  name.value = prefill
    ? prefill.name.trim().slice(0, GROUP_NAME_MAX).trim()
    : (initial?.name ?? "");
};

const setSimpleMode = (isSimple: boolean) => {
  if (!draft.value) return;
  if (isSimple) {
    const simple = toSimpleDraft(draft.value);
    if (simple) draft.value = simple;
    else simpleMode.value = false;
    return;
  }

  if (draft.value.rules.length === 0) {
    draft.value.rules.push(createLeaf());
  }
};

const getNode = (path: number[]): DraftKeywordGroupRuleNode | null => {
  if (!draft.value) return null;
  let current: DraftKeywordGroupRuleNode = draft.value;
  for (const index of path) {
    if (current.kind !== "group") return null;
    const next: DraftKeywordGroupRuleNode | undefined = current.rules[index];
    if (!next) return null;
    current = next;
  }
  return current;
};

const getParentGroup = (path: number[]): DraftKeywordGroupRuleGroup | null => {
  if (path.length === 0 || !draft.value) return null;
  const parentPath = path.slice(0, -1);
  const parent = getNode(parentPath);
  if (!parent || parent.kind !== "group") return null;
  return parent;
};

watch(
  () => props.initial,
  (initial) => {
    /* A nested group that arrives later must not meet the simple editor. */
    if (hasNestedRules(initial?.ruleTree ?? [])) simpleMode.value = false;
    setInitialDraft(initial ?? null);
  },
  { immediate: true },
);

watch(simpleMode, setSimpleMode);

const isEditing = computed(() => Boolean(props.initial));

/* Switching would drop subgroups, so the switch is off while there are any. */
const simpleBlocked = computed(
  () =>
    !simpleMode.value &&
    draft.value !== null &&
    simpleRuleDraft(draft.value) === null,
);

const ensureNodeHasChildren = (group: DraftKeywordGroupRuleGroup) => {
  const minimum = simpleMode.value ? 1 : 1;
  while (group.rules.length < minimum) {
    group.rules.push(createLeaf());
  }
};

const addRule = (path: number[]) => {
  const group = path.length === 0 ? draft.value : getNode(path);
  if (!group || group.kind !== "group") return;
  group.rules.push(createLeaf());
};

const addGroup = (
  path: number[],
  operator: DraftKeywordGroupRuleGroup["operator"] = "and",
) => {
  if (simpleMode.value) return;
  if (path.length >= 1) return;
  const group = path.length === 0 ? draft.value : getNode(path);
  if (!group || group.kind !== "group") return;
  group.rules.push(createGroup(operator));
};

const removeNode = (path: number[]) => {
  const parent = getParentGroup(path);
  if (!parent) return;
  parent.rules.splice(path[path.length - 1] as number, 1);
  ensureNodeHasChildren(parent);
};

const setGroupOperator = (
  path: number[],
  operator: DraftKeywordGroupRuleGroup["operator"],
) => {
  const group = getNode(path);
  if (!group || group.kind !== "group") return;
  group.operator = operator;
};

const toggleGroupNot = (path: number[]) => {
  const group = getNode(path);
  if (!group || group.kind !== "group") return;
  group.not = !group.not;
};

const setRuleMode = (path: number[], mode: KeywordGroupRuleMode) => {
  const rule = getNode(path);
  if (!rule || rule.kind !== "rule") return;
  rule.mode = mode;
};

const setRuleTerm = (path: number[], term: string) => {
  const rule = getNode(path);
  if (!rule || rule.kind !== "rule") return;
  rule.term = term;
};

const toggleRuleNot = (path: number[]) => {
  const rule = getNode(path);
  if (!rule || rule.kind !== "rule") return;
  rule.not = !rule.not;
};

const treeActions: DraftKeywordGroupRuleActions = {
  addRule,
  addGroup,
  removeNode,
  setGroupOperator,
  toggleGroupNot,
  setRuleMode,
  setRuleTerm,
  toggleRuleNot,
};

const toMatcherNode = (
  node: DraftKeywordGroupRuleNode,
): KeywordGroupRuleTreeNode | null => {
  if (node.kind === "rule") {
    const normalizedTerm = normalizeProjectKeywordQuery(node.term);
    if (!normalizedTerm) return null;
    return {
      kind: "rule",
      mode: node.mode,
      term: node.term,
      normalizedTerm,
      not: node.not,
    };
  }

  const rules = node.rules
    .map((child) => toMatcherNode(child))
    .filter((child): child is KeywordGroupRuleTreeNode => child !== null);
  if (rules.length === 0) return null;

  return {
    kind: "group",
    operator: node.operator,
    not: node.not,
    rules,
  };
};

const toPayloadNode = (
  node: DraftKeywordGroupRuleNode,
): KeywordGroupRuleInput | null => {
  if (node.kind === "rule") {
    const term = node.term.trim();
    if (!term) return null;

    const payload: KeywordGroupRuleInput = {
      mode: node.mode,
      term,
    };
    if (node.not) {
      payload.not = true;
    }
    return payload;
  }

  const rules = node.rules
    .map((child) => toPayloadNode(child))
    .filter((rule): rule is KeywordGroupRuleInput => rule !== null);
  if (rules.length === 0) return null;

  return {
    kind: "group",
    operator: node.operator,
    rules,
    not: node.not || undefined,
  };
};

const matcherNodes = computed(() =>
  draft.value
    ? [toMatcherNode(draft.value)].filter(
        (node): node is KeywordGroupRuleTreeNode => node !== null,
      )
    : [],
);

const payloadRules = computed(() => {
  const root = draft.value ? toPayloadNode(draft.value) : null;
  return root ? ruleListToSend(root, props.initial?.ruleTree) : [];
});

const simpleRuleCount = computed(() =>
  simpleMode.value && draft.value
    ? collectSimpleLeaves(draft.value).filter(
        (rule) => rule.term.trim().length > 0,
      ).length
    : 0,
);

// Normalize the project's loaded queries once for the live preview. This is the
// SAME matcher the server uses, so the preview count matches the detail page.
const normalizedQueries = computed(() =>
  props.queries.map((query) => ({
    query: query.query,
    normalizedQuery: normalizeProjectKeywordQuery(query.query),
  })),
);

const preview = computed(() =>
  matcherNodes.value.length === 0
    ? { matched: [], capped: false }
    : filterQueriesByRuleNodes(normalizedQueries.value, matcherNodes.value),
);

/* Matching against a list that failed or is still loading would read as
   "nothing matches". */
const previewBlocker = computed(() => {
  if (props.previewState === "loading") {
    return t("detail.ruleEditor.previewLoading");
  }
  return props.previewState === "failed"
    ? t("detail.ruleEditor.previewFailedQueries")
    : null;
});

const previewLabel = computed(() => {
  if (previewBlocker.value) return previewBlocker.value;
  if (matcherNodes.value.length === 0) return t("detail.rules.noValidRule");
  const count = preview.value.matched.length;
  const prefix = preview.value.capped ? "≥ " : "≈ ";
  const label = t(
    "detail.ruleEditor.previewKeywords",
    { count: `${prefix}${formatInt(count)}` },
    count,
  );
  return props.previewNote ? `${label} ${props.previewNote}` : label;
});

const previewNames = computed(() =>
  preview.value.matched.map((match) => queryLabel(t, match.query)),
);

const canSubmit = computed(
  () =>
    name.value.trim().length > 0 &&
    payloadRules.value.length > 0 &&
    (!simpleMode.value || simpleRuleCount.value >= 1) &&
    !props.submitting,
);

const showSimpleOperator = computed(
  () => !simpleMode.value || simpleRuleCount.value >= 2,
);

const submit = () => {
  if (!canSubmit.value) return;
  if (!payloadRules.value.length || !draft.value) return;
  emit("submit", {
    name: name.value.trim(),
    rules: payloadRules.value,
  });
};
</script>

<template>
  <div
    :class="
      isDrawer ? 'flex flex-1 flex-col' : 'prototype-card overflow-hidden'
    "
  >
    <div v-if="!isDrawer" class="border-b border-border px-4 py-3">
      <h2 class="text-sm font-semibold">
        {{
          isEditing
            ? $t("detail.ruleEditor.editGroup")
            : $t("detail.ruleEditor.newGroup")
        }}
      </h2>
      <p class="mt-1 text-xs text-muted-foreground">
        {{ $t("detail.ruleEditor.keywordGroupHelp") }}
      </p>
    </div>

    <form
      :class="isDrawer ? 'flex flex-1 flex-col gap-4' : 'space-y-4 px-4 py-4'"
      @submit.prevent="submit"
    >
      <div class="space-y-1.5">
        <Label for="group-name">{{ $t("detail.ruleEditor.name") }}</Label>
        <Input
          id="group-name"
          v-model="name"
          type="text"
          maxlength="120"
          :placeholder="$t('detail.ruleEditor.keywordGroupPlaceholder')"
          :class="isDrawer ? 'h-[34px]' : 'h-8 max-w-sm'"
        />
      </div>

      <div class="space-y-2">
        <AppRuleModeSwitch
          v-if="isDrawer"
          v-model:simple="simpleMode"
          :simple-blocked="simpleBlocked"
        />
        <template v-else>
          <span class="mr-3 text-xs font-medium text-muted-foreground">
            {{ $t("detail.ruleEditor.rules") }}
          </span>
          <label class="inline-flex items-center gap-2 text-xs">
            <input
              v-model="simpleMode"
              type="checkbox"
              class="size-4"
              :disabled="simpleBlocked"
              :aria-describedby="
                simpleBlocked ? 'keyword-group-simple-blocked' : undefined
              "
            />
            <span>{{ $t("detail.ruleEditor.simpleModeLabel") }}</span>
          </label>
          <p
            v-if="simpleBlocked"
            id="keyword-group-simple-blocked"
            class="text-xs text-fg-2"
          >
            {{ $t("detail.rules.simpleBlocked") }}
          </p>
        </template>
        <p class="text-xs text-muted-foreground">
          <template v-if="simpleMode">
            {{ $t("detail.ruleEditor.simpleHelp") }}
            {{
              simpleRuleCount >= 2
                ? $t("detail.ruleEditor.simpleHelpJoin", operatorWords)
                : $t("detail.ruleEditor.simpleHelpSingle")
            }}
          </template>
          <template v-else>
            {{ $t("detail.ruleEditor.nestedHelp", operatorWords) }}
          </template>
        </p>
        <p
          v-if="simpleMode && simpleRuleCount < 1"
          class="text-xs text-warning"
        >
          {{ $t("detail.ruleEditor.termRequired") }}
        </p>
        <AppKeywordGroupRuleBuilderNode
          v-if="draft"
          :node="draft"
          :path="[]"
          :depth="0"
          :actions="treeActions"
          :simple-mode="simpleMode"
          :show-operator="showSimpleOperator"
          :can-delete="false"
          :drawer="isDrawer"
        />
      </div>

      <AppRuleMatchPreview
        v-if="isDrawer"
        :valid="matcherNodes.length > 0"
        :names="previewNames"
        :capped="preview.capped"
        :unavailable="previewBlocker !== null"
        noun="queries"
      />
      <p v-else class="text-xs text-muted-foreground">
        {{ previewLabel }}
        <span v-if="!previewBlocker && preview.capped" class="text-warning">
          {{
            $t("detail.ruleEditor.capped", {
              count: formatInt(KEYWORD_GROUP_MATCH_CAP),
            })
          }}
        </span>
      </p>

      <p v-if="errorMessage" role="alert" class="text-xs text-destructive">
        {{ errorMessage }}
      </p>

      <div
        class="flex items-center gap-2"
        :class="isDrawer ? 'mt-auto pt-2' : ''"
      >
        <Button type="submit" :disabled="!canSubmit">
          {{
            isEditing
              ? $t("detail.ruleEditor.save")
              : $t("detail.ruleEditor.createGroup")
          }}
        </Button>
        <Button
          type="button"
          variant="outline"
          :disabled="isDrawer && submitting"
          @click="emit('cancel')"
        >
          {{ $t("detail.common.cancel") }}
        </Button>
      </div>
    </form>
  </div>
</template>
