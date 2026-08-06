<script setup lang="ts">
type Duel = {
  visibility: {
    own: number;
    rival: number;
    ownDeltaVsComparison: number | null;
    rivalDeltaVsComparison: number | null;
  };
  avgPosition: { own: number | null; rival: number | null };
  coverage: { own: number; rival: number; rivalOnlyKeywordCount: number };
  headToHead: { ownWins: number; rivalWins: number; ties: number };
};

const props = defineProps<{
  duel: Duel;
  ownDomain: string;
  rivalDomain: string;
}>();

const { t } = useI18n();

/** Own share of the two-value bar; avoids a 0/0 flash before data loads. */
function ratioPercent(own: number, rival: number) {
  const total = own + rival;
  return total > 0 ? Math.round((own / total) * 100) : 50;
}

const tiles = computed(() => {
  const visGap =
    Math.round((props.duel.visibility.own - props.duel.visibility.rival) * 10) /
    10;
  const posGap =
    props.duel.avgPosition.own !== null && props.duel.avgPosition.rival !== null
      ? Math.round(
          (props.duel.avgPosition.rival - props.duel.avgPosition.own) * 10,
        ) / 10
      : null;

  return [
    {
      key: "visibility",
      label: t("serp.competitors.columns.visibility"),
      own: `${props.duel.visibility.own.toFixed(1)} %`,
      rival: `${props.duel.visibility.rival.toFixed(1)} %`,
      ratio: ratioPercent(
        props.duel.visibility.own,
        props.duel.visibility.rival,
      ),
      note:
        visGap >= 0
          ? t("serp.competitors.detail.duel.aheadNote", {
              points: Math.abs(visGap),
            })
          : t("serp.competitors.detail.duel.behindNote", {
              points: Math.abs(visGap),
            }),
    },
    {
      key: "avgPosition",
      label: t("serp.competitors.columns.avgPosition"),
      own: props.duel.avgPosition.own ?? "—",
      rival: props.duel.avgPosition.rival ?? "—",
      ratio:
        props.duel.avgPosition.own !== null &&
        props.duel.avgPosition.rival !== null
          ? ratioPercent(
              1 / props.duel.avgPosition.own,
              1 / props.duel.avgPosition.rival,
            )
          : 50,
      note:
        posGap === null
          ? ""
          : posGap >= 0
            ? t("serp.competitors.detail.duel.aheadPlaces", {
                count: Math.abs(posGap),
              })
            : t("serp.competitors.detail.duel.behindPlaces", {
                count: Math.abs(posGap),
              }),
    },
    {
      key: "coverage",
      label: t("serp.competitors.columns.coverage"),
      own: `${props.duel.coverage.own.toFixed(1)} %`,
      rival: `${props.duel.coverage.rival.toFixed(1)} %`,
      ratio: ratioPercent(props.duel.coverage.own, props.duel.coverage.rival),
      note: t("serp.competitors.detail.duel.rivalOnly", {
        count: props.duel.coverage.rivalOnlyKeywordCount,
      }),
    },
    {
      key: "headToHead",
      label: t("serp.competitors.detail.duel.headToHead"),
      own: String(props.duel.headToHead.ownWins),
      rival: String(props.duel.headToHead.rivalWins),
      ratio: ratioPercent(
        props.duel.headToHead.ownWins,
        props.duel.headToHead.rivalWins,
      ),
      note: t("serp.competitors.detail.duel.ties", {
        count: props.duel.headToHead.ties,
      }),
    },
  ];
});
</script>

<template>
  <div
    class="grid grid-cols-1 gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-4"
  >
    <div v-for="tile in tiles" :key="tile.key" class="bg-card p-4">
      <p
        class="mb-2.5 text-[11px] uppercase tracking-wide text-muted-foreground"
      >
        {{ tile.label }}
      </p>
      <div class="flex items-baseline justify-between font-mono tabular-nums">
        <span class="text-xl font-semibold text-[var(--primary)]">{{
          tile.own
        }}</span>
        <span class="text-[11px] text-muted-foreground">{{
          $t("serp.competitors.detail.duel.vs")
        }}</span>
        <span class="text-xl font-semibold text-muted-foreground">{{
          tile.rival
        }}</span>
      </div>
      <div class="mt-2.5 flex h-1 overflow-hidden rounded-full bg-white/5">
        <span
          class="bar-me bg-[var(--primary)]"
          :style="{ width: `${tile.ratio}%` }"
        />
        <span
          class="bar-them bg-[color:var(--muted-foreground)]"
          :style="{ width: `${100 - tile.ratio}%` }"
        />
      </div>
      <p v-if="tile.note" class="mt-2 text-[11px] text-muted-foreground">
        {{ tile.note }}
      </p>
    </div>
  </div>
</template>
