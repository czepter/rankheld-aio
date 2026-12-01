<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import type {
  KeywordGroupRuleMode,
  KeywordGroupRuleTreeNode,
} from "~~/shared/utils/keyword-group-match";
import type {
  DraftKeywordGroupRuleActions,
  DraftKeywordGroupRuleGroup,
  DraftKeywordGroupRuleNode,
  DraftKeywordGroupRuleLeaf,
} from "~/components/app/KeywordGroupRuleBuilderNode.types";
import AppKeywordGroupRuleBuilderNode from "./KeywordGroupRuleBuilderNode.vue";
import type { KeywordGroupRuleInput } from "~~/shared/types/keyword-groups";
import {
  collapseRuleWrappers,
  hasNestedRules,
  ruleListToSend,
  simpleRuleDraft,
} from "~/utils/rule-rows";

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

const { t } = useI18n();

const isDrawer = computed(() => props.variant === "drawer");

/** The two words that join rules, as the help text names them. */
const operatorWords = computed(() => ({
  and: t("detail.ruleEditor.and"),
  or: t("detail.ruleEditor.or"),
}));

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

const setSimpleMode = (isSimple: boolean) => {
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

watch(simpleMode, setSimpleMode);

/* Switching would drop subgroups, so the switch is off while there are any. */
const simpleBlocked = computed(
  () => !simpleMode.value && simpleRuleDraft(draft.value) === null,
);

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

const payloadRules = computed(() => {
  const root = toPayloadNode(draft.value);
  return root ? ruleListToSend(root, props.initial?.ruleTree) : [];
});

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
      <Label for="tracked-group-name">
        {{ $t("detail.ruleEditor.name") }}
      </Label>
      <Input
        id="tracked-group-name"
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
      <div v-else class="flex items-center justify-between">
        <span class="text-xs font-medium text-muted-foreground">
          {{ $t("detail.ruleEditor.rules") }}
        </span>
        <label class="inline-flex items-center gap-2 text-xs">
          <input
            v-model="simpleMode"
            type="checkbox"
            class="size-4"
            :disabled="simpleBlocked"
            :aria-describedby="
              simpleBlocked ? 'tracked-group-simple-blocked' : undefined
            "
          />
          <span>{{ $t("detail.ruleEditor.simpleModeLabel") }}</span>
        </label>
      </div>
      <p
        v-if="!isDrawer && simpleBlocked"
        id="tracked-group-simple-blocked"
        class="text-xs text-fg-2"
      >
        {{ $t("detail.rules.simpleBlocked") }}
      </p>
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
      <p v-if="simpleMode && simpleRuleCount < 1" class="text-xs text-warning">
        {{ $t("detail.ruleEditor.termRequired") }}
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
      <Button type="submit" :disabled="!canSubmit">
        {{ $t("detail.ruleEditor.save") }}
      </Button>
      <Button
        type="button"
        variant="outline"
        :disabled="submitting"
        @click="emit('cancel')"
      >
        {{ $t("detail.common.cancel") }}
      </Button>
    </div>
    <div v-else class="flex items-center justify-end gap-2">
      <Button type="button" variant="outline" @click="emit('cancel')">
        {{ $t("detail.common.cancel") }}
      </Button>
      <Button type="submit" :disabled="!canSubmit">
        {{
          initial
            ? $t("detail.ruleEditor.save")
            : $t("detail.ruleEditor.createGroup")
        }}
      </Button>
    </div>
  </form>
</template>
