<script setup lang="ts">
import { computed } from "vue";

import type { KeywordGroupRuleMode } from "~~/shared/utils/keyword-group-match";
import { Input } from "~/components/ui/input";
import type {
  DraftKeywordGroupRuleActions,
  DraftKeywordGroupRuleNode,
  DraftKeywordGroupRuleLeaf,
} from "./KeywordGroupRuleBuilderNode.types";

defineOptions({
  name: "KeywordGroupRuleBuilderNode",
});

type RuleModeOption = {
  value: string;
  label: string;
  mode: KeywordGroupRuleMode;
  not: boolean;
};

const RULE_MODE_OPTIONS: RuleModeOption[] = [
  { value: "contains", mode: "contains", not: false, label: "enthält" },
  {
    value: "not:contains",
    mode: "contains",
    not: true,
    label: "enthält nicht",
  },
  {
    value: "starts_with",
    mode: "starts_with",
    not: false,
    label: "beginnt mit",
  },
  {
    value: "not:starts_with",
    mode: "starts_with",
    not: true,
    label: "beginnt nicht mit",
  },
  { value: "ends_with", mode: "ends_with", not: false, label: "endet mit" },
  {
    value: "not:ends_with",
    mode: "ends_with",
    not: true,
    label: "endet nicht mit",
  },
  { value: "exact", mode: "exact", not: false, label: "exakt" },
  { value: "not:exact", mode: "exact", not: true, label: "exakt nicht" },
];

const props = defineProps<{
  node: DraftKeywordGroupRuleNode;
  path: number[];
  depth: number;
  simpleMode: boolean;
  showOperator?: boolean;
  canDelete: boolean;
  actions: DraftKeywordGroupRuleActions;
  /** Narrower controls and a separator that names how rules join. */
  drawer?: boolean;
}>();

const ruleModeValueForNode = (node: DraftKeywordGroupRuleLeaf) =>
  `${node.not ? "not:" : ""}${node.mode}`;

const setRuleModeWithNot = (
  path: number[],
  leaf: DraftKeywordGroupRuleLeaf,
  nextValue: string | null | undefined,
) => {
  const next = RULE_MODE_OPTIONS.find((option) => option.value === nextValue);
  if (!next) return;
  props.actions.setRuleMode(path, next.mode);
  if (leaf.not !== next.not) {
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
          :aria-label="`Gruppe löschen`"
          @click="actions.removeNode(path)"
        >
          <Icon name="lucide:x" class="size-3.5" aria-hidden="true" />
        </button>

        <div
          v-if="showGroupOperator && node.rules.length >= 2"
          class="inline-flex min-h-8 items-center gap-2 rounded-sm border border-border bg-background px-2 text-xs"
        >
          <span class="text-muted-foreground">Gruppenlogik:</span>
          <Select
            :model-value="node.operator"
            aria-label="Gruppenlogik"
            @update:model-value="
              actions.setGroupOperator(path, ($event as 'and' | 'or') ?? 'and')
            "
          >
            <SelectTrigger
              class="w-32 bg-transparent text-xs"
              aria-label="Gruppenlogik"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start" class="min-w-[8rem]">
              <SelectItem value="and">UND</SelectItem>
              <SelectItem value="or">ODER</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <label
          v-if="showGroupOperator && node.rules.length >= 2"
          class="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border px-2 text-xs"
        >
          <input
            type="checkbox"
            :checked="node.not"
            class="size-3.5 rounded border-border bg-background text-primary focus:ring-offset-0"
            @change="actions.toggleGroupNot(path)"
          />
          <span>nicht</span>
        </label>

        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border px-2 text-xs text-primary transition-colors hover:bg-background"
          @click="actions.addRule(path)"
        >
          <Icon name="lucide:plus" class="size-3.5" aria-hidden="true" />
          Regel
        </button>

        <button
          v-if="!simpleMode && depth < 1"
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border px-2 text-xs text-primary transition-colors hover:bg-background"
          @click="actions.addGroup(path)"
        >
          <Icon name="lucide:folder-plus" class="size-3.5" aria-hidden="true" />
          Untergruppe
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
          />
        </template>
        <p v-if="node.rules.length === 0" class="text-xs text-muted-foreground">
          Füge eine Regel oder Untergruppe hinzu.
        </p>
      </div>
    </div>

    <div v-else class="flex flex-wrap items-center gap-2">
      <button
        v-if="canDelete"
        type="button"
        class="inline-flex size-6 shrink-0 items-center justify-center rounded-sm border border-border text-muted-foreground transition-colors hover:text-destructive"
        :aria-label="`Regel löschen`"
        @click="actions.removeNode(path)"
      >
        <Icon name="lucide:x" class="size-3.5" aria-hidden="true" />
      </button>

      <div
        class="inline-flex min-h-8 min-w-0 flex-1 overflow-hidden rounded-sm border border-border bg-background"
      >
        <Select
          :model-value="ruleModeValueForNode(node as DraftKeywordGroupRuleLeaf)"
          :aria-label="`Regelmodus`"
          size="sm"
          class="z-10"
          @update:model-value="
            setRuleModeWithNot(
              path,
              node as DraftKeywordGroupRuleLeaf,
              $event as string,
            )
          "
        >
          <SelectTrigger
            class="h-8 border-0 border-r border-border bg-transparent px-2 text-xs"
            :class="drawer ? 'w-32 sm:w-44' : 'w-48'"
            aria-label="Regelmodus"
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
              {{ option.label }}
            </SelectItem>
          </SelectContent>
        </Select>

        <Input
          class="h-8 min-w-0 flex-1 rounded-none border-0 pl-3 text-sm text-foreground focus-visible:ring-0"
          :model-value="node.term"
          :placeholder="`Begriff, z. B. hochzeitsfotograf`"
          aria-label="Suchbegriff"
          @update:model-value="actions.setRuleTerm(path, String($event ?? ''))"
        />
      </div>
    </div>
  </div>
</template>
