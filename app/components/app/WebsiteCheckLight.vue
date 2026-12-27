<script setup lang="ts">
import type { CheckState } from "~~/shared/types/check-state";

/* One traffic light dot, or with `shaped` an icon of its own shape per state,
   so that the state does not rest on colour alone. Its name is read out for
   readers who cannot see it. */
defineProps<{ state: CheckState; decorative?: boolean; shaped?: boolean }>();

const SHAPE: Record<CheckState, { icon: string; color: string }> = {
  red: { icon: "lucide:octagon-x", color: "text-red" },
  yellow: { icon: "lucide:triangle-alert", color: "text-amber" },
  green: { icon: "lucide:circle-check", color: "text-green" },
  unchecked: { icon: "lucide:circle-dashed", color: "text-fg-2" },
};

const CLASS: Record<CheckState, string> = {
  red: "bg-red",
  yellow: "bg-amber",
  green: "bg-green",
  unchecked: "bg-track",
};
</script>

<template>
  <span
    v-if="shaped"
    class="inline-flex size-3.5 shrink-0"
    :class="SHAPE[state].color"
    :data-light="state"
    :role="decorative ? undefined : 'img'"
    :aria-hidden="decorative ? 'true' : undefined"
    :aria-label="decorative ? undefined : $t(`websiteCheck.light.${state}`)"
    :title="decorative ? undefined : $t(`websiteCheck.light.${state}`)"
  >
    <Icon :name="SHAPE[state].icon" class="size-3.5" aria-hidden="true" />
  </span>
  <span
    v-else
    class="inline-block size-2.5 shrink-0 rounded-full"
    :class="CLASS[state]"
    :data-light="state"
    :role="decorative ? undefined : 'img'"
    :aria-hidden="decorative ? 'true' : undefined"
    :aria-label="decorative ? undefined : $t(`websiteCheck.light.${state}`)"
    :title="decorative ? undefined : $t(`websiteCheck.light.${state}`)"
  />
</template>
