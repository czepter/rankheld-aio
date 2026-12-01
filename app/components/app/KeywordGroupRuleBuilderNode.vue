<script setup lang="ts">
import { computed } from "vue";

import type { KeywordGroupRuleMode } from "~~/shared/utils/keyword-group-match";
import { Input } from "~/components/ui/input";
import type {
  DraftKeywordGroupRuleActions,
  DraftKeywordGroupRuleNode,
  DraftKeywordGroupRuleLeaf,
} from "./KeywordGroupRuleBuilderNode.types";
import type {
  DraftPageGroupRuleLeaf,
  DraftPageGroupRuleNode,
} from "./PageGroupRuleBuilderNode.types";
import {
  PAGE_GROUP_RULE_FIELDS,
  type PageGroupRuleField,
} from "~~/shared/utils/page-group-match";

defineOptions({
  name: "KeywordGroupRuleBuilderNode",
});

type RuleModeOption = {
  value: string;
  labelKey: string;
  mode: KeywordGroupRuleMode;
  not: boolean;
};

const RULE_MODE_OPTIONS: RuleModeOption[] = (
  [
    ["contains", "contains"],
    ["starts_with", "startsWith"],
    ["ends_with", "endsWith"],
    ["exact", "exact"],
  ] as const
).flatMap(([mode, key]) => [
  {
    value: mode,
    mode,
    not: false,
    labelKey: `detail.ruleEditor.modes.${key}`,
  },
  {
    value: `not:${mode}`,
    mode,
    not: true,
    labelKey: `detail.ruleEditor.notModes.${key}`,
  },
]);

/* A ring inside the control: the shared box around a rule cannot clip it. */
const RING_CLASS =
  "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

const props = defineProps<{
  node: DraftKeywordGroupRuleNode | DraftPageGroupRuleNode;
  path: number[];
  depth: number;
  simpleMode: boolean;
  showOperator?: boolean;
  canDelete: boolean;
  actions: DraftKeywordGroupRuleActions;
  /** Narrower controls and a separator that names how rules join. */
  drawer?: boolean;
  /** Page rules also say whether they read the URL or the title. */
  fieldSelect?: boolean;
}>();

type DraftLeaf = DraftKeywordGroupRuleLeaf | DraftPageGroupRuleLeaf;

const leafField = (leaf: DraftLeaf): PageGroupRuleField =>
  "field" in leaf ? leaf.field : "url";

const termPlaceholderKey = (leaf: DraftLeaf) => {
  if (!props.fieldSelect) return "detail.ruleEditor.termPlaceholder";
  return leafField(leaf) === "url"
    ? "detail.ruleEditor.urlPlaceholder"
    : "detail.ruleEditor.titlePlaceholder";
};

const ruleModeValueForNode = (node: DraftLeaf) =>
  `${node.not ? "not:" : ""}${node.mode}`;

const setRuleModeWithNot = (
  path: number[],
  leaf: DraftLeaf,
  nextValue: string | null | undefined,
) => {
  const next = RULE_MODE_OPTIONS.find((option) => option.value === nextValue);
  if (!next) return;
  props.actions.setRuleMode(path, next.mode);
  if (Boolean(leaf.not) !== next.not) {
    props.actions.toggleRuleNot(path);
  }
};

const showGroupOperator = computed(() => props.showOperator ?? true);
</script>

