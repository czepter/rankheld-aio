<script setup lang="ts">
defineProps<{
  tracked?: boolean;
  saved?: boolean;
  /** Keyword gap: the list behind this row is not complete. */
  uncertain?: boolean;
}>();
const { t } = useI18n();
const TAG =
  "ml-2 inline-flex rounded border border-line px-1.5 py-px align-middle text-[11.5px] whitespace-nowrap text-fg-3";
</script>

<template>
  <span v-if="tracked" :class="TAG">{{ t("research.shared.tracked") }}</span>
  <span v-if="saved" :class="TAG">{{ t("research.shared.saved") }}</span>
  <span v-if="uncertain" :class="TAG" data-uncertain>{{
    t("research.gap.uncertain")
  }}</span>
</template>
