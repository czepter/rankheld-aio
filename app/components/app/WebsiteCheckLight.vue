<script setup lang="ts">
import type { CheckState } from "~~/shared/types/check-state";

/* One traffic light dot. The colour is named for readers who cannot see it. */
defineProps<{ state: CheckState; decorative?: boolean }>();

const CLASS: Record<CheckState, string> = {
  red: "bg-red",
  yellow: "bg-amber",
  green: "bg-green",
  unchecked: "bg-track",
};
</script>

<template>
  <span
    class="inline-block size-2.5 shrink-0 rounded-full"
    :class="CLASS[state]"
    :data-light="state"
    :role="decorative ? undefined : 'img'"
    :aria-hidden="decorative ? 'true' : undefined"
    :aria-label="decorative ? undefined : $t(`websiteCheck.light.${state}`)"
    :title="decorative ? undefined : $t(`websiteCheck.light.${state}`)"
  />
</template>
