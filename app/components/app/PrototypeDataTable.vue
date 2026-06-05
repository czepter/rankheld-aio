<script setup lang="ts">
type Column = {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
};

type CellValue = string | number;
type DataRow = Record<string, CellValue>;

const props = withDefaults(
  defineProps<{
    columns: Column[];
    rows: DataRow[];
    emptyText?: string;
    rowTo?: (row: DataRow) => string | undefined;
  }>(),
  {
    emptyText: "Keine Daten verfügbar.",
  },
);

type SortDirection = "asc" | "desc";

type ParsedSortValue =
  | {
      type: "number";
      value: number;
    }
  | {
      type: "string";
      value: string;
    };

type SortState = {
  columnKey: string | null;
  direction: SortDirection;
};

const sortState = ref<SortState>({
  columnKey: null,
  direction: "asc",
});

const sortDirectionLabel = (direction: SortDirection) =>
  direction === "asc" ? "aufsteigend" : "absteigend";

const parseSortValue = (value: CellValue | undefined): ParsedSortValue => {
  if (typeof value === "number") {
    return { type: "number", value };
  }

  if (value === undefined || value === null) {
    return { type: "string", value: "" };
  }

  const normalized = value
    .trim()
    .replace(/\s+/g, "")
    .replace(/%/g, "")
    .replace(/[↑↓↗↘]/g, "")
    .replace(/−/g, "-");

  if (normalized.includes(",")) {
    const germanNumber = normalized.replace(/\./g, "").replace(",", ".");
    const asNumber = Number(germanNumber);

    if (!Number.isNaN(asNumber)) {
      return { type: "number", value: asNumber };
    }
  } else {
    const germanNumber = normalized.replace(/\./g, "");
    const asNumber = Number(germanNumber);

    if (!Number.isNaN(asNumber)) {
      return { type: "number", value: asNumber };
    }
  }

  return { type: "string", value };
};

const compareValues = (left: CellValue | undefined, right: CellValue | undefined) => {
  if (left === right) {
    return 0;
  }

  if (left === undefined || left === null) {
    return -1;
  }

  if (right === undefined || right === null) {
    return 1;
  }

  const parsedLeft = parseSortValue(left);
  const parsedRight = parseSortValue(right);

  if (parsedLeft.type === "number" && parsedRight.type === "number") {
    return parsedLeft.value - parsedRight.value;
  }

  return String(parsedLeft.value).localeCompare(
    String(parsedRight.value),
    "de-DE",
    {
      numeric: true,
      sensitivity: "base",
    },
  );
};

const sortedRows = computed(() => {
  if (!sortState.value.columnKey) {
    return props.rows;
  }

  const rowsWithIndex = props.rows.map((row, index) => ({ row, index }));

  rowsWithIndex.sort((left, right) => {
    const leftValue = left.row[sortState.value.columnKey!];
    const rightValue = right.row[sortState.value.columnKey!];
    const baseOrder = compareValues(leftValue, rightValue);

    if (baseOrder !== 0) {
      return sortState.value.direction === "asc" ? baseOrder : -baseOrder;
    }

    return left.index - right.index;
  });

  return rowsWithIndex.map((entry) => entry.row);
});

const handleSort = (columnKey: string) => {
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

const isUrlLike = (value: CellValue | undefined) =>
  typeof value === "string" &&
  /^(https?:\/\/|www\.|[\w.-]+\.[a-z]{2,})(\/|$)/i.test(value);

const destinationForRow = (row: DataRow) => props.rowTo?.(row);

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
        class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
      >
        <th
          v-for="column in columns"
          :key="column.key"
          :class="['px-4 py-2 font-medium', alignmentClass(column.align)]"
          :aria-sort="
            sortState.columnKey === column.key
              ? sortState.direction === 'asc'
                ? 'ascending'
                : 'descending'
              : 'none'
          "
        >
          <button
            type="button"
            class="inline-flex w-full items-center gap-1 text-left transition-colors hover:text-foreground/90"
            :class="
              sortState.columnKey === column.key
                ? 'text-foreground'
                : 'text-muted-foreground'
            "
            @click="handleSort(column.key)"
          >
            <span>{{ column.label }}</span>
            <span
              v-if="sortState.columnKey === column.key"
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
            <span v-if="sortState.columnKey === column.key" class="sr-only">
              Sortierung
              {{ sortDirectionLabel(sortState.direction) }}
            </span>
          </button>
        </th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="(row, rowIndex) in sortedRows"
        :key="rowIndex"
        :class="[
          'border-b border-border last:border-0 hover:bg-secondary/40',
          destinationForRow(row) ? 'cursor-pointer' : '',
        ]"
        :role="destinationForRow(row) ? 'link' : undefined"
        :tabindex="destinationForRow(row) ? 0 : undefined"
        @click="navigateToRow(row)"
        @keydown="handleRowKeydown($event, row)"
      >
        <td
          v-for="column in columns"
          :key="column.key"
          :class="[
            'px-4 py-2 text-[13px]',
            alignmentClass(column.align),
            typeof row[column.key] === 'number' ? 'font-mono' : '',
            isUrlLike(row[column.key]) ? 'text-primary/90' : 'text-foreground',
          ]"
        >
          {{ row[column.key] }}
        </td>
      </tr>
      <tr v-if="rows.length === 0" class="border-b border-border last:border-0">
        <td
          :colspan="columns.length || 1"
          class="px-4 py-4 text-center text-[13px] text-muted-foreground"
        >
          {{ emptyText }}
        </td>
      </tr>
    </tbody>
  </table>
</template>
