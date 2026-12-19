<script setup lang="ts">
import type { RouteLocationRaw } from "vue-router";
import {
  compareTableCellValues,
  type TableCellValue,
} from "~/utils/prototype-data-table-sort";

type Column = {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  // Overrides the sort button's accessible name. Needed when `label` is
  // empty (e.g. a checkbox-select column) — an empty label leaves the
  // button with no accessible name at all.
  ariaLabel?: string;
  /** A long text (query, title, URL, rules). In the "rh" look it is cut off
   * after a set width; `title` and keyboard focus on the row show all of it. */
  clip?: boolean;
  /** `false` draws the heading as plain text, e.g. over checkboxes. */
  sortable?: boolean;
  /**
   * Columns of one group sit next to each other under a shared heading (one
   * source of a combined list). A column without a group spans both header
   * rows. Only read in the "rh" look.
   */
  group?: string;
};

type DataRow = Record<string, TableCellValue>;

type SortDirection = "asc" | "desc";

const props = withDefaults(
  defineProps<{
    columns: Column[];
    rows: DataRow[];
    emptyText?: string;
    rowTo?: (row: DataRow) => RouteLocationRaw | undefined;
    /** Row destination as a plain href. Enables anchor mode: a real link replaces the row click handler. */
    rowHref?: (row: DataRow) => string | undefined;
    /** Which column hosts the anchor in anchor mode. Defaults to the first non-empty-labelled column. */
    linkColumnKey?: string;
    cellContentClass?: (row: DataRow, column: Column) => string | undefined;
    /** Sort key for a cell, independent of what the cell renders. `undefined` falls back to the displayed value. */
    sortValueFor?: (
      row: DataRow,
      columnKey: string,
    ) => TableCellValue | null | undefined;
    /** Rows answering true sort to the end in every sort state — for "no result yet", which is not a rank. */
    rowSortsLast?: (row: DataRow) => boolean;
    /** Rows answering true stay first in every sort state — for the viewer's own row, which is a reference point rather than an entry. */
    rowSortsFirst?: (row: DataRow) => boolean;
    /** A row without a sort value stays last in both directions. */
    nullsLast?: boolean;
    /** Sort applied on first render. */
    initialSort?: { columnKey: string; direction: SortDirection };
    /** The look of the list pages. Without it the table renders as before. */
    appearance?: "rh";
    /** Rows per page, sliced after sorting. Without it every row is drawn. */
    pageSize?: number;
    /** The page to draw, from 1. Only read together with `pageSize`. */
    page?: number;
    /** ARIA role of the empty text, e.g. "alert" for a failed request. */
    emptyRole?: "alert" | "status";
    /** Rows answering true get a second line, the `row-detail` slot. */
    hasRowDetail?: (row: DataRow) => boolean;
    /** Read out after the heading of the sorted column. */
    sortAscendingLabel?: string;
    sortDescendingLabel?: string;
  }>(),
  {
    emptyText: "Keine Daten verfügbar.",
    sortAscendingLabel: "Sortierung aufsteigend",
    sortDescendingLabel: "Sortierung absteigend",
  },
);

const emit = defineEmits<{ sortChange: [] }>();

type SortState = {
  columnKey: string | null;
  direction: SortDirection;
};

const sortState = ref<SortState>({
  columnKey: props.initialSort?.columnKey ?? null,
  direction: props.initialSort?.direction ?? "asc",
});

const sortDirectionLabel = (direction: SortDirection) =>
  direction === "asc" ? props.sortAscendingLabel : props.sortDescendingLabel;

const toSortable = (value: unknown): TableCellValue | null | undefined => {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string" || typeof value === "number") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.join(", ");
  }

  return String(value);
};

const sortValueFor = (row: DataRow, columnKey: string) => {
  const custom = props.sortValueFor?.(row, columnKey);
  return custom === undefined ? toSortable(row[columnKey]) : custom;
};

const sortedRows = computed(() => {
  const hasPinned = Boolean(props.rowSortsLast || props.rowSortsFirst);
  if (!sortState.value.columnKey && !hasPinned) {
    return props.rows;
  }

  const rowsWithIndex = props.rows.map((row, index) => ({ row, index }));

  rowsWithIndex.sort((left, right) => {
    // Pinned-first rows are a reference point, not a competitor for a place.
    // Ordering them here rather than with CSS keeps DOM order equal to visual
    // order, so keyboard and screen-reader traversal match what is on screen.
    const leftFirst = props.rowSortsFirst?.(left.row) ?? false;
    const rightFirst = props.rowSortsFirst?.(right.row) ?? false;
    if (leftFirst !== rightFirst) return leftFirst ? -1 : 1;

    // Pinned rows leave the ranking entirely: "not measured yet" is a missing
    // result, not a bad one, so it stays last in both directions.
    const leftLast = props.rowSortsLast?.(left.row) ?? false;
    const rightLast = props.rowSortsLast?.(right.row) ?? false;
    if (leftLast !== rightLast) return leftLast ? 1 : -1;

    const columnKey = sortState.value.columnKey;
    if (columnKey && props.nullsLast) {
      const leftMissing = sortValueFor(left.row, columnKey) == null;
      const rightMissing = sortValueFor(right.row, columnKey) == null;
      if (leftMissing !== rightMissing) return leftMissing ? 1 : -1;
    }
    if (columnKey) {
      const baseOrder = compareTableCellValues(
        sortValueFor(left.row, columnKey),
        sortValueFor(right.row, columnKey),
      );

      if (baseOrder !== 0) {
        return sortState.value.direction === "asc" ? baseOrder : -baseOrder;
      }
    }

    // Stable fallback: the caller's incoming order survives as the tiebreak,
    // which is how the page gets its volume-descending secondary sort.
    return left.index - right.index;
  });

  return rowsWithIndex.map((entry) => entry.row);
});

