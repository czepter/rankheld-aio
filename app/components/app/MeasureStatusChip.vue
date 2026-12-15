<script setup lang="ts">
import type { MeasureStatus } from "~~/shared/types/measures";
import type { RhChipTone } from "~/utils/rh-types";

/* The same word and colour for a measure's status on the list, the detail, the
   keyword page and the page comparison. */
defineProps<{ status: MeasureStatus }>();

const TONE: Record<MeasureStatus, RhChipTone> = {
  done: "ok",
  in_progress: "blue",
  suggested: "warn",
  planned: "neutral",
  dismissed: "neutral",
};
</script>

<template>
  <RhChip
    :tone="TONE[status]"
    :class="status === 'dismissed' ? 'opacity-70' : ''"
  >
    {{ $t(`measures.status.${status}`) }}
  </RhChip>
</template>
