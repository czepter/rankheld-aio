<script setup lang="ts">
/* A column head that sorts by its column; the arrow says which way. */
import { computed } from "vue";

import type { BacklinkSort } from "~/utils/backlinks-view";

const props = defineProps<{
  column: string;
  sort: BacklinkSort;
  right?: boolean;
}>();

const emit = defineEmits<{ sort: [sort: BacklinkSort] }>();

const active = computed(() => props.sort.key === props.column);
const pick = () =>
  emit("sort", {
    key: props.column,
    dir: active.value && props.sort.dir === "desc" ? "asc" : "desc",
  });
</script>

<template>
  <th
    :class="right ? 'text-right' : ''"
    :aria-sort="
      active ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined
    "
  >
    <button
      type="button"
      class="cursor-pointer font-medium"
      :class="[active ? 'text-fg' : '', right ? 'text-right' : 'text-left']"
      @click="pick"
    >
      <slot />{{ active ? (sort.dir === "desc" ? " ↓" : " ↑") : "" }}
    </button>
  </th>
</template>
