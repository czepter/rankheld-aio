<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { formatInt } from "~/utils/prototype-format";
import {
  PAGE_GROUP_MATCH_CAP,
  filterPagesByRuleNodes,
  type PageGroupRuleField,
  type PageGroupRuleMode,
  type PageGroupRuleTreeNode,
} from "~~/shared/utils/page-group-match";
import type {
  PageGroupDetail,
  PageGroupRuleInput,
  PageGroupRuleInputLeaf,
  PageGroupRuleNodeDto,
} from "~~/shared/types/page-groups";
import type { ProjectPageListItem } from "~/composables/useProjectData";

type DraftRule = {
  id: string;
  field: PageGroupRuleField;
  mode: PageGroupRuleMode;
  term: string;
};

const props = defineProps<{
  pages: ProjectPageListItem[];
  initial?: PageGroupDetail | null;
  submitting?: boolean;
  errorMessage?: string | null;
  /** In a drawer the form brings no card or heading of its own. */
  variant?: "card" | "drawer";
  /** The pages could not be loaded, so no match count is shown. */
  previewUnavailable?: boolean;
}>();

const emit = defineEmits<{
  submit: [payload: { name: string; rules: PageGroupRuleInput[] }];
  cancel: [];
}>();

const FIELD_LABELS: Record<PageGroupRuleField, string> = {
  url: "URL",
  title: "Titel",
};

const MODE_LABELS: Record<PageGroupRuleMode, string> = {
  contains: "enthält",
  starts_with: "beginnt mit",
  ends_with: "endet mit",
  exact: "exakt",
};

const isDrawer = computed(() => props.variant === "drawer");

const name = ref("");
const idSeed = ref(0);
const rules = ref<DraftRule[]>([]);

const nextRule = (): DraftRule => ({
  id: `rule-${++idSeed.value}`,
  field: "url",
  mode: "contains",
  term: "",
});

const collectLeaves = (nodes: PageGroupRuleNodeDto[]): DraftRule[] => {
  const leaves: DraftRule[] = [];

  const visit = (node: PageGroupRuleNodeDto) => {
    if (node.kind === "group") {
      node.rules.forEach(visit);
      return;
    }

    leaves.push({
      id: `rule-${++idSeed.value}`,
      field: node.field,
      mode: node.mode,
      term: node.term,
    });
  };

  nodes.forEach(visit);
  return leaves;
};

const setInitial = (initial?: PageGroupDetail | null) => {
  idSeed.value = 0;
  name.value = initial?.name ?? "";
  const initialRules = initial ? collectLeaves(initial.ruleTree) : [];
  rules.value = initialRules.length > 0 ? initialRules : [nextRule()];
};

watch(() => props.initial, setInitial, { immediate: true });

const addRule = () => {
  rules.value.push(nextRule());
};

const removeRule = (id: string) => {
  if (rules.value.length <= 1) return;
  rules.value = rules.value.filter((rule) => rule.id !== id);
};

const payloadRules = computed<PageGroupRuleInputLeaf[]>(() =>
  rules.value
    .filter((rule) => rule.term.trim().length > 0)
    .map((rule) => ({
      field: rule.field,
      mode: rule.mode,
      term: rule.term,
    })),
);

const matcherNodes = computed<PageGroupRuleTreeNode[]>(() =>
  payloadRules.value.map((rule) => ({
    kind: "rule",
    field: rule.field,
    mode: rule.mode,
    term: rule.term,
    normalizedTerm: rule.term.trim().toLowerCase().replace(/\s+/g, " "),
  })),
);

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

const previewLabel = computed(() => {
  if (matcherNodes.value.length === 0)
    return "Noch keine gültige Regel definiert";
  const prefix = preview.value.capped ? "≥ " : "≈ ";
  return `${prefix}${formatInt(preview.value.matched.length)} passende Seiten`;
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
        {{ initial ? "Seitengruppe bearbeiten" : "Neue Seitengruppe" }}
      </h2>
      <p class="mt-1 text-xs text-muted-foreground">
        Regeln laufen gegen kanonische Seiten nach URL- und
        Canonical-Zusammenführung.
      </p>
    </div>

    <form
      :class="isDrawer ? 'flex flex-1 flex-col gap-4' : 'space-y-4 px-4 py-4'"
      @submit.prevent="submit"
    >
      <div class="space-y-1.5">
        <Label for="page-group-name">Name</Label>
        <Input
          id="page-group-name"
          v-model="name"
          type="text"
          maxlength="120"
          placeholder="z. B. Blog"
          :class="isDrawer ? 'h-[34px]' : 'h-8 max-w-sm'"
        />
      </div>

      <div class="space-y-2">
        <div class="flex items-center justify-between gap-3">
          <span class="text-xs font-medium text-muted-foreground">{{
            isDrawer ? $t("detail.rules.conditions") : "Regeln"
          }}</span>
          <Button type="button" variant="outline" size="sm" @click="addRule">
            <Icon name="lucide:plus" class="mr-1 size-3.5" aria-hidden="true" />
            Regel
          </Button>
        </div>

        <div class="space-y-2">
          <template v-for="(rule, index) in rules" :key="rule.id">
            <AppRuleJoinSeparator v-if="isDrawer && index > 0" operator="or" />
            <div
              class="flex flex-wrap items-center gap-2 rounded-sm border border-border bg-secondary/30 p-2"
            >
              <Select v-model="rule.field">
                <SelectTrigger
                  class="h-8 w-28 bg-background text-xs"
                  aria-label="Feld"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectItem
                    v-for="(label, value) in FIELD_LABELS"
                    :key="value"
                    :value="value"
                  >
                    {{ label }}
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select v-model="rule.mode">
                <SelectTrigger
                  class="h-8 w-36 bg-background text-xs"
                  aria-label="Regelmodus"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectItem
                    v-for="(label, value) in MODE_LABELS"
                    :key="value"
                    :value="value"
                  >
                    {{ label }}
                  </SelectItem>
                </SelectContent>
              </Select>

              <Input
                v-model="rule.term"
                class="h-8 min-w-48 flex-1 bg-background text-sm"
                :placeholder="rule.field === 'url' ? '/blog/' : 'Ratgeber'"
                aria-label="Suchbegriff"
              />

              <Button
                type="button"
                variant="outline"
                size="icon"
                class="size-8"
                :disabled="rules.length <= 1"
                @click="removeRule(rule.id)"
              >
                <Icon name="lucide:x" class="size-3.5" aria-hidden="true" />
                <span class="sr-only">Regel entfernen</span>
              </Button>
            </div>
          </template>
        </div>
      </div>

      <AppRuleMatchPreview
        v-if="isDrawer"
        :valid="matcherNodes.length > 0"
        :names="previewNames"
        :capped="preview.capped"
        :unavailable="previewUnavailable"
        noun="pages"
      />
      <p v-else class="text-xs text-muted-foreground">
        {{ previewLabel }}
        <span v-if="preview.capped" class="text-warning">
          (auf {{ formatInt(PAGE_GROUP_MATCH_CAP) }} begrenzt)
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
          {{ initial ? "Speichern" : "Seitengruppe erstellen" }}
        </Button>
        <Button type="button" variant="outline" @click="emit('cancel')">
          Abbrechen
        </Button>
      </div>
    </form>
  </div>
</template>
