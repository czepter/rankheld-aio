<script setup lang="ts">
export type RhChipTone = "neutral" | "ok" | "warn" | "bad" | "blue";

withDefaults(defineProps<{ tone?: RhChipTone }>(), { tone: "neutral" });

/* The text always says what the tone says; colour is never the only signal. */
const TONE_CLASS: Record<RhChipTone, string> = {
  neutral: "bg-raised text-fg-2",
  ok: "bg-green-bg text-green",
  warn: "bg-amber-bg text-amber",
  bad: "bg-red-bg text-red",
  blue: "bg-blue/15 text-blue-ink",
};
</script>

<template>
  <span
    class="inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] whitespace-nowrap"
    :class="TONE_CLASS[tone]"
  >
    <slot />
  </span>
</template>
