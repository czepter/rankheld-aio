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
  return t(`serp.competitors.detail.movements.${movement.direction}`, {
    ownFrom: movement.ownFrom ?? "—",
    ownTo: movement.ownTo ?? "—",
    rivalFrom: movement.rivalFrom ?? "—",
    rivalTo: movement.rivalTo ?? "—",
  });
}
</script>

<template>
  <div class="prototype-card overflow-hidden">
    <p
      v-if="movements.length === 0"
      class="p-4 text-center text-xs text-muted-foreground"
    >
      {{ $t("serp.competitors.detail.movements.empty") }}
    </p>
    <ul v-else class="divide-y divide-border">
      <li
        v-for="movement in movements"
        :key="movement.cuid"
        class="flex items-start gap-2 px-3 py-2.5 text-sm"
      >
        <span
          :class="
            movement.direction === 'gained'
              ? 'text-emerald-400'
              : 'text-destructive'
          "
        >
          {{ movement.direction === "gained" ? "▲" : "▼" }}
        </span>
        <div class="min-w-0">
          <NuxtLink
            :to="keywordHref(movement.cuid)"
            class="font-medium hover:text-primary"
            >{{ movement.keyword }}</NuxtLink
          >
          <p class="text-[11px] text-muted-foreground">
            {{ summaryFor(movement) }}
          </p>
        </div>
      </li>
    </ul>
  </div>
</template>
