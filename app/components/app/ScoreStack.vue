<script setup lang="ts">
/* A score as its parts, side by side in one track of 100 points. */
import { PART_CLASS, partTitle, type ScorePart } from "~/utils/search-chances";

defineProps<{ parts: ScorePart[] }>();
</script>

<template>
  <span
    class="flex h-2.5 overflow-hidden rounded-full bg-track"
    aria-hidden="true"
  >
    <span
      v-for="part in parts.filter((entry) => entry.points > 0)"
      :key="part.key"
      class="h-full border-r-2 border-card last:rounded-r-full"
      :class="PART_CLASS[part.key]"
      :style="{ width: `${Math.min(part.points, 100)}%` }"
      :title="partTitle(part)"
    />
  </span>
</template>
