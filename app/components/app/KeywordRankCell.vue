<script setup lang="ts">
import { computed } from "vue";
import { unknownRankHint, unknownRankLabel } from "~/utils/unknown-rank";

const props = defineProps<{
  position: number | null;
  pending: boolean;
  positionUnknown: boolean;
  checkedDepth: number | null;
}>();

const { t } = useI18n();

// Four states, not two: `pending` means no run has happened yet, `unknown`
// that the captured list ended too early to say, and a null position on a
// complete measurement that the own domain was not in it. Rendering them all as
// a dash loses that.
const state = computed<"ranked" | "unknown" | "notListed" | "notMeasured">(
  () => {
    if (props.pending) return "notMeasured";
    if (props.position !== null) return "ranked";
    return props.positionUnknown ? "unknown" : "notListed";
  },
);

const label = computed(() => {
  if (state.value === "ranked") return String(props.position);
  if (state.value === "unknown") return unknownRankLabel(t);
  return state.value === "notMeasured"
    ? t("serp.keywordsPage.rank.notMeasured")
    : t("serp.keywordsPage.rank.notListed");
});

const hint = computed(() => {
  if (state.value === "ranked") return undefined;
  if (state.value === "unknown") return unknownRankHint(t, props.checkedDepth);
  return state.value === "notMeasured"
    ? t("serp.keywordsPage.rank.notMeasuredHint")
    : t("serp.keywordsPage.rank.notListedHint");
});
</script>

<template>
  <span
    v-if="state === 'ranked'"
    class="tabular-nums text-sm font-semibold text-foreground"
    >{{ label }}</span
  >
  <!-- One colour for every state without a number: the faded variant fell
       below 4.5:1. The label itself tells the states apart. -->
  <span v-else class="text-[11px] text-muted-foreground" :title="hint">{{
    label
  }}</span>
</template>
