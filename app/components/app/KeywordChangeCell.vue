<script setup lang="ts">
import { computed } from "vue";
import { movementEnds, type RankMovement } from "~~/shared/utils/rank-movement";

/*
 * The Δ cell of the keyword list. A keyword that left or entered a complete
 * list has no difference to show, so it names both places, "4 → 30+" or
 * "30+ → 4", with the depth of the measurement (RANKH-137). Every other one
 * shows the plain difference, and "—" without one: a first measurement or an
 * unknown place.
 */
const props = defineProps<{
  change: number | null;
  movement: RankMovement | null;
}>();

const { t } = useI18n();

const crossing = computed(() =>
  props.movement && props.movement.kind !== "moved" ? props.movement : null,
);
const ends = computed(() =>
  crossing.value ? movementEnds(crossing.value) : null,
);
/* The arrow is read out as words: where the keyword was and where it is. */
const spoken = computed(() => {
  const movement = crossing.value;
  if (!movement) return "";
  return movement.kind === "left"
    ? t("serp.keywordsPage.deltaColumn.left", {
        from: movement.from,
        depth: movement.depth,
      })
    : t("serp.keywordsPage.deltaColumn.entered", {
        to: movement.to,
        depth: movement.depth,
      });
});
</script>

<template>
  <span
    v-if="crossing && ends"
    class="whitespace-nowrap text-xs font-medium tabular-nums"
    :class="crossing.kind === 'entered' ? 'text-success' : 'text-destructive'"
  >
    <span aria-hidden="true">{{ ends.from }} → {{ ends.to }}</span>
    <span class="sr-only">{{ spoken }}</span>
  </span>
  <AppRankDeltaCell v-else :change="change" />
</template>
