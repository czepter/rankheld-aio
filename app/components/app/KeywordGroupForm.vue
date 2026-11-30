<script setup lang="ts">
import { computed, ref, watch } from "vue";

import type { QueryRow } from "~/composables/useProjectData";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  KEYWORD_GROUP_MATCH_CAP,
  type KeywordGroupRuleMode,
  type KeywordGroupRuleTreeNode,
  KEYWORD_GROUP_RULE_TREE_OPERATORS,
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
import type {
  KeywordGroupDetail,
  KeywordGroupRuleInput,
  KeywordGroupRuleNodeDto,
} from "~~/shared/types/keyword-groups";

const OPERATOR_LABELS: Record<
  (typeof KEYWORD_GROUP_RULE_TREE_OPERATORS)[number],
  string
> = {
  and: "UND",
  or: "ODER",
};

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
}>();

const emit = defineEmits<{
  submit: [payload: { name: string; rules: KeywordGroupRuleInput[] }];
  cancel: [];
}>();

const name = ref("");
const idSeed = ref(0);
const simpleMode = ref(true);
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
    const rootNodes = initial.ruleTree.map((node) => cloneNodeFromDto(node));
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
  draft.value = simpleMode.value ? normalizeSimpleDraft(baseDraft) : baseDraft;
  name.value = prefill
    ? prefill.name.trim().slice(0, GROUP_NAME_MAX).trim()
    : (initial?.name ?? "");
};

const setSimpleMode = (isSimple: boolean) => {
  if (!draft.value) return;
  if (isSimple) {
    idSeed.value = 0;
    draft.value = normalizeSimpleDraft(draft.value);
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
    setInitialDraft(initial ?? null);
  },
  { immediate: true },
);

watch(simpleMode, setSimpleMode);

const isEditing = computed(() => Boolean(props.initial));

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

const payloadRules = computed(() =>
  draft.value
    ? [toPayloadNode(draft.value)].filter(
        (rule): rule is KeywordGroupRuleInput => rule !== null,
      )
    : [],
);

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
const previewUnavailable = computed(() => {
  if (props.previewState === "loading") {
    return "Vorschau wird geladen …";
  }
  return props.previewState === "failed"
    ? "Keine Vorschau: Die Suchanfragen konnten nicht geladen werden."
    : null;
});

const previewLabel = computed(() => {
  if (previewUnavailable.value) return previewUnavailable.value;
  if (matcherNodes.value.length === 0)
    return "Noch keine gültige Regel definiert";
  const count = preview.value.matched.length;
  const prefix = preview.value.capped ? "≥ " : "≈ ";
  const basis = props.previewNote ? ` ${props.previewNote}` : "";
  return `${prefix}${formatInt(count)} passende Keywords${basis}`;
});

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
  <div class="prototype-card overflow-hidden">
    <div class="border-b border-border px-4 py-3">
      <h2 class="text-sm font-semibold">
        {{ isEditing ? "Gruppe bearbeiten" : "Neue Gruppe" }}
      </h2>
      <p class="mt-1 text-xs text-muted-foreground">
        Eine Suchanfrage gehört zur Gruppe, wenn sie auf mindestens eine Regel
        passt. „exakt“ verknüpft ein einzelnes Keyword fest mit der Gruppe.
      </p>
    </div>

    <form class="space-y-4 px-4 py-4" @submit.prevent="submit">
      <div class="space-y-1.5">
        <Label for="group-name">Name</Label>
        <Input
          id="group-name"
          v-model="name"
          type="text"
          maxlength="120"
          placeholder="z. B. Hochzeitsfotograf"
          class="h-8 max-w-sm"
        />
      </div>

      <div class="space-y-2">
        <span class="text-xs font-medium text-muted-foreground"> Regeln </span>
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
            <template v-else>
              Ein einzelner Suchbegriff ist ebenfalls erlaubt.
            </template>
          </template>
          <template v-else>
            Knoten können mit
            {{ OPERATOR_LABELS[KEYWORD_GROUP_RULE_TREE_OPERATORS[0]] }} /
            {{ OPERATOR_LABELS[KEYWORD_GROUP_RULE_TREE_OPERATORS[1]] }}
            verknüpft werden. "nicht" negiert das Ergebnis der Teilregel oder
            -gruppe.
          </template>
        </p>
        <p
          v-if="simpleMode && simpleRuleCount < 1"
          class="text-xs text-warning"
        >
          Mindestens ein gefüllter Suchbegriff erforderlich.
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
        />
      </div>

      <p class="text-xs text-muted-foreground">
        {{ previewLabel }}
        <span v-if="!previewUnavailable && preview.capped" class="text-warning">
          (auf {{ formatInt(KEYWORD_GROUP_MATCH_CAP) }} begrenzt)
        </span>
      </p>

      <p v-if="errorMessage" class="text-xs text-destructive">
        {{ errorMessage }}
      </p>

      <div class="flex items-center gap-2">
        <Button type="submit" :disabled="!canSubmit">
          {{ isEditing ? "Speichern" : "Gruppe erstellen" }}
        </Button>
        <Button type="button" variant="outline" @click="emit('cancel')">
          Abbrechen
        </Button>
      </div>
    </form>
  </div>
</template>
