<script setup lang="ts">
import { GOOGLE_STATUS_TONE, googleStatus } from "~/utils/google-index";

/* The same word and colour for a verdict wherever it is shown. */
const props = defineProps<{ verdict: string | null }>();

const status = computed(() => googleStatus(props.verdict));
</script>

<template>
  <RhChip :tone="GOOGLE_STATUS_TONE[status]">
    {{ $t(`googleIndex.status.${status}`) }}
  </RhChip>
</template>
