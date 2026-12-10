<script setup lang="ts">
/* The label of a KPI tile that selects a chart metric. The button covers the
   whole tile through its pseudo-element, so it sits inside the `dt` (a button
   cannot wrap the term and its numbers in a `dl`). */
defineProps<{
  label: string;
  pressed: boolean;
  /** Accessible name, e.g. "Impressionen im Diagramm zeigen". */
  name: string;
}>();

defineEmits<{ select: [] }>();
</script>

<template>
  <button
    type="button"
    class="min-w-0 cursor-pointer text-left after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
    :class="
      pressed
        ? 'text-fg underline decoration-blue decoration-2 underline-offset-[5px]'
        : 'group-hover:text-fg'
    "
    :aria-pressed="pressed"
    :aria-label="name"
    @click="$emit('select')"
  >
    {{ label }}
  </button>
</template>
