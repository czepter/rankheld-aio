<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  type KeywordGroupRuleMode,
  KEYWORD_GROUP_RULE_TREE_OPERATORS,
  type KeywordGroupRuleTreeNode,
} from "~~/shared/utils/keyword-group-match";
import type {
  DraftKeywordGroupRuleActions,
  DraftKeywordGroupRuleGroup,
  DraftKeywordGroupRuleNode,
  DraftKeywordGroupRuleLeaf,
} from "~/components/app/KeywordGroupRuleBuilderNode.types";
import AppKeywordGroupRuleBuilderNode from "./KeywordGroupRuleBuilderNode.vue";
import type { KeywordGroupRuleInput } from "~~/shared/types/keyword-groups";
import { collapseRuleWrappers, hasNestedRules } from "~/utils/rule-rows";

const OPERATOR_LABELS: Record<
  (typeof KEYWORD_GROUP_RULE_TREE_OPERATORS)[number],
  string
> = {
  and: "UND",
  or: "ODER",
};

const props = defineProps<{
  submitting?: boolean;
  errorMessage?: string | null;
  /** The group being edited; without it the form creates a new one. */
  initial?: { name: string; ruleTree: KeywordGroupRuleTreeNode[] };
  /** In a drawer the submit button stays at the bottom. */
  variant?: "card" | "drawer";
}>();

const emit = defineEmits<{
  submit: [payload: { name: string; rules: KeywordGroupRuleInput[] }];
  cancel: [];
}>();

const isDrawer = computed(() => props.variant === "drawer");

const name = ref(props.initial?.name ?? "");
const idSeed = ref(0);
/* Nested rules open in the nested editor: the simple one would flatten them. */
const simpleMode = ref(!hasNestedRules(props.initial?.ruleTree ?? []));

const nextNodeId = (prefix: "group" | "rule") => `${prefix}-${++idSeed.value}`;

const createLeaf = (): DraftKeywordGroupRuleLeaf => ({
  kind: "rule",
  id: nextNodeId("rule"),
  mode: "contains",
  term: "",
  not: false,
});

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

const draftNode = (
  node: KeywordGroupRuleTreeNode,
): DraftKeywordGroupRuleNode =>
  node.kind === "group"
    ? {
        kind: "group",
        id: nextNodeId("group"),
        operator: node.operator,
        not: node.not ?? false,
        rules: node.rules.map(draftNode),
      }
    : {
        kind: "rule",
        id: nextNodeId("rule"),
        mode: node.mode,
        term: node.term,
        not: node.not ?? false,
      };

/* Several stored entries are alternatives, as the matcher reads them. */
const buildInitialDraft = (): DraftKeywordGroupRuleGroup => {
  const tree = props.initial?.ruleTree ?? [];
  if (tree.length === 0) return buildNewDraft();
  const nodes = tree.map((node) => draftNode(collapseRuleWrappers(node)));
  if (nodes.length === 1 && nodes[0]!.kind === "group") return nodes[0]!;
  return {
    kind: "group",
    id: nextNodeId("group"),
    operator: "or",
    not: false,
    rules: nodes,
  };
};

const draft = ref<DraftKeywordGroupRuleGroup>(buildInitialDraft());

const collectSimpleLeaves = (
  node: DraftKeywordGroupRuleNode,
): DraftKeywordGroupRuleLeaf[] => {
  if (node.kind === "rule") return [node];
  return node.rules.flatMap((child) => collectSimpleLeaves(child));
};

const normalizeSimpleDraft = (
  draftRoot: DraftKeywordGroupRuleNode,
): DraftKeywordGroupRuleGroup => {
  /* The operator to keep is the one that joins the rules, not a wrapper's. */
  const source = collapseRuleWrappers(draftRoot);
  const rules = collectSimpleLeaves(source).map((leaf) => ({
    kind: "rule" as const,
    id: nextNodeId("rule"),
    mode: leaf.mode,
    term: leaf.term,
    not: leaf.not,
  }));

  const normalizedOperator = source.kind === "group" ? source.operator : "and";
  const not = source.kind === "group" ? source.not : false;

  return {
    kind: "group",
    id: nextNodeId("group"),
    operator: normalizedOperator,
    not,
    rules,
  };
};

