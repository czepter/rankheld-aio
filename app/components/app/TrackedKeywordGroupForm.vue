<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  type KeywordGroupRuleMode,
  KEYWORD_GROUP_RULE_TREE_OPERATORS,
} from "~~/shared/utils/keyword-group-match";
import type {
  DraftKeywordGroupRuleActions,
  DraftKeywordGroupRuleGroup,
  DraftKeywordGroupRuleNode,
  DraftKeywordGroupRuleLeaf,
} from "~/components/app/KeywordGroupRuleBuilderNode.types";
import AppKeywordGroupRuleBuilderNode from "./KeywordGroupRuleBuilderNode.vue";
import type { KeywordGroupRuleInput } from "~~/shared/types/keyword-groups";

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
}>();

const emit = defineEmits<{
  submit: [payload: { name: string; rules: KeywordGroupRuleInput[] }];
  cancel: [];
}>();

const name = ref("");
const idSeed = ref(0);
const simpleMode = ref(true);

const nextNodeId = (prefix: "group" | "rule") => `${prefix}-${++idSeed.value}`;

const createLeaf = (): DraftKeywordGroupRuleLeaf => ({
  kind: "rule",
  id: nextNodeId("rule"),
  mode: "contains",
  term: "",
  not: false,
});

const buildNewDraft = (isSimple = simpleMode.value): DraftKeywordGroupRuleGroup => {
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

const draft = ref<DraftKeywordGroupRuleGroup>(buildNewDraft());

const collectSimpleLeaves = (
  node: DraftKeywordGroupRuleNode,
): DraftKeywordGroupRuleLeaf[] => {
  if (node.kind === "rule") return [node];
  return node.rules.flatMap((child) => collectSimpleLeaves(child));
};

const normalizeSimpleDraft = (
  source: DraftKeywordGroupRuleNode,
): DraftKeywordGroupRuleGroup => {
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
  [toPayloadNode(draft.value)].filter(
    (rule): rule is KeywordGroupRuleInput => rule !== null,
  ),
);

const simpleRuleCount = computed(() =>
  simpleMode.value
    ? collectSimpleLeaves(draft.value).filter((rule) => rule.term.trim().length > 0)
        .length
    : 0,
);

const canSubmit = computed(
  () =>
    name.value.trim().length > 0 &&
    payloadRules.value.length > 0 &&
    (!simpleMode.value || simpleRuleCount.value >= 1) &&
    !props.submitting,
);

const showSimpleOperator = computed(() => !simpleMode.value || simpleRuleCount.value >= 2);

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
  <div class="prototype-card overflow-hidden">
    <div class="border-b border-border px-4 py-3">
      <h2 class="text-sm font-semibold">Neue Gruppe</h2>
      <p class="mt-1 text-xs text-muted-foreground">
        Ein Keyword gehört zur Gruppe, wenn es auf mindestens eine Regel
        passt. „exakt“ verknüpft ein einzelnes Keyword fest mit der Gruppe.
      </p>
    </div>

    <form class="space-y-4 px-4 py-4" @submit.prevent="submit">
      <div class="space-y-1.5">
        <Label for="tracked-group-name">Name</Label>
        <Input
          id="tracked-group-name"
          v-model="name"
          type="text"
          maxlength="120"
          placeholder="z. B. Hochzeitsfotograf"
          class="h-8 max-w-sm"
        />
      </div>

      <div class="space-y-2">
        <span class="text-xs font-medium text-muted-foreground">Regeln</span>
        <label class="inline-flex items-center gap-2 text-xs">
          <input v-model="simpleMode" type="checkbox" class="size-4" />
          <span>Einfacher Modus</span>
        </label>
        <p class="text-xs text-muted-foreground">
          <template v-if="simpleMode">
            Kombination aus Suchbegriffen ohne Untergruppen.
            <template v-if="simpleRuleCount >= 2">
              {{ OPERATOR_LABELS[KEYWORD_GROUP_RULE_TREE_OPERATORS[0]] }} /
              {{ OPERATOR_LABELS[KEYWORD_GROUP_RULE_TREE_OPERATORS[1]] }}
              verknüpfen die Treffer.
            </template>
            <template v-else> Ein einzelner Suchbegriff ist ebenfalls erlaubt. </template>
          </template>
          <template v-else>
            Knoten können mit {{ OPERATOR_LABELS[KEYWORD_GROUP_RULE_TREE_OPERATORS[0]] }} /
            {{ OPERATOR_LABELS[KEYWORD_GROUP_RULE_TREE_OPERATORS[1]] }} verknüpft werden.
            "nicht" negiert das Ergebnis der Teilregel oder -gruppe.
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
        />
      </div>

      <p v-if="errorMessage" class="text-xs text-destructive">
        {{ errorMessage }}
      </p>

      <div class="flex items-center gap-2">
        <Button type="submit" :disabled="!canSubmit">Gruppe erstellen</Button>
        <Button type="button" variant="outline" @click="emit('cancel')">Abbrechen</Button>
      </div>
    </form>
  </div>
</template>
