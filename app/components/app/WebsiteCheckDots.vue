<script setup lang="ts">
import type { CheckState } from "~~/shared/types/check-state";

/* The same check or page over the last runs, oldest first. */
const props = defineProps<{ states: CheckState[]; shaped?: boolean }>();

const { t } = useI18n();
const label = computed(() =>
  props.states.map((state) => t(`websiteCheck.light.${state}`)).join(", "),
);
</script>

<template>
  <span
    class="inline-flex items-center gap-1"
    role="img"
    :aria-label="label"
    :title="label"
  >
    <AppWebsiteCheckLight
      v-for="(state, index) in states"
      :key="index"
      :state="state"
      :shaped="shaped"
      decorative
    />
  </span>
</template>
