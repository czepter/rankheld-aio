<script setup lang="ts">
type Movement = {
  cuid: string;
  keyword: string;
  direction: "gained" | "lost";
  ownFrom: number | null;
  ownTo: number | null;
  rivalFrom: number | null;
  rivalTo: number | null;
};

const props = defineProps<{ movements: Movement[]; projectId: string }>();

const { t } = useI18n();
const localePath = useLocalePath();

function keywordHref(cuid: string) {
  return localePath(
    `/project/${props.projectId}/serp-tracking/rankings/${cuid}`,
  );
}

function summaryFor(movement: Movement) {
  return t("detail.competitor.movement", {
    ownFrom: movement.ownFrom ?? "—",
    ownTo: movement.ownTo ?? "—",
    rivalFrom: movement.rivalFrom ?? "—",
    rivalTo: movement.rivalTo ?? "—",
  });
}
</script>

<template>
  <RhRowList :title="$t('serp.competitors.detail.movementsTitle')">
    <p v-if="movements.length === 0" class="py-3.5 text-sm text-fg-2">
      {{ $t("serp.competitors.detail.movements.empty") }}
    </p>
    <RhRow
      v-for="movement in movements"
      :key="movement.cuid"
      :to="keywordHref(movement.cuid)"
      :primary="movement.keyword"
      :secondary="summaryFor(movement)"
    >
      <template #chip>
        <RhChip :tone="movement.direction === 'gained' ? 'ok' : 'bad'">
          {{
            movement.direction === "gained"
              ? $t("detail.competitor.caughtUp")
              : $t("detail.competitor.overtaken")
          }}
        </RhChip>
      </template>
    </RhRow>
  </RhRowList>
</template>
