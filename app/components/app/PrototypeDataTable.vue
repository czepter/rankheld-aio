<script setup lang="ts">
type Column = {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
};

type CellValue = string | number;

defineProps<{
  columns: Column[];
  rows: Array<Record<string, CellValue>>;
}>();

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
        class="border-b border-border last:border-0 hover:bg-secondary/40"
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
    </tbody>
  </table>
</template>
