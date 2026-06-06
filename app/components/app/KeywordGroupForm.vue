<script setup lang="ts">
import { computed, ref, watch } from "vue";

import type { QueryRow } from "~/composables/useProjectData";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  KEYWORD_GROUP_MATCH_CAP,
  KEYWORD_GROUP_RULE_MODES,
  buildKeywordGroupRule,
  filterQueriesByRules,
  type KeywordGroupRuleMode,
} from "~~/shared/utils/keyword-group-match";
import { formatInt } from "~/utils/prototype-format";
import type {
  KeywordGroupDetail,
  KeywordGroupRuleInput,
} from "~~/shared/types/keyword-groups";

const props = defineProps<{
  queries: QueryRow[];
  initial?: KeywordGroupDetail | null;
  submitting?: boolean;
  errorMessage?: string | null;
}>();

const emit = defineEmits<{
  submit: [payload: { name: string; rules: KeywordGroupRuleInput[] }];
  cancel: [];
}>();

const MODE_LABELS: Record<KeywordGroupRuleMode, string> = {
  contains: "enthält",
  starts_with: "beginnt mit",
  ends_with: "endet mit",
  exact: "exakt",
};

type DraftRule = { mode: KeywordGroupRuleMode; term: string };

const name = ref("");
const rules = ref<DraftRule[]>([{ mode: "contains", term: "" }]);

watch(
  () => props.initial,
  (initial) => {
    name.value = initial?.name ?? "";
    rules.value =
      initial && initial.rules.length > 0
        ? initial.rules.map((rule) => ({ mode: rule.mode, term: rule.term }))
        : [{ mode: "contains", term: "" }];
  },
  { immediate: true },
);

const isEditing = computed(() => Boolean(props.initial));

const addRule = () => rules.value.push({ mode: "contains", term: "" });
const removeRule = (index: number) => {
  rules.value.splice(index, 1);
  if (rules.value.length === 0) {
    rules.value.push({ mode: "contains", term: "" });
  }
};

// Normalize the project's loaded queries once for the live preview. This is the
// SAME matcher the server uses, so the preview count matches the detail page.
const normalizedQueries = computed(() =>
  props.queries.map((query) => ({
    normalizedQuery: normalizeProjectKeywordQuery(query.query),
  })),
);

const matcherRules = computed(() =>
  rules.value
    .filter((rule) => rule.term.trim().length > 0)
    .map((rule) => buildKeywordGroupRule(rule.mode, rule.term)),
);

const preview = computed(() =>
  matcherRules.value.length === 0
    ? { matched: [], capped: false }
    : filterQueriesByRules(normalizedQueries.value, matcherRules.value),
);

const previewLabel = computed(() => {
  if (matcherRules.value.length === 0) return "Noch keine Regel definiert";
  const count = preview.value.matched.length;
  const prefix = preview.value.capped ? "≥ " : "≈ ";
  return `${prefix}${formatInt(count)} passende Keywords`;
});

const canSubmit = computed(
  () =>
    name.value.trim().length > 0 &&
    matcherRules.value.length > 0 &&
    !props.submitting,
);

const submit = () => {
  if (!canSubmit.value) return;
  emit("submit", {
    name: name.value.trim(),
    rules: rules.value
      .filter((rule) => rule.term.trim().length > 0)
      .map((rule) => ({ mode: rule.mode, term: rule.term.trim() })),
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
        <label for="group-name" class="text-xs font-medium text-muted-foreground">
          Name
        </label>
        <input
          id="group-name"
          v-model="name"
          type="text"
          maxlength="120"
          placeholder="z. B. Hochzeitsfotograf"
          class="h-8 w-full max-w-sm rounded-sm border border-border bg-secondary px-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
        />
      </div>

      <div class="space-y-2">
        <span class="text-xs font-medium text-muted-foreground">Regeln</span>
        <div
          v-for="(rule, index) in rules"
          :key="index"
          class="flex items-center gap-2"
        >
          <select
            v-model="rule.mode"
            class="h-8 rounded-sm border border-border bg-secondary px-2 text-sm text-foreground focus:border-primary focus:outline-none"
            :aria-label="`Regeltyp ${index + 1}`"
          >
            <option v-for="mode in KEYWORD_GROUP_RULE_MODES" :key="mode" :value="mode">
              {{ MODE_LABELS[mode] }}
            </option>
          </select>
          <input
            v-model="rule.term"
            type="text"
            maxlength="200"
            placeholder="Begriff, z. B. hochzeitsfotograf"
            class="h-8 flex-1 rounded-sm border border-border bg-secondary px-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
          <button
            type="button"
            class="inline-flex size-8 shrink-0 items-center justify-center rounded-sm border border-border text-muted-foreground transition-colors hover:text-destructive"
            :aria-label="`Regel ${index + 1} entfernen`"
            @click="removeRule(index)"
          >
            <Icon name="lucide:x" class="size-3.5" aria-hidden="true" />
          </button>
        </div>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-primary transition-colors hover:underline"
          @click="addRule"
        >
          <Icon name="lucide:plus" class="size-3.5" aria-hidden="true" />
          Regel hinzufügen
        </button>
      </div>

      <p class="text-xs text-muted-foreground">
        {{ previewLabel }}
        <span v-if="preview.capped" class="text-warning">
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
