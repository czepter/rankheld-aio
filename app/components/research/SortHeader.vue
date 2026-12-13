<script setup lang="ts">
/* A column head that sorts; the arrow marks the active column. */
defineProps<{
  label: string;
  column: string;
  sort: { key: string; dir: "asc" | "desc" };
  right?: boolean;
}>();
const emit = defineEmits<{ sort: [column: string] }>();
</script>

<template>
  <th
    scope="col"
    class="px-3.5 py-3 font-normal whitespace-nowrap"
    :class="right ? 'text-right' : 'text-left'"
    :aria-sort="
      sort.key === column
        ? sort.dir === 'asc'
          ? 'ascending'
          : 'descending'
        : undefined
    "
  >
    <button
      type="button"
      class="cursor-pointer hover:text-fg"
      :class="sort.key === column ? 'font-medium text-fg' : ''"
      :data-sort="column"
      @click="emit('sort', column)"
    >
      {{ label
      }}<span v-if="sort.key === column" aria-hidden="true">
        {{ sort.dir === "asc" ? "↑" : "↓" }}</span
      >
    </button>
  </th>
</template>
