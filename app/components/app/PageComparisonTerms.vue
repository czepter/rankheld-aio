<script setup lang="ts">
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import {
  buildTermRows,
  type TermFilter,
  type TermMode,
  type TermUnit,
} from "~~/shared/utils/page-comparison-rows-details";

const props = defineProps<{
  cmp: PageComparisonDto;
  loadAll: () => Promise<unknown>;
}>();

const { t } = useI18n();

const mode = ref<TermMode>("words");
const unit = ref<TermUnit>("per1000");
const filter = ref<TermFilter>("all");
const expanded = ref(false);
const loading = ref(false);
const failed = ref(false);

const cols = computed(() => props.cmp.pages.length as 2 | 3);
const view = computed(() =>
  buildTermRows(props.cmp, {
    mode: mode.value,
    unit: unit.value,
    filter: filter.value,
    expanded: expanded.value,
  }),
);

const modes = computed(() => [
  { value: "words", label: t("pageComparison.terms.words") },
  { value: "pairs", label: t("pageComparison.terms.pairs") },
]);
const units = computed(() => [
  { value: "count", label: t("pageComparison.terms.count") },
  { value: "per1000", label: t("pageComparison.terms.per1000") },
]);
const filters = computed(() => [
  { value: "all", label: t("pageComparison.terms.all") },
  { value: "missing", label: t("pageComparison.terms.missing") },
]);

async function showAll() {
  expanded.value = true;
  const loaded = props.cmp.derived.terms[mode.value].length;
  if (props.cmp.derived.terms.totalTerms[mode.value] <= loaded) return;
  loading.value = true;
  failed.value = false;
  try {
    await props.loadAll();
  } catch {
    expanded.value = false;
    failed.value = true;
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <AppPageComparisonCard
    id="woerter"
    :title="t('pageComparison.sections.terms')"
  >
    <template #controls>
      <RhSegmented
        v-model="mode"
        :options="modes"
        :label="t('pageComparison.terms.modeLabel')"
      />
      <RhSegmented
        v-model="unit"
        :options="units"
        :label="t('pageComparison.terms.unitLabel')"
      />
      <RhSegmented
        v-model="filter"
        :options="filters"
        :label="t('pageComparison.terms.filterLabel')"
      />
    </template>
    <AppPageComparisonRow
      v-for="row in view.rows"
      :key="row.key"
      :row="row"
      :cols="cols"
    />
    <p
      class="flex flex-wrap items-baseline gap-x-3 py-3.5 text-[13.5px] text-fg-2"
    >
      {{
        t("pageComparison.terms.footer", {
          shown: view.shown,
          total: view.total,
        })
      }}
      <span v-if="failed" role="alert" class="text-red">
        {{ t("pageComparison.terms.loadFailed") }}
      </span>
      <button
        v-if="view.hasMore || failed"
        type="button"
        class="rh-link cursor-pointer text-[13.5px] disabled:cursor-default disabled:opacity-50"
        :disabled="loading"
        @click="showAll"
      >
        {{ t("pageComparison.terms.showAll") }}
      </button>
    </p>
  </AppPageComparisonCard>
</template>
