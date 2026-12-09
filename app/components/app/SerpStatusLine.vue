<script setup lang="ts">
/* One plain line of fact above the SERP list, with an optional action. */
withDefaults(defineProps<{ tone?: "warn" | "ok" | "info" }>(), {
  tone: "info",
});

const TONE_CLASS = {
  warn: "bg-amber-bg text-amber",
  ok: "bg-green-bg text-green",
  info: "bg-blue/10 text-blue-ink",
} as const;
</script>

<template>
  <div
    class="mb-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md px-3 py-2 text-[13.5px]"
    :class="TONE_CLASS[tone]"
    :data-tone="tone"
  >
    <span class="min-w-0 flex-1"><slot /></span>
    <slot name="action" />
  </div>
</template>
