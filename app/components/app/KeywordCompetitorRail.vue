<script setup lang="ts">
import type { KeywordCompetitor } from "~~/shared/types/serp-rankings";
import type { RhFact } from "~/utils/rh-types";
import { formatDecimal } from "~~/shared/utils/detail-format";
import { unknownRankHint, unknownRankLabel } from "~/utils/unknown-rank";

const props = defineProps<{
  competitors: KeywordCompetitor[];
  ownRank: number | null;
  /** Competitor id by domain, for the link to its page. */
  links: Record<string, string>;
  listPath: string;
}>();

const { t, locale } = useI18n();

// Competitors ranking on this SERP sort by their position; ones absent from
// it (rank === null) render last and muted rather than being dropped — a
// tracked competitor NOT showing up here is itself the comparison this rail
// exists to give. On a list that ended early its position is unknown instead.
const sortedCompetitors = computed<KeywordCompetitor[]>(() => {
  const ranked = props.competitors
    .filter((c): c is KeywordCompetitor & { rank: number } => c.rank !== null)
    .sort((a, b) => a.rank - b.rank);
  const absent = props.competitors.filter((c) => c.rank === null);
  return [...ranked, ...absent];
});

/* Without an own result, whoever is listed stands ahead. */
const isAhead = (competitor: KeywordCompetitor) =>
  props.ownRank === null || competitor.rank! < props.ownRank;

// placesAhead is already resolved server-side as null whenever either side
// is unranked (see KeywordCompetitor's doc comment) — the ownRank guard here
// just mirrors that contract defensively across the prop boundary rather
// than trusting it silently.
function gapFor(competitor: KeywordCompetitor): string | null {
  if (competitor.placesAhead === null || props.ownRank === null) return null;
  if (competitor.placesAhead > 0) {
    return t("serp.detail.rail.placesAhead", { count: competitor.placesAhead });
  }
  if (competitor.placesAhead < 0) {
    return t("serp.detail.rail.placesBehind", {
      count: Math.abs(competitor.placesAhead),
    });
  }
  return null;
}

const facts = computed<RhFact[]>(() =>
  sortedCompetitors.value.map((competitor) => {
    const average =
      competitor.avgPosition === null
        ? null
        : t("serp.detail.rail.projectAvg", {
            value: formatDecimal(competitor.avgPosition, locale.value),
          });
    const unknownHint = competitor.positionUnknown
      ? unknownRankHint(t, competitor.checkedDepth ?? null)
      : null;
    return {
      key: competitor.domain,
      label: competitor.label ?? competitor.domain,
      labelTo: props.links[competitor.domain],
      value:
        competitor.rank === null
          ? competitor.positionUnknown
            ? unknownRankLabel(t)
            : t("serp.detail.rail.notHere")
          : t(
              isAhead(competitor)
                ? "detail.keyword.rail.placeAhead"
                : "detail.keyword.rail.placeBehind",
              { rank: competitor.rank },
            ),
      muted: competitor.rank === null,
      /* Visible, not only on hover: a phone has no hover. */
      ...(unknownHint ? { note: unknownHint } : {}),
      title:
        [gapFor(competitor), average].filter(Boolean).join(" · ") || undefined,
    };
  }),
);
</script>

<template>
  <div v-if="competitors.length > 0">
    <RhRowList
      :title="t('detail.keyword.rail.competitorsHere')"
      :link-to="listPath"
      :link-label="t('detail.keyword.rail.all')"
    >
      <RhFacts :items="facts" />
    </RhRowList>
  </div>
</template>
