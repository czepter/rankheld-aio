<script setup lang="ts">
import { kpiPickClass } from "~/utils/kpi-select";
import {
  formatAveragePosition,
  formatDecimal,
} from "~~/shared/utils/detail-format";
import {
  DELTA_TONE_CLASS,
  deltaTone,
  type DeltaTone,
} from "~~/shared/utils/rh-delta";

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
  /** Keywords each side holds in the top 10. */
  topTen: { own: number; rival: number };
  ownName: string;
  rivalName: string;
}>();

const metric = defineModel<string | null>("metric", { required: true });

const { t } = useI18n();

/* The distance in words; `lead` is positive when the own side is ahead. */
function gap(lead: number | null, unit: "Note" | "Places") {
  if (lead === null) return { note: null, tone: "neutral" as DeltaTone };
  const value = Math.round(lead * 10) / 10;
  if (value === 0) {
    return {
      note: t("detail.competitor.level"),
      tone: "neutral" as DeltaTone,
    };
  }
  const ahead = value > 0;
  const key =
    unit === "Note"
      ? ahead
        ? "serp.competitors.detail.duel.aheadNote"
        : "serp.competitors.detail.duel.behindNote"
      : ahead
        ? "serp.competitors.detail.duel.aheadPlaces"
        : "serp.competitors.detail.duel.behindPlaces";
  const amount = formatDecimal(Math.abs(value));
  return {
    note: t(
      key,
      unit === "Note" ? { points: amount } : { count: amount },
      Math.abs(value),
    ),
    tone: deltaTone(value),
  };
}

type Cell = {
  key: string;
  /** The chart metric the tile selects; none leaves it static. */
  metric?: string;
  label: string;
  own: string;
  rival: string;
  versus: string;
  note: string | null;
  tone: DeltaTone;
};

const cells = computed<Cell[]>(() => {
  const { duel } = props;
  const { visibility, avgPosition } = duel;
  const percent = (value: number) => `${formatDecimal(value)} %`;
  return [
    {
      key: "visibility",
      metric: "visibility",
      label: t("serp.competitors.columns.visibility"),
      own: percent(duel.visibility.own),
      rival: percent(duel.visibility.rival),
      versus: t("detail.competitor.against"),
      ...gap(visibility.own - visibility.rival, "Note"),
    },
    {
      key: "avgPosition",
      metric: "avgPosition",
      label: t("detail.metrics.avgPosition"),
      own: formatAveragePosition(avgPosition.own),
      rival: formatAveragePosition(avgPosition.rival),
      versus: t("detail.competitor.against"),
      /* A smaller position is better. */
      ...gap(
        avgPosition.own !== null && avgPosition.rival !== null
          ? avgPosition.rival - avgPosition.own
          : null,
        "Places",
      ),
    },
    {
      key: "topTen",
      label: t("detail.competitor.topTen"),
      own: String(props.topTen.own),
      rival: String(props.topTen.rival),
      versus: t("detail.competitor.against"),
      note: t(
        "serp.competitors.detail.duel.rivalOnly",
        { count: duel.coverage.rivalOnlyKeywordCount },
        duel.coverage.rivalOnlyKeywordCount,
      ),
      tone: "neutral" as DeltaTone,
    },
    {
      key: "headToHead",
      label: t("serp.competitors.detail.duel.headToHead"),
      own: String(duel.headToHead.ownWins),
      rival: String(duel.headToHead.rivalWins),
      versus: t("detail.competitor.to"),
      note: t("serp.competitors.detail.duel.ties", {
        count: duel.headToHead.ties,
      }),
      tone: "neutral" as DeltaTone,
    },
  ];
});
</script>

<template>
  <RhDetailKpiStrip :cells="cells.length">
    <template #cells>
      <div
        v-for="cell in cells"
        :key="cell.key"
        class="min-w-0"
        :class="kpiPickClass(Boolean(cell.metric))"
        :data-selected="cell.metric ? cell.metric === metric : undefined"
      >
        <dt
          class="text-[13.5px]"
          :class="
            cell.metric && cell.metric === metric ? 'text-fg' : 'text-fg-2'
          "
        >
          <RhKpiPick
            v-if="cell.metric"
            :label="cell.label"
            :pressed="cell.metric === metric"
            :name="t('detail.kpi.showInChart', { label: cell.label })"
            @select="metric = metric === cell.metric ? null : cell.metric"
          />
          <template v-else>{{ cell.label }}</template>
        </dt>
        <dd class="mt-1.5 flex flex-wrap items-baseline gap-x-2.5">
          <span class="text-[20px] font-medium text-fg sm:text-[23px]">
            <span class="sr-only">{{ ownName }}:</span>
            {{ cell.own }}
          </span>
          <span class="text-[13px] text-fg-3">{{ cell.versus }}</span>
          <span class="text-[20px] font-medium text-orange sm:text-[23px]">
            <span class="sr-only">{{ rivalName }}:</span>
            {{ cell.rival }}
          </span>
        </dd>
        <dd
          v-if="cell.note"
          class="mt-1.5 text-[13px]"
          :class="DELTA_TONE_CLASS[cell.tone]"
        >
          {{ cell.note }}
        </dd>
      </div>
    </template>
    <p
      class="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-fg-2"
      aria-hidden="true"
    >
      <span class="inline-flex min-w-0 items-center gap-1.5">
        <span class="size-2 shrink-0 rounded-full bg-blue" />
        <span class="truncate">{{ ownName }}</span>
      </span>
      <span class="inline-flex min-w-0 items-center gap-1.5">
        <span class="size-2 shrink-0 rounded-full bg-orange" />
        <span class="truncate">{{ rivalName }}</span>
      </span>
    </p>
    <slot />
  </RhDetailKpiStrip>
</template>
