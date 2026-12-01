<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { formatInt } from "~/utils/prototype-format";
import type { SectionState } from "~/utils/section-state";
import {
  PAGE_GROUP_MATCH_CAP,
  filterPagesByRuleNodes,
  normalizePageGroupText,
  type PageGroupRuleField,
  type PageGroupRuleMode,
  type PageGroupRuleTreeNode,
} from "~~/shared/utils/page-group-match";
import type {
  PageGroupDetail,
  PageGroupRuleInput,
  PageGroupRuleNodeDto,
} from "~~/shared/types/page-groups";
import type { ProjectPageListItem } from "~/composables/useProjectData";
import type { DraftKeywordGroupRuleActions } from "~/components/app/KeywordGroupRuleBuilderNode.types";
import type {
  DraftPageGroupRuleGroup,
  DraftPageGroupRuleLeaf,
  DraftPageGroupRuleNode,
} from "~/components/app/PageGroupRuleBuilderNode.types";
import AppKeywordGroupRuleBuilderNode from "./KeywordGroupRuleBuilderNode.vue";
import { collapseRuleWrappers } from "~/utils/rule-rows";

const props = defineProps<{
  pages: ProjectPageListItem[];
  initial?: PageGroupDetail | null;
  submitting?: boolean;
  errorMessage?: string | null;
  /** How the list behind the match preview stands; ready without it. */
  previewState?: SectionState;
  /** In a drawer the form brings no card or heading of its own. */
  variant?: "card" | "drawer";
}>();

const emit = defineEmits<{
  submit: [payload: { name: string; rules: PageGroupRuleInput[] }];
  cancel: [];
}>();

const { t } = useI18n();

const isDrawer = computed(() => props.variant === "drawer");

/* The editor is always the tree: a flat list could not hold every stored
   group, so there is no mode that would flatten one. */
const name = ref("");
const idSeed = ref(0);

const nextNodeId = (prefix: "group" | "rule") => `${prefix}-${++idSeed.value}`;

const createLeaf = (): DraftPageGroupRuleLeaf => ({
  kind: "rule",
  id: nextNodeId("rule"),
  field: "url",
  mode: "contains",
  term: "",
  not: false,
});

const createGroup = (
  operator: DraftPageGroupRuleGroup["operator"],
  rules: DraftPageGroupRuleNode[] = [createLeaf()],
): DraftPageGroupRuleGroup => ({
  kind: "group",
  id: nextNodeId("group"),
  operator,
  not: false,
  rules,
});

const draftNode = (node: PageGroupRuleNodeDto): DraftPageGroupRuleNode =>
  node.kind === "group"
    ? {
        ...createGroup(node.operator, node.rules.map(draftNode)),
        not: node.not === true,
      }
    : {
        kind: "rule",
        id: nextNodeId("rule"),
        field: node.field,
        mode: node.mode,
        term: node.term,
        not: node.not === true,
      };

/* One stored group is the root. Anything else stands for alternatives, as the
   matcher reads them. */
const buildDraft = (
  initial?: PageGroupDetail | null,
): DraftPageGroupRuleGroup => {
  const nodes = (initial?.ruleTree ?? []).map((node) =>
    draftNode(collapseRuleWrappers(node)),
  );
  const [first] = nodes;
  if (nodes.length === 1 && first?.kind === "group") return first;
  return createGroup("or", nodes.length > 0 ? nodes : undefined);
};

const draft = ref<DraftPageGroupRuleGroup>(createGroup("or"));

watch(
  () => props.initial,
  (initial) => {
    idSeed.value = 0;
    name.value = initial?.name ?? "";
    draft.value = buildDraft(initial);
  },
  { immediate: true },
);

const getNode = (path: number[]): DraftPageGroupRuleNode | null => {
  let current: DraftPageGroupRuleNode = draft.value;
  for (const index of path) {
    if (current.kind !== "group") return null;
    const next: DraftPageGroupRuleNode | undefined = current.rules[index];
    if (!next) return null;
    current = next;
  }
  return current;
};

const groupAt = (path: number[]) => {
  const node = getNode(path);
  return node?.kind === "group" ? node : null;
};
const ruleAt = (path: number[]) => {
  const node = getNode(path);
  return node?.kind === "rule" ? node : null;
};

const toggleNot = (node: DraftPageGroupRuleNode | null) => {
  if (node) node.not = !node.not;
};

const treeActions: DraftKeywordGroupRuleActions = {
  addRule: (path) => {
    groupAt(path)?.rules.push(createLeaf());
  },
  /* New subgroups hang below the root only. */
  addGroup: (path, operator = "and") => {
    if (path.length >= 1) return;
    groupAt(path)?.rules.push(createGroup(operator));
  },
  removeNode: (path) => {
    if (path.length === 0) return;
    const parent = groupAt(path.slice(0, -1));
    if (!parent) return;
    parent.rules.splice(path[path.length - 1]!, 1);
    if (parent.rules.length === 0) parent.rules.push(createLeaf());
  },
  setGroupOperator: (path, operator) => {
    const group = groupAt(path);
    if (group) group.operator = operator;
  },
  toggleGroupNot: (path) => toggleNot(groupAt(path)),
  setRuleMode: (path, mode: PageGroupRuleMode) => {
    const rule = ruleAt(path);
    if (rule) rule.mode = mode;
  },
  setRuleField: (path, field: PageGroupRuleField) => {
    const rule = ruleAt(path);
    if (rule) rule.field = field;
  },
  setRuleTerm: (path, term) => {
    const rule = ruleAt(path);
    if (rule) rule.term = term;
  },
  toggleRuleNot: (path) => toggleNot(ruleAt(path)),
};