<template>
  <div :class="`space-y-2 ${depth > 0 ? 'pl-3' : ''}`">
    <div
      v-if="node.kind === 'group'"
      class="rounded-sm border border-border bg-secondary/30 p-2"
    >
      <div class="flex flex-wrap items-start gap-2">
        <button
          v-if="canDelete"
          type="button"
          class="inline-flex size-6 shrink-0 items-center justify-center rounded-sm border border-border text-muted-foreground transition-colors hover:text-destructive"
          :aria-label="$t('detail.ruleEditor.deleteGroup')"
          @click="actions.removeNode(path)"
        >
          <Icon name="lucide:x" class="size-3.5" aria-hidden="true" />
        </button>

        <div
          v-if="showGroupOperator && node.rules.length >= 2"
          class="inline-flex min-h-8 items-center gap-2 rounded-sm border border-border bg-background px-2 text-xs"
        >
          <span class="text-muted-foreground">
            {{ $t("detail.ruleEditor.groupLogic") }}:
          </span>
          <Select
            :model-value="node.operator"
            :aria-label="$t('detail.ruleEditor.groupLogic')"
            @update:model-value="
              actions.setGroupOperator(path, ($event as 'and' | 'or') ?? 'and')
            "
          >
            <SelectTrigger
              class="w-32 bg-transparent text-xs"
              :aria-label="$t('detail.ruleEditor.groupLogic')"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start" class="min-w-[8rem]">
              <SelectItem value="and">
                {{ $t("detail.ruleEditor.and") }}
              </SelectItem>
              <SelectItem value="or">
                {{ $t("detail.ruleEditor.or") }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <!-- A negation is never hidden, whatever the group holds. -->
        <label
          v-if="node.not || (showGroupOperator && node.rules.length >= 2)"
          class="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border px-2 text-xs"
        >
          <input
            type="checkbox"
            :checked="node.not"
            class="size-3.5 rounded border-border bg-background text-primary focus:ring-offset-0"
            @change="actions.toggleGroupNot(path)"
          />
          <span>{{ $t("detail.ruleEditor.not") }}</span>
        </label>

        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border px-2 text-xs text-primary transition-colors hover:bg-background"
          @click="actions.addRule(path)"
        >
          <Icon name="lucide:plus" class="size-3.5" aria-hidden="true" />
          {{ $t("detail.ruleEditor.rule") }}
        </button>

        <button
          v-if="!simpleMode && depth < 1"
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border px-2 text-xs text-primary transition-colors hover:bg-background"
          @click="actions.addGroup(path)"
        >
          <Icon name="lucide:folder-plus" class="size-3.5" aria-hidden="true" />
          {{ $t("detail.ruleEditor.subgroup") }}
        </button>
      </div>

      <div class="mt-2 space-y-2">
        <template v-for="(child, index) in node.rules" :key="child.id">
          <AppRuleJoinSeparator
            v-if="drawer && index > 0"
            :operator="node.operator"
          />
          <KeywordGroupRuleBuilderNode
            :node="child"
            :path="[...path, index]"
            :depth="depth + 1"
            :actions="actions"
            :simple-mode="simpleMode"
            :show-operator="showGroupOperator"
            :can-delete="node.rules.length > 1"
            :drawer="drawer"
            :field-select="fieldSelect"
          />
        </template>
        <p v-if="node.rules.length === 0" class="text-xs text-muted-foreground">
          {{ $t("detail.ruleEditor.emptyGroup") }}
        </p>
      </div>
    </div>

    <div v-else class="flex flex-wrap items-center gap-2">
      <button
        v-if="canDelete"
        type="button"
        class="inline-flex size-6 shrink-0 items-center justify-center rounded-sm border border-border text-muted-foreground transition-colors hover:text-destructive"
        :aria-label="$t('detail.ruleEditor.deleteRule')"
        @click="actions.removeNode(path)"
      >
        <Icon name="lucide:x" class="size-3.5" aria-hidden="true" />
      </button>

      <!-- No overflow clipping here: it would cut off a focus ring. -->
      <div
        class="flex min-h-8 min-w-0 flex-1 rounded-sm border border-border bg-background"
        :class="{ 'flex-wrap': fieldSelect }"
      >
        <Select
          v-if="fieldSelect"
          :model-value="leafField(node as DraftLeaf)"
          @update:model-value="
            actions.setRuleField?.(path, $event as PageGroupRuleField)
          "
        >
          <SelectTrigger
            class="h-8 w-24 rounded-sm border-0 border-r border-border bg-transparent px-2 text-xs"
            :class="RING_CLASS"
            :aria-label="$t('detail.ruleEditor.field')"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            <SelectItem
              v-for="field in PAGE_GROUP_RULE_FIELDS"
              :key="field"
              :value="field"
              class="text-sm"
            >
              {{ $t(`detail.rules.field.${field}`) }}
            </SelectItem>
          </SelectContent>
        </Select>

        <Select
          :model-value="ruleModeValueForNode(node as DraftLeaf)"
          size="sm"
          @update:model-value="
            setRuleModeWithNot(path, node as DraftLeaf, $event as string)
          "
        >
          <SelectTrigger
            class="h-8 rounded-sm border-0 border-r border-border bg-transparent px-2 text-xs"
            :class="[RING_CLASS, drawer ? 'w-32 sm:w-44' : 'w-48']"
            :aria-label="$t('detail.ruleEditor.modeLabel')"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            <SelectItem
              v-for="option in RULE_MODE_OPTIONS"
              :key="option.value"
              :value="option.value"
              class="text-sm"
            >
              {{ $t(option.labelKey) }}
            </SelectItem>
          </SelectContent>
        </Select>

        <!-- With a field select the term takes a line of its own. -->
        <div
          class="flex min-w-0 flex-1"
          :class="
            fieldSelect
              ? drawer
                ? 'basis-full border-t border-border'
                : 'basis-full border-t border-border sm:basis-48 sm:border-t-0'
              : ''
          "
        >
          <Input
            class="h-8 min-w-0 flex-1 rounded-sm border-0 pl-3 text-sm text-foreground"
            :class="RING_CLASS"
            :model-value="node.term"
            :placeholder="$t(termPlaceholderKey(node as DraftLeaf))"
            :aria-label="$t('detail.ruleEditor.term')"
            @update:model-value="
              actions.setRuleTerm(path, String($event ?? ''))
            "
          />
        </div>
      </div>
    </div>
  </div>
</template>