const setSimpleMode = (isSimple: boolean) => {
  if (isSimple) {
    idSeed.value = 0;
    draft.value = normalizeSimpleDraft(draft.value);
    return;
  }

  if (draft.value.rules.length === 0) {
    draft.value.rules.push(createLeaf());
  }
};

watch(simpleMode, setSimpleMode);

const ensureNodeHasChildren = (group: DraftKeywordGroupRuleGroup) => {
  while (group.rules.length < 1) {
    group.rules.push(createLeaf());
  }
};

const getNode = (path: number[]): DraftKeywordGroupRuleNode | null => {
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
  if (path.length === 0) return null;
  const parentPath = path.slice(0, -1);
  const parent = getNode(parentPath);
  if (!parent || parent.kind !== "group") return null;
  return parent;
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
  group.rules.push({
    kind: "group",
    id: nextNodeId("group"),
    operator,
    not: false,
    rules: [createLeaf()],
  });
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

const payloadRules = computed(() =>
  [toPayloadNode(draft.value)]
    .filter((rule): rule is KeywordGroupRuleInput => rule !== null)
    .map(collapseRuleWrappers),
);

const simpleRuleCount = computed(() =>
  simpleMode.value
    ? collectSimpleLeaves(draft.value).filter(
        (rule) => rule.term.trim().length > 0,
      ).length
    : 0,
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
  if (!payloadRules.value.length) return;
  emit("submit", {
    name: name.value.trim(),
    rules: payloadRules.value,
  });
};
</script>

<template>
  <form
    :class="isDrawer ? 'flex flex-1 flex-col gap-4' : 'space-y-4'"
    @submit.prevent="submit"
  >
    <div class="space-y-1.5">
      <Label for="tracked-group-name">Name</Label>
      <Input
        id="tracked-group-name"
        v-model="name"
        type="text"
        maxlength="120"
        placeholder="z. B. Hochzeitsfotograf"
        :class="isDrawer ? 'h-[34px]' : 'h-8 max-w-sm'"
      />
    </div>

    <div class="space-y-2">
      <AppRuleModeSwitch v-if="isDrawer" v-model:simple="simpleMode" />
      <div v-else class="flex items-center justify-between">
        <span class="text-xs font-medium text-muted-foreground">Regeln</span>
        <label class="inline-flex items-center gap-2 text-xs">
          <input v-model="simpleMode" type="checkbox" class="size-4" />
          <span>Einfacher Modus</span>
        </label>
      </div>
      <p class="text-xs text-muted-foreground">
        <template v-if="simpleMode">
          Kombination aus Suchbegriffen ohne Untergruppen.
          <template v-if="simpleRuleCount >= 2">
            {{ OPERATOR_LABELS[KEYWORD_GROUP_RULE_TREE_OPERATORS[0]] }} /
            {{ OPERATOR_LABELS[KEYWORD_GROUP_RULE_TREE_OPERATORS[1]] }}
            verknüpfen die Treffer.
          </template>
          <template v-else>
            Ein einzelner Suchbegriff ist ebenfalls erlaubt.
          </template>
        </template>
        <template v-else>
          Knoten können mit
          {{ OPERATOR_LABELS[KEYWORD_GROUP_RULE_TREE_OPERATORS[0]] }} /
          {{ OPERATOR_LABELS[KEYWORD_GROUP_RULE_TREE_OPERATORS[1]] }} verknüpft
          werden. "nicht" negiert das Ergebnis der Teilregel oder -gruppe.
        </template>
      </p>
      <p v-if="simpleMode && simpleRuleCount < 1" class="text-xs text-warning">
        Mindestens ein gefüllter Suchbegriff erforderlich.
      </p>
      <AppKeywordGroupRuleBuilderNode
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

    <p v-if="errorMessage" role="alert" class="text-xs text-destructive">
      {{ errorMessage }}
    </p>

    <div v-if="isDrawer" class="mt-auto flex items-center gap-2 pt-2">
      <Button type="submit" :disabled="!canSubmit">Speichern</Button>
      <Button type="button" variant="outline" @click="emit('cancel')">
        Abbrechen
      </Button>
    </div>
    <div v-else class="flex items-center justify-end gap-2">
      <Button type="button" variant="outline" @click="emit('cancel')"
        >Abbrechen</Button
      >
      <Button type="submit" :disabled="!canSubmit">{{
        initial ? "Speichern" : "Gruppe erstellen"
      }}</Button>
    </div>
  </form>
</template>
