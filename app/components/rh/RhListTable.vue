<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import {
  clampPage,
  pageCount,
  pageRange,
  RH_LIST_LABELS,
  RH_PAGE_SIZE,
  type RhListLabels,
} from "~/utils/rh-list";
import type { SectionState } from "~/utils/section-state";
import { localeTag } from "~~/shared/utils/locale-tag";

/*
 * The card of a list page: the shared table, sliced into pages after sorting,
 * and a footer. While the request is not ready the table keeps its header (and
 * with it the chosen sort), says why, and has no rows and no footer.
 *
 * Everything not named here (rowTo, rowHref, sortValueFor, ...) is passed on
 * to the table, as are its cell slots. Only `class` stays on the card.
 */
defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    columns: Array<{
      key: string;
      label: string;
      align?: "left" | "right" | "center";
      ariaLabel?: string;
      clip?: boolean;
      sortable?: boolean;
      /** Heading over the neighbouring columns of one source. */
      group?: string;
    }>;
    rows: Array<Record<string, TableCellValue>>;
    state: SectionState;
    /** What a ready list without rows says. */
    emptyText: string;
    /** 0 draws every row and no pager. */
    pageSize?: number;
    /** Search and filters as one string; a change goes back to page 1. */
    resetKey?: string;
    /** Sum over all filtered rows, already worded. */
    sumText?: string | null;
    /** What the total is, if it is not simply everything there is. */
    totalText?: string | null;
    labels?: RhListLabels;
  }>(),
  {
    pageSize: RH_PAGE_SIZE,
    resetKey: "",
    sumText: null,
    totalText: null,
    labels: () => RH_LIST_LABELS,
  },
);

/* `class` belongs to the card, everything else to the table. A function, not
   a computed: the attributes object is not reactive. */
const attrs = useAttrs();
const tableAttrs = () => {
  const { class: _class, ...rest } = attrs;
  return rest;
};

const ready = computed(() => props.state === "ready");
const shownRows = computed(() => (ready.value ? props.rows : []));
const table = ref<{ sortedRows: Array<Record<string, TableCellValue>> }>();
/* Every row of all pages, in the order on screen. */
defineExpose({ sortedRows: () => table.value?.sortedRows ?? [] });
const notice = computed(() => {
  if (props.state === "loading") return props.labels.loading;
  if (props.state === "failed") return props.labels.failed;
  return props.emptyText;
});

const requestedPage = ref(1);
const page = computed(() =>
  clampPage(requestedPage.value, props.rows.length, props.pageSize),
);
const pages = computed(() => pageCount(props.rows.length, props.pageSize));

watch(
  () => props.resetKey,
  () => {
    requestedPage.value = 1;
  },
);
/* Without this a list that grows again would jump back to the old page. */
watch(
  () => props.rows.length,
  () => {
    if (ready.value) requestedPage.value = page.value;
  },
);

const rangeText = computed(() => {
  const { from, to } = pageRange(page.value, props.rows.length, props.pageSize);
  const total =
    props.totalText ??
    props.rows.length.toLocaleString(localeTag(props.labels.locale ?? "de"));
  return props.labels.range(from, to, total);
});
</script>

<template>
  <div
    class="min-w-0 overflow-hidden rounded-xl bg-card shadow-card"
    :class="$attrs.class"
    :data-section-state="state"
  >
    <!-- What belongs to the list and stands above its table. -->
    <slot name="top" />
    <!-- Positioned: the sort button's `sr-only` text is absolute, and a scroll
         box only holds such an element if it is its containing block. Without
         this the whole page scrolls sideways. -->
    <div class="relative overflow-x-auto">
      <AppPrototypeDataTable
        ref="table"
        v-bind="tableAttrs()"
        appearance="rh"
        :columns="columns"
        :rows="shownRows"
        :empty-text="notice"
        :empty-role="state === 'failed' ? 'alert' : undefined"
        :page-size="pageSize || undefined"
        :page="page"
        :sort-ascending-label="labels.sortAscending"
        :sort-descending-label="labels.sortDescending"
        @sort-change="requestedPage = 1"
      >
        <template v-for="(_, name) in $slots" #[name]="slotProps">
          <slot :name="name" v-bind="slotProps ?? {}" />
        </template>
      </AppPrototypeDataTable>
    </div>
    <RhPager
      v-if="pageSize > 0 && shownRows.length > 0"
      :page="page"
      :pages="pages"
      :range-text="rangeText"
      :sum-text="sumText"
      :label="labels.pager"
      :previous-label="labels.previous"
      :next-label="labels.next"
      @update:page="requestedPage = $event"
    />
    <slot name="note" />
  </div>
</template>
