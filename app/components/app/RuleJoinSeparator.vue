<script setup lang="ts">
/* The word between two conditions, on a hairline. */
defineProps<{ operator: "and" | "or" }>();
</script>

<template>
  <p
    class="flex items-center gap-2.5 text-[12.5px] text-fg-3 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line"
  >
    {{ $t(`detail.rules.joiner.${operator}`) }}
  </p>
</template>
