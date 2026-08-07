<script setup lang="ts">
import type { KeywordCompetitor } from "~~/shared/types/serp-rankings";

const props = defineProps<{
  competitors: KeywordCompetitor[];
  ownRank: number | null;
}>();

const { t } = useI18n();

// Competitors ranking on this SERP sort by their position; ones absent from
// it (rank === null) render last and dimmed rather than being dropped — a
// tracked competitor NOT showing up here is itself the comparison this rail
// exists to give.
const sortedCompetitors = computed<KeywordCompetitor[]>(() => {
  const ranked = props.competitors
    .filter((c): c is KeywordCompetitor & { rank: number } => c.rank !== null)
    .sort((a, b) => a.rank - b.rank);
  const absent = props.competitors.filter((c) => c.rank === null);
  return [...ranked, ...absent];
});

type Gap = { label: string; behind: boolean };

// placesAhead is already resolved server-side as null whenever either side
// is unranked (see KeywordCompetitor's doc comment) — the ownRank guard here
// just mirrors that contract defensively across the prop boundary rather
// than trusting it silently.
function gapFor(competitor: KeywordCompetitor): Gap | null {
  if (competitor.placesAhead === null || props.ownRank === null) return null;
  if (competitor.placesAhead > 0) {
    return {
      label: t("serp.detail.rail.placesAhead", {
        count: competitor.placesAhead,
      }),
      behind: false,
    };
  }
  if (competitor.placesAhead < 0) {
    return {
      label: t("serp.detail.rail.placesBehind", {
        count: Math.abs(competitor.placesAhead),
      }),
      behind: true,
    };
  }
  return null;
}
</script>

<template>
  <div v-if="competitors.length > 0">
    <h2 class="text-sm font-semibold">
      {{ t("serp.detail.rail.competitorsTitle") }}
    </h2>
    <ul class="mt-2 space-y-2">
      <li
        v-for="competitor in sortedCompetitors"
        :key="competitor.domain"
        class="flex items-center justify-between gap-2 text-xs"
        :class="competitor.rank === null ? 'opacity-50' : ''"
      >
        <div class="min-w-0">
          <p class="truncate font-medium text-foreground">
            {{ competitor.label ?? competitor.domain }}
          </p>
          <p class="text-[11px] text-muted-foreground">
            {{
              t("serp.detail.rail.projectAvg", {
                value: competitor.avgPosition ?? "—",
              })
            }}
          </p>
        </div>
        <div class="shrink-0 text-right">
          <p class="font-mono tabular-nums">
            {{
              competitor.rank !== null
                ? competitor.rank
                : t("serp.detail.rail.notHere")
            }}
          </p>
          <p
            v-if="gapFor(competitor)"
            class="text-[11px]"
            :class="
              gapFor(competitor)?.behind ? 'text-destructive' : 'text-success'
            "
          >
            {{ gapFor(competitor)?.label }}
          </p>
        </div>
      </li>
    </ul>
  </div>
</template>