/* For an export: every row in the order on screen, not only the drawn page. */
defineExpose({ sortedRows });

const visibleRows = computed(() => {
  if (!props.pageSize) return sortedRows.value;
  const start = (Math.max(props.page ?? 1, 1) - 1) * props.pageSize;
  return sortedRows.value.slice(start, start + props.pageSize);
});

const isRh = computed(() => props.appearance === "rh");

type HeaderCell =
  | {
      kind: "group";
      key: string;
      heading: string;
      span: number;
      firstKey: string;
    }
  | {
      kind: "column";
      key: string;
      column: Column;
      rowspan: number;
    };

/* One header row, or two when columns carry a group: the group headings on
   top, a column without a group spanning both. */
const headerRows = computed<HeaderCell[][]>(() => {
  const plain = (column: Column, rowspan = 1): HeaderCell => ({
    kind: "column",
    key: column.key,
    column,
    rowspan,
  });
  if (!isRh.value || !props.columns.some((column) => column.group)) {
    return [props.columns.map((column) => plain(column))];
  }
  const top: HeaderCell[] = [];
  const bottom: HeaderCell[] = [];
  for (const column of props.columns) {
    const last = top.at(-1);
    if (!column.group) {
      top.push(plain(column, 2));
    } else if (last?.kind === "group" && last.heading === column.group) {
      last.span += 1;
      bottom.push(plain(column));
    } else {
      top.push({
        kind: "group",
        key: `group:${column.key}`,
        heading: column.group,
        span: 1,
        firstKey: column.key,
      });
      bottom.push(plain(column));
    }
  }
  return [top, bottom];
});

/* The first column of every group after the first has a divider on its left. */
const groupStarts = computed(() => {
  const starts = new Set<string>();
  let previous: string | undefined;
  props.columns.forEach((column, index) => {
    if (column.group && column.group !== previous && index > 0) {
      starts.add(column.key);
    }
    previous = column.group;
  });
  return starts;
});

/* Defined only for a cut-off cell. In anchor mode the link covers its cell, so
   it needs the title as well. */
const clipTitle = (row: DataRow, column: Column) =>
  isRh.value && column.clip ? String(row[column.key] ?? "") : undefined;

const handleSort = (columnKey: string) => {
  emit("sortChange");
  if (sortState.value.columnKey === columnKey) {
    sortState.value = {
      ...sortState.value,
      direction: sortState.value.direction === "asc" ? "desc" : "asc",
    };
    return;
  }

  sortState.value = {
    columnKey,
    direction: "asc",
  };
};

const alignmentClass = (align: Column["align"] = "left") => {
  const classes = {
    left: "text-left",
    right: "text-right",
    center: "text-center",
  };

  return classes[align];
};

const headerControlAlignmentClass = (align: Column["align"] = "left") => {
  const classes = {
    left: "justify-start text-left",
    right: "justify-end text-right whitespace-nowrap",
    center: "justify-center text-center whitespace-nowrap",
  };

  return classes[align];
};

const valueColumnClass = (align: Column["align"] = "left") => {
  const classes = {
    left: "",
    right: "whitespace-nowrap",
    center: "whitespace-nowrap",
  };

  return classes[align];
};

const isUrlLike = (value: TableCellValue | undefined) =>
  typeof value === "string" &&
  /^(https?:\/\/|www\.|[\w.-]+\.[a-z]{2,})(\/|$)/i.test(value);

const destinationForRow = (row: DataRow) => props.rowTo?.(row);

const anchorMode = computed(() => Boolean(props.rowHref));

const hrefForRow = (row: DataRow) => props.rowHref?.(row);

const anchorColumnKey = computed(
  () =>
    props.linkColumnKey ?? props.columns.find((column) => column.label)?.key,
);

const navigateToRow = async (row: DataRow) => {
  const destination = destinationForRow(row);

  if (destination) {
    await navigateTo(destination);
  }
};

const handleRowKeydown = async (event: KeyboardEvent, row: DataRow) => {
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  if (!destinationForRow(row)) {
    return;
  }

  event.preventDefault();
  await navigateToRow(row);
};
</script>

