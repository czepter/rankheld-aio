<script setup lang="ts">
import {
  DELTA_TONE_CLASS,
  deltaTone,
  formatPointNumber,
} from "~~/shared/utils/rh-delta";

/* Places gained (positive) or lost. The sign says it, the colour repeats it. */
defineProps<{ change: number | null }>();

const { locale } = useI18n();
</script>

<template>
  <span :class="DELTA_TONE_CLASS[deltaTone(change)]">{{
    formatPointNumber(change, locale)
  }}</span>
</template>
