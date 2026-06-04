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
        >
          {{ column.label }}
        </th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="(row, rowIndex) in rows"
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
