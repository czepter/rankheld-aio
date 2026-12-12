<script setup lang="ts">
import type { SerpBlockState } from "~~/shared/utils/serp-blocks";

/* The four states, as in the block presence row of the keyword detail: filled
   means in, outline without us, dot no block, dashed not recorded. */
defineProps<{ state: SerpBlockState }>();

const SHAPE: Record<SerpBlockState, string> = {
  in: "size-3.5 rounded-[4px] bg-fg",
  out: "size-3.5 rounded-[4px] border-[1.6px] border-fg-2",
  none: "size-[5px] rounded-full bg-fg-3",
  unknown: "size-3.5 rounded-[4px] border-[1.6px] border-dashed border-fg-3",
};
</script>

<template>
  <span
    class="inline-block shrink-0 align-middle"
    :class="SHAPE[state]"
    role="img"
    :aria-label="$t(`serpBlocks.state.${state}`)"
    :title="$t(`serpBlocks.state.${state}`)"
  />
</template>