<template>
  <table class="w-full text-sm">
    <thead>
      <tr
        v-for="(headerRow, rowNumber) in headerRows"
        :key="rowNumber"
        :class="[
          isRh
            ? 'border-b border-line text-[13px] text-fg-2'
            : 'border-b border-border bg-secondary/30 text-[11px] text-muted-foreground',
          rowNumber < headerRows.length - 1 ? 'border-b-0' : '',
        ]"
      >
        <template v-for="cell in headerRow" :key="cell.key">
          <th
            v-if="cell.kind === 'group'"
            :colspan="cell.span"
            class="px-3.5 pt-2.5 pb-1 text-center font-medium whitespace-nowrap"
            :class="
              groupStarts.has(cell.firstKey) ? 'border-l border-line' : ''
            "
          >
            {{ cell.heading }}
          </th>
          <th
            v-else
            :rowspan="cell.rowspan"
            :class="[
              isRh
                ? 'px-3.5 py-2.5 font-medium whitespace-nowrap'
                : 'px-4 py-2 font-medium',
              alignmentClass(cell.column.align),
              groupStarts.has(cell.column.key) ? 'border-l border-line' : '',
            ]"
            :aria-sort="
              cell.column.sortable === false
                ? undefined
                : sortState.columnKey === cell.column.key
                  ? sortState.direction === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none'
            "
          >
            <span v-if="cell.column.sortable === false">
              <span :class="cell.column.label ? undefined : 'sr-only'">
                {{ cell.column.label || cell.column.ariaLabel }}
              </span>
            </span>
            <button
              v-else
              type="button"
              class="inline-flex w-full items-center gap-1 transition-colors hover:text-foreground/90"
              :class="[
                headerControlAlignmentClass(cell.column.align),
                sortState.columnKey === cell.column.key
                  ? 'text-foreground'
                  : 'text-muted-foreground',
              ]"
              :aria-label="cell.column.ariaLabel"
              @click="handleSort(cell.column.key)"
            >
              <span>{{ cell.column.label }}</span>
              <span
                v-if="sortState.columnKey === cell.column.key"
                class="text-[10px] text-muted-foreground"
                aria-live="polite"
              >
                {{ sortState.direction === "asc" ? "↑" : "↓" }}
              </span>
              <span
                v-else
                class="text-[10px] text-muted-foreground/50"
                aria-hidden="true"
              >
                ↕
              </span>
              <span
                v-if="sortState.columnKey === cell.column.key"
                class="sr-only"
              >
                {{ sortDirectionLabel(sortState.direction) }}
              </span>
            </button>
          </th>
        </template>
      </tr>
    </thead>
    <tbody>
      <template v-for="(row, rowIndex) in visibleRows" :key="rowIndex">
        <tr
          :class="[
            'border-b border-border last:border-0 hover:bg-secondary/40',
            hasRowDetail?.(row) ? 'border-b-0' : '',
            destinationForRow(row) ? 'cursor-pointer' : '',
          ]"
          :role="
            anchorMode ? undefined : destinationForRow(row) ? 'link' : undefined
          "
          :tabindex="
            anchorMode ? undefined : destinationForRow(row) ? 0 : undefined
          "
          @click="anchorMode ? undefined : navigateToRow(row)"
          @keydown="anchorMode ? undefined : handleRowKeydown($event, row)"
        >
          <td
            v-for="column in columns"
            :key="column.key"
            :class="[
              isRh
                ? 'px-3.5 py-2.5 text-sm whitespace-nowrap'
                : 'px-4 py-2 text-[13px]',
              alignmentClass(column.align),
              valueColumnClass(column.align),
              typeof row[column.key] === 'number' ? 'tabular-nums' : '',
              isUrlLike(row[column.key])
                ? 'text-primary/90'
                : 'text-foreground',
              anchorMode && column.key === anchorColumnKey ? 'relative' : '',
              groupStarts.has(column.key) ? 'border-l border-line' : '',
            ]"
          >
            <NuxtLink
              v-if="
                anchorMode && column.key === anchorColumnKey && hrefForRow(row)
              "
              :to="hrefForRow(row)"
              class="absolute inset-0"
              :aria-label="String(row[column.key] ?? '')"
              :title="clipTitle(row, column)"
            />
            <slot :name="`cell-${column.key}`" :row="row" :column="column">
              <span
                v-if="clipTitle(row, column) !== undefined"
                class="rh-clip rh-clip-min"
                :title="clipTitle(row, column)"
              >
                {{ row[column.key] }}
              </span>
              <template v-else>
                <span :class="props.cellContentClass?.(row, column)">
                  {{ row[column.key] }}
                </span>
              </template>
            </slot>
          </td>
        </tr>
        <tr v-if="hasRowDetail?.(row)" class="border-b border-border">
          <td :colspan="columns.length" class="px-3.5 pt-0 pb-2.5">
            <slot name="row-detail" :row="row" />
          </td>
        </tr>
      </template>
      <tr v-if="rows.length === 0" class="border-b border-border last:border-0">
        <td
          :colspan="columns.length || 1"
          class="px-4 py-4 text-center text-[13px] text-muted-foreground"
        >
          <span v-if="emptyRole" :role="emptyRole">{{ emptyText }}</span>
          <template v-else>{{ emptyText }}</template>
        </td>
      </tr>
    </tbody>
  </table>
</template>
