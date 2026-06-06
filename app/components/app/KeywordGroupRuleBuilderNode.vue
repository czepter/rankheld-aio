<script setup lang="ts">
import { computed } from "vue";

import { KEYWORD_GROUP_RULE_MODES } from "~~/shared/utils/keyword-group-match";
import type { KeywordGroupRuleMode } from "~~/shared/utils/keyword-group-match";
import type {
  DraftKeywordGroupRuleActions,
  DraftKeywordGroupRuleGroup,
  DraftKeywordGroupRuleNode,
} from "./KeywordGroupRuleBuilderNode.types";

defineOptions({
  name: "KeywordGroupRuleBuilderNode",
});

const MODE_LABELS: Record<KeywordGroupRuleMode, string> = {
  contains: "enthält",
  starts_with: "beginnt mit",
  ends_with: "endet mit",
  exact: "exakt",
};

const props = defineProps<{
  node: DraftKeywordGroupRuleNode;
  path: number[];
  depth: number;
  simpleMode: boolean;
  showOperator?: boolean;
  canDelete: boolean;
  actions: DraftKeywordGroupRuleActions;
}>();

const showGroupOperator = computed(() =>
  props.showOperator ?? true,
);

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
          @update:model-value="
            actions.setGroupOperator(
              path,
                ($event as 'and' | 'or') ?? 'and',
              )
            "
            aria-label="Gruppenlogik"
          >
            <SelectTrigger class="w-32 bg-transparent text-xs">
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
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border px-2 text-xs text-primary transition-colors hover:bg-background"
          v-if="!simpleMode && depth < 1"
          @click="actions.addGroup(path)"
        >
          <Icon name="lucide:folder-plus" class="size-3.5" aria-hidden="true" />
          Untergruppe
        </button>
      </div>

      <div class="mt-2 space-y-2">
        <KeywordGroupRuleBuilderNode
          v-for="(child, index) in node.rules"
          :key="child.id"
          :node="child"
          :path="[...path, index]"
          :depth="depth + 1"
          :actions="actions"
          :simple-mode="simpleMode"
          :show-operator="showGroupOperator"
          :can-delete="node.rules.length > 1"
        />
        <p v-if="node.rules.length === 0" class="text-xs text-muted-foreground">
          Füge eine Regel oder Untergruppe hinzu.
        </p>
      </div>
    </div>

    <div
      v-else
      class="flex flex-wrap items-center gap-2 rounded-sm border border-border bg-background p-2"
    >
      <button
        v-if="canDelete"
        type="button"
        class="inline-flex size-6 shrink-0 items-center justify-center rounded-sm border border-border text-muted-foreground transition-colors hover:text-destructive"
        :aria-label="`Regel löschen`"
        @click="actions.removeNode(path)"
      >
        <Icon name="lucide:x" class="size-3.5" aria-hidden="true" />
      </button>

      <label class="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border px-2 text-xs">
        <input
          type="checkbox"
          :checked="node.not"
          class="size-3.5 rounded border-border bg-background text-primary focus:ring-offset-0"
          @change="actions.toggleRuleNot(path)"
        />
        <span>nicht</span>
      </label>

      <Select
        :model-value="node.mode"
        :aria-label="`Regelmodus`"
        @update:model-value="actions.setRuleMode(path, $event as KeywordGroupRuleMode)"
      >
        <SelectTrigger class="w-48 rounded-sm border border-border bg-background text-xs text-foreground">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">
          <SelectItem
            v-for="mode in KEYWORD_GROUP_RULE_MODES"
            :key="mode"
            :value="mode"
            class="text-sm"
          >
            {{ MODE_LABELS[mode] }}
          </SelectItem>
        </SelectContent>
      </Select>

      <input
        type="text"
        class="h-8 min-w-0 flex-1 rounded-sm border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
        :value="node.term"
        :placeholder="`Begriff, z. B. hochzeitsfotograf`"
        @input="actions.setRuleTerm(path, ($event.target as HTMLInputElement).value)"
      />
    </div>
  </div>
</template>
