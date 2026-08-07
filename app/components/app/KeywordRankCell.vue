<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  position: number | null;
  pending: boolean;
}>();

const { t } = useI18n();

// Three states, not two: `pending` means no run has happened yet, while a
// null position on a measured keyword means the SERP was captured and the
// own domain was not in it. Rendering both as a dash loses that.
const state = computed<"ranked" | "notListed" | "notMeasured">(() => {
  if (props.pending) return "notMeasured";
  return props.position !== null ? "ranked" : "notListed";
});

const label = computed(() => {
  if (state.value === "ranked") return String(props.position);
  return state.value === "notMeasured"
    ? t("serp.keywordsPage.rank.notMeasured")
    : t("serp.keywordsPage.rank.notListed");
});

const hint = computed(() => {
  if (state.value === "ranked") return undefined;
  return state.value === "notMeasured"
    ? t("serp.keywordsPage.rank.notMeasuredHint")
    : t("serp.keywordsPage.rank.notListedHint");
});
</script>

<template>
  <span
    v-if="state === 'ranked'"
    class="font-mono tabular-nums text-sm font-semibold text-foreground"
    >{{ label }}</span
  >
  <span
    v-else
    class="text-[11px]"
    :class="
      state === 'notMeasured'
        ? 'text-muted-foreground/70'
        : 'text-muted-foreground'
    "
    :title="hint"
    >{{ label }}</span
  >
</template>