/** Without empty terms and empty groups; null when nothing is left. */
const toPayloadNode = (
  node: DraftPageGroupRuleNode,
): PageGroupRuleInput | null => {
  if (node.kind === "rule") {
    const term = node.term.trim();
    if (!term) return null;
    return {
      field: node.field,
      mode: node.mode,
      term,
      ...(node.not ? { not: true } : {}),
    };
  }

  const rules = node.rules
    .map(toPayloadNode)
    .filter((rule): rule is PageGroupRuleInput => rule !== null);
  if (rules.length === 0) return null;
  return {
    kind: "group",
    operator: node.operator,
    rules,
    ...(node.not ? { not: true } : {}),
  };
};

/* The server wraps what it gets in an "or" group, so a plain "or" root sends
   its rules and every other root sends itself. */
const payloadRules = computed<PageGroupRuleInput[]>(() => {
  const root = toPayloadNode(draft.value);
  if (!root) return [];
  return root.kind === "group" && root.operator === "or" && !root.not
    ? root.rules
    : [root];
});

const toMatcherNode = (node: PageGroupRuleInput): PageGroupRuleTreeNode =>
  node.kind === "group"
    ? { ...node, rules: node.rules.map(toMatcherNode) }
    : {
        ...node,
        kind: "rule",
        normalizedTerm: normalizePageGroupText(node.term),
      };

const matcherNodes = computed(() => payloadRules.value.map(toMatcherNode));

const preview = computed(() =>
  matcherNodes.value.length === 0
    ? { matched: [], capped: false }
    : filterPagesByRuleNodes(
        props.pages.map((page) => ({
          id: page.id,
          url: page.url,
          title: page.title,
        })),
        matcherNodes.value,
      ),
);

/* Matching against a list that failed or is still loading would read as
   "nothing matches". */
const previewBlocker = computed(() => {
  if (props.previewState === "loading") {
    return t("detail.ruleEditor.previewLoading");
  }
  return props.previewState === "failed"
    ? t("detail.ruleEditor.previewFailedPages")
    : null;
});

const previewLabel = computed(() => {
  if (previewBlocker.value) return previewBlocker.value;
  if (matcherNodes.value.length === 0) return t("detail.rules.noValidRule");
  const count = preview.value.matched.length;
  const prefix = preview.value.capped ? "≥ " : "≈ ";
  return t(
    "detail.ruleEditor.previewPages",
    { count: `${prefix}${formatInt(count)}` },
    count,
  );
});

const previewNames = computed(() =>
  preview.value.matched.map((match) => match.title || match.url),
);

const canSubmit = computed(
  () =>
    name.value.trim().length > 0 &&
    payloadRules.value.length > 0 &&
    !props.submitting,
);

const submit = () => {
  if (!canSubmit.value) return;
  emit("submit", { name: name.value.trim(), rules: payloadRules.value });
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
          initial
            ? $t("detail.ruleEditor.editPageGroup")
            : $t("detail.ruleEditor.newPageGroup")
        }}
      </h2>
      <p class="mt-1 text-xs text-muted-foreground">
        {{ $t("detail.ruleEditor.pageGroupHelp") }}
      </p>
    </div>

    <form
      :class="isDrawer ? 'flex flex-1 flex-col gap-4' : 'space-y-4 px-4 py-4'"
      @submit.prevent="submit"
    >
      <div class="space-y-1.5">
        <Label for="page-group-name">
          {{ $t("detail.ruleEditor.name") }}
        </Label>
        <Input
          id="page-group-name"
          v-model="name"
          type="text"
          maxlength="120"
          :placeholder="$t('detail.ruleEditor.pageGroupPlaceholder')"
          :class="isDrawer ? 'h-[34px]' : 'h-8 max-w-sm'"
        />
      </div>

      <div class="space-y-2">
        <span class="text-xs font-medium text-muted-foreground">{{
          isDrawer
            ? $t("detail.rules.conditions")
            : $t("detail.ruleEditor.rules")
        }}</span>
        <AppKeywordGroupRuleBuilderNode
          :node="draft"
          :path="[]"
          :depth="0"
          :actions="treeActions"
          :simple-mode="false"
          :show-operator="true"
          :can-delete="false"
          :drawer="isDrawer"
          field-select
        />
      </div>

      <AppRuleMatchPreview
        v-if="isDrawer"
        :valid="matcherNodes.length > 0"
        :names="previewNames"
        :capped="preview.capped"
        :unavailable="previewBlocker !== null"
        noun="pages"
      />
      <p v-else class="text-xs text-muted-foreground">
        {{ previewLabel }}
        <span v-if="!previewBlocker && preview.capped" class="text-warning">
          {{
            $t("detail.ruleEditor.capped", {
              count: formatInt(PAGE_GROUP_MATCH_CAP),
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
            initial
              ? $t("detail.ruleEditor.save")
              : $t("detail.ruleEditor.createPageGroup")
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
