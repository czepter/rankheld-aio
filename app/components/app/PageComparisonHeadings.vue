<script setup lang="ts">
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import { COLUMN_COLOR } from "~~/shared/utils/page-comparison-columns";
import {
  buildHeadingRows,
  markWords,
  OUTLINE_LIMIT,
} from "~~/shared/utils/page-comparison-rows-overview";

const props = defineProps<{ cmp: PageComparisonDto }>();

const { t, locale } = useI18n();
const rows = computed(() => buildHeadingRows(props.cmp, t, locale.value));
const cols = computed(() => (props.cmp.pages.length === 3 ? 3 : 2));
const GRID = {
  2: "md:grid-cols-[minmax(0,1.1fr)_repeat(2,minmax(0,1fr))]",
  3: "md:grid-cols-[minmax(0,1.1fr)_repeat(3,minmax(0,1fr))]",
} as const;
const INDENT = { 1: "", 2: "pl-3.5", 3: "pl-7" } as const;

const outlines = computed(() =>
  props.cmp.pages.map((page) => {
    const outline = page.signals?.headings.outline ?? null;
    return {
      slot: page.slot,
      domain: page.domain,
      entries: (outline ?? []).slice(0, OUTLINE_LIMIT).map((entry) => ({
        level: entry.level,
        parts: markWords(entry.text, props.cmp.keyword),
      })),
      more: Math.max(0, (outline?.length ?? 0) - OUTLINE_LIMIT),
      read: outline !== null,
    };
  }),
);
const hasOutline = computed(() => outlines.value.some((o) => o.entries.length));

const missing = computed(() => props.cmp.derived.missingSections);
/* "Both" only when every section is missing from two rivals; a blocked rival
   leaves entries of one. */
const missingLabel = computed(() =>
  missing.value.every((entry) => entry.rivalSlots.length === 2)
    ? t("pageComparison.headings.missing")
    : t("pageComparison.headings.missingOne"),
);
</script>

<template>
  <AppPageComparisonCard
    id="ueberschriften"
    :title="$t('pageComparison.sections.headings')"
  >
    <AppPageComparisonRow
      v-for="row in rows"
      :key="row.key"
      :row="row"
      :cols="cols"
    />
    <div
      v-if="hasOutline"
      class="grid gap-x-6 gap-y-5 border-b border-line-soft py-3 last:border-b-0"
      :class="GRID[cols]"
    >
      <div class="hidden md:block" aria-hidden="true" />
      <div v-for="outline in outlines" :key="outline.slot" class="min-w-0">
        <div
          class="mb-1 flex items-center gap-2 text-[13px] font-medium md:hidden"
        >
          <AppPageComparisonSwatch
            :color="COLUMN_COLOR[outline.slot] ?? 'grey'"
          />
          {{ outline.domain }}
        </div>
        <p v-if="!outline.read" class="text-[14.5px] text-fg-3">–</p>
        <ol v-else class="m-0 list-none p-0">
          <li
            v-for="(entry, index) in outline.entries"
            :key="index"
            class="flex items-baseline gap-2.5 py-1.5 text-[13.5px] [overflow-wrap:anywhere]"
            :class="INDENT[entry.level]"
          >
            <span
              class="w-5 shrink-0 font-mono text-[11px] font-medium text-fg-3"
            >
              H{{ entry.level }}
            </span>
            <span>
              <template v-for="(part, at) in entry.parts" :key="at">
                <mark
                  v-if="part.marked"
                  class="rounded-[3px] bg-blue/20 px-0.5 text-inherit"
                  >{{ part.text }}</mark
                >
                <template v-else>{{ part.text }}</template>
              </template>
            </span>
          </li>
        </ol>
        <p v-if="outline.more > 0" class="py-1.5 text-[13px] text-fg-3">
          {{ $t("pageComparison.headings.more", { n: outline.more }) }}
        </p>
      </div>
    </div>
    <AppPageComparisonRow
      v-if="missing.length > 0"
      :row="{ key: 'missing', label: missingLabel, cells: [], rowKind: 'span' }"
      :cols="cols"
    >
      <div class="flex flex-wrap gap-1.5">
        <RhChip v-for="entry in missing" :key="entry.text" tone="warn">
          {{ entry.text }}
        </RhChip>
      </div>
    </AppPageComparisonRow>
  </AppPageComparisonCard>
</template>
