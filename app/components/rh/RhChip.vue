<script setup lang="ts">
const props = withDefaults(
  defineProps<{ tone?: "neutral" | "ok" | "warn" | "bad" }>(),
  { tone: "neutral" },
);

const TONES = {
  neutral: "bg-raised text-fg-2",
  ok: "bg-green-bg text-green",
  warn: "bg-amber-bg text-amber",
  bad: "bg-red-bg text-red",
} as const;

const toneClass = computed(() => TONES[props.tone]);
</script>

<template>
  <span
    class="inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] whitespace-nowrap"
    :class="toneClass"
  >
    <slot />
  </span>
</template>
