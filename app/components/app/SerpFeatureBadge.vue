<script setup lang="ts">
import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";
import { serpFeatureLabel } from "~/utils/serp-feature-labels";

const props = withDefaults(
  defineProps<{
    feature: SerpFeatureFlag;
    present?: boolean;
    /** When set, overrides `present` styling with a 3-state ownership badge. */
    ownership?: "owned" | "present" | "absent";
  }>(),
  { present: true, ownership: undefined },
);

const { t } = useI18n();

const state = computed<"owned" | "present" | "absent">(() => {
  if (props.ownership) return props.ownership;
  return props.present ? "present" : "absent";
});

/* Absent AI overview and ads read as a statement ("no ads"), not struck out. */
const isStatement = computed(
  () =>
    state.value === "absent" &&
    (props.feature === "ai_overview" || props.feature === "paid"),
);
const label = computed(() =>
  isStatement.value
    ? t(`serp.detail.noFeature.${props.feature}`)
    : serpFeatureLabel(t, props.feature),
);
</script>

<template>
  <span
    class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
    :class="{
      'border-primary bg-primary text-primary-foreground': state === 'owned',
      'border-primary/30 bg-primary/10 text-primary': state === 'present',
      'border-border text-muted-foreground': state === 'absent',
      'line-through': state === 'absent' && !isStatement,
    }"
    ><Icon
      v-if="state === 'owned'"
      name="lucide:check"
      class="size-3"
      aria-hidden="true"
    />{{ label }}</span
  >
</template>
