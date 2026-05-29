<script setup lang="ts">
defineProps<{ status: "good" | "needs-improvement" | "poor" }>();

const config = {
  good: {
    label: "Good",
    classes:
      "text-success bg-[rgba(74,222,128,0.1)] border-[rgba(74,222,128,0.25)]",
  },
  "needs-improvement": {
    label: "Needs Improvement",
    classes:
      "text-warning bg-[rgba(251,191,36,0.1)] border-[rgba(251,191,36,0.25)]",
  },
  poor: {
    label: "Poor",
    classes:
      "text-destructive bg-[rgba(248,113,113,0.1)] border-[rgba(248,113,113,0.25)]",
  },
};
</script>

<template>
  <span
    :class="[
      'inline-flex items-center px-2 py-0.5 rounded-sm border text-xs font-medium',
      config[status].classes,
    ]"
  >
    {{ config[status].label }}
  </span>
</template>
