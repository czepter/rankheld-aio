<script setup lang="ts">
import { headToHeadRecord } from "~~/shared/utils/competitor-board";
import { formatTrendChange } from "~/utils/prototype-format";
import { unknownRankLabel } from "~/utils/unknown-rank";
import { lineSegments } from "~/utils/rh-chart";

type RankingRow = {
  id: string | null;
  domain: string;
  label: string | null;
  own: boolean;
  rank: number | null;
  visibility: number | null;
  visibilityDelta: number | null;
  avgPosition: number | null;
  coveragePct: number | null;
  overlapCount: number | null;
  rankedCount: number | null;
  keywordCount: number | null;
  compareSites: { compareSitesDays: number; measuredDays: number };
};

type SeriesPoint = { date: string; visibility: number | null };
type Series = { domain: string; own: boolean; points: SeriesPoint[] };
type Matrix = {
  domains: string[];
  cells: (number | null)[][];
  unknown: boolean[][];
};

const props = defineProps<{
  rows: RankingRow[];
  series: Series[];
  matrix: Matrix;
  compare: "previous" | "year";
  projectId: string;
}>();

defineEmits<{ remove: [id: string] }>();

const { t } = useI18n();
const localePath = useLocalePath();

function competitorDetailHref(id: string) {
  return localePath(
    `/project/${props.projectId}/serp-tracking/competitors/${id}`,
  );
}

const deltaLabel = computed(() =>
  props.compare === "year"
    ? t("serp.competitors.ranking.deltaYear")
    : t("serp.competitors.ranking.deltaPrevious"),
);

const columns = computed(() => [
  { key: "place", label: t("serp.competitors.ranking.place") },
  { key: "domain", label: t("serp.competitors.ranking.domain") },
  { key: "visibility", label: t("serp.competitors.columns.visibility") },
  { key: "delta", label: deltaLabel.value, align: "right" as const },
  {
    key: "avgPosition",
    label: t("serp.competitors.columns.avgPosition"),
    align: "right" as const,
  },
  { key: "coverage", label: t("serp.competitors.columns.coverage") },
  { key: "compareSites", label: t("serp.competitors.columns.compareSites") },
  { key: "duel", label: t("serp.competitors.columns.duel") },
  {
    key: "actions",
    label: "",
    ariaLabel: t("serp.competitors.ranking.actionsColumn"),
  },
]);

/** The sign carries the direction on its own, so colour never has to. */
const formatDelta = formatTrendChange;

/**
 * Visibility bars are scaled against the leader, not against 100%: the metric
 * is a volume-weighted score where single-digit values are normal, so a
 * percent-of-100 bar would render every domain as an invisible sliver.
 */
const maxVisibility = computed(() =>
  Math.max(...props.rows.map((row) => row.visibility ?? 0), 0.0001),
);

const SPARK = { width: 60, height: 18 };

const sparklineFor = (domain: string) => {
  const points =
    props.series.find((entry) => entry.domain === domain)?.points ?? [];
  if (points.every((point) => point.visibility === null)) return [];

  const max = Math.max(...points.map((point) => point.visibility ?? 0), 0.0001);
  const step =
    points.length > 1 ? SPARK.width / (points.length - 1) : SPARK.width;

  // A day without a known position ends the run instead of being bridged.
  return lineSegments(
    points.map((point, index) => ({ value: point.visibility, index })),
  ).map((run) =>
    run
      .map((point) => {
        const x = points.length > 1 ? point.index * step : SPARK.width / 2;
        const y = SPARK.height - 1 - (point.value / max) * (SPARK.height - 2);
        return `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
      })
      .join(" "),
  );
};

/**
 * Competitor strokes, kept in step with CompetitorTrendChart so a row and its
 * line read as the same domain.
 */
const COMPETITOR_STROKES = [
  "var(--orange)",
  "var(--fg-2)",
  "var(--rh-muted)",
  "var(--grey-series)",
  "var(--chart-guide)",
] as const;

const strokeByDomain = computed(() => {
  const map = new Map<string, string>();
  let index = -1;
  for (const entry of props.series) {
    if (entry.own) {
      map.set(entry.domain, "var(--blue)");
      continue;
    }
    index += 1;
    map.set(
      entry.domain,
      COMPETITOR_STROKES[
        Math.min(index, COMPETITOR_STROKES.length - 1)
      ] as string,
    );
  }
  return map;
});

/**
 * Head-to-head comes out of the matrix the board already ships — the column
 * order of `matrix.cells` mirrors `matrix.domains`, with the project first.
 */
const duelByDomain = computed(() => {
  const map = new Map<string, ReturnType<typeof headToHeadRecord>>();

  props.matrix.domains.forEach((domain, columnIndex) => {
    if (columnIndex === 0) return;
    /* No verdict against a position nobody saw. */
    const known = props.matrix.cells.filter(
      (_, row) =>
        !props.matrix.unknown[row]?.[0] &&
        !props.matrix.unknown[row]?.[columnIndex],
    );
    map.set(
      domain,
      headToHeadRecord(
        known.map((row) => row[0] ?? null),
        known.map((row) => row[columnIndex] ?? null),
      ),
    );
  });

  return map;
});

const tableRows = computed(() =>
  props.rows.map((row) => {
    const duel = duelByDomain.value.get(row.domain);

    return {
      id: row.id ?? "",
      own: row.own ? 1 : 0,
      place:
        row.rank === null
          ? "—"
          : row.own
            ? t("serp.competitors.ranking.placeOf", {
                rank: row.rank,
                total: props.rows.length,
              })
            : String(row.rank),
      domain: row.label ? `${row.domain} (${row.label})` : row.domain,
      rawDomain: row.domain,
      visibility:
        row.visibility === null
          ? unknownRankLabel(t)
          : `${row.visibility.toFixed(1)} %`,
      visibilityValue: row.visibility ?? -1,
      /* An unknown value draws no bar: an empty one would read as 0 %. The
         table takes numbers, not booleans. */
      visibilityKnown: row.visibility === null ? 0 : 1,
      barPct:
        Math.round(((row.visibility ?? 0) / maxVisibility.value) * 1000) / 10,
      spark: sparklineFor(row.domain),
      stroke: strokeByDomain.value.get(row.domain) ?? "var(--muted-foreground)",
      delta: formatDelta(row.visibilityDelta),
      deltaValue: row.visibilityDelta,
      avgPosition: row.avgPosition ?? "—",
      coveragePct: row.coveragePct ?? -1,
      coverageKnown: row.rankedCount === null ? 0 : 1,
      coverageCount:
        row.rankedCount === null
          ? unknownRankLabel(t)
          : `${row.rankedCount} / ${row.keywordCount}`,
      compareSitesDays: row.compareSites.compareSitesDays,
      measuredDays: row.compareSites.measuredDays,
      duelWon: duel?.won ?? 0,
      duelTied: duel?.tied ?? 0,
      duelLost: duel?.lost ?? 0,
      duel: duel?.duels ?? 0,
    };
  }),
);

const deltaClass = (value: unknown) => {
  if (typeof value !== "number" || value === 0) return "text-muted-foreground";
  return value > 0 ? "text-success" : "text-destructive";
};

const duelWidth = (part: number, total: number) =>
  total > 0 ? `${(part / total) * 100}%` : "0%";
</script>

<template>
  <div class="prototype-card overflow-x-auto">
    <AppPrototypeDataTable
      :columns="columns"
      :rows="tableRows"
      :row-sorts-first="(row) => row.own === 1"
      :sort-value-for="
        (row, columnKey) =>
          columnKey === 'visibility'
            ? (row.visibilityValue as number)
            : columnKey === 'coverage'
              ? (row.coveragePct as number)
              : columnKey === 'compareSites'
                ? (row.compareSitesDays as number)
                : columnKey === 'duel'
                  ? (row.duelWon as number)
                  : undefined
      "
    >
      <template #cell-domain="{ row }">
        <NuxtLink
          v-if="!row.own && row.id"
          :to="competitorDetailHref(String(row.id))"
          class="text-foreground hover:text-primary"
        >
          {{ row.domain }}
        </NuxtLink>
        <span
          v-else
          :class="['text-foreground', row.own ? 'font-semibold' : '']"
          >{{ row.domain }}</span
        >
        <span v-if="row.own" class="ml-2 text-[10px] text-primary">
          {{ $t("serp.competitors.ranking.yourDomain") }}
        </span>
      </template>

      <template #cell-visibility="{ row }">
        <div class="flex items-center gap-2">
          <span
            class="shrink-0 tabular-nums"
            :class="[
              row.own ? 'font-semibold' : '',
              row.visibilityKnown
                ? 'w-12'
                : 'whitespace-nowrap text-muted-foreground',
            ]"
            >{{ row.visibility }}</span
          >
          <span
            v-if="row.visibilityKnown"
            class="h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-secondary"
          >
            <span
              class="block h-full rounded-full"
              :style="{
                width: `${row.barPct}%`,
                background: String(row.stroke),
              }"
            />
          </span>
          <svg
            v-if="(row.spark as string[]).length > 0"
            :width="SPARK.width"
            :height="SPARK.height"
            :viewBox="`0 0 ${SPARK.width} ${SPARK.height}`"
            class="shrink-0 overflow-visible"
            aria-hidden="true"
          >
            <polyline
              v-for="(run, index) in row.spark as string[]"
              :key="index"
              :points="run"
              fill="none"
              :stroke="String(row.stroke)"
              stroke-width="1.5"
              stroke-linejoin="round"
              stroke-linecap="round"
            />
          </svg>
        </div>
      </template>

      <template #cell-delta="{ row }">
        <span class="tabular-nums" :class="deltaClass(row.deltaValue)">{{
          row.delta
        }}</span>
      </template>

      <template #cell-coverage="{ row }">
        <div class="flex items-center gap-2">
          <span
            v-if="row.coverageKnown"
            class="h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-secondary"
          >
            <span
              class="block h-full rounded-full bg-muted-foreground"
              :style="{
                width: `${Math.max(Number(row.coveragePct), 0)}%`,
              }"
            />
          </span>
          <span
            class="shrink-0 whitespace-nowrap tabular-nums text-xs"
            :class="row.coverageKnown ? '' : 'text-muted-foreground'"
            >{{ row.coverageCount }}</span
          >
        </div>
      </template>

      <template #cell-compareSites="{ row }">
        <div
          v-if="row.measuredDays === 0"
          class="text-xs text-muted-foreground"
        >
          {{ $t("serp.competitors.compareSites.noMeasurements") }}
        </div>
        <span
          v-else
          class="whitespace-nowrap text-xs tabular-nums"
          :class="row.compareSitesDays === 0 ? 'text-muted-foreground' : ''"
        >
          {{
            $t(
              "serp.competitors.compareSites.count",
              { present: row.compareSitesDays, total: row.measuredDays },
              Number(row.measuredDays),
            )
          }}
        </span>
      </template>

      <template #cell-duel="{ row }">
        <div v-if="row.own" class="text-muted-foreground">—</div>
        <div v-else-if="row.duel === 0" class="text-xs text-muted-foreground">
          {{ $t("serp.competitors.ranking.noDuels") }}
        </div>
        <div
          v-else
          :title="
            $t('serp.competitors.ranking.duelSummary', {
              won: row.duelWon,
              tied: row.duelTied,
              lost: row.duelLost,
            })
          "
        >
          <div class="flex items-center gap-1.5">
            <span class="tabular-nums text-xs text-success">{{
              row.duelWon
            }}</span>
            <span class="flex h-1.5 min-w-10 flex-1 gap-0.5">
              <span
                v-if="row.duelWon"
                class="rounded-full bg-success"
                :style="{
                  width: duelWidth(Number(row.duelWon), Number(row.duel)),
                }"
              />
              <span
                v-if="row.duelTied"
                class="rounded-full bg-muted-foreground/60"
                :style="{
                  width: duelWidth(Number(row.duelTied), Number(row.duel)),
                }"
              />
              <span
                v-if="row.duelLost"
                class="rounded-full bg-destructive"
                :style="{
                  width: duelWidth(Number(row.duelLost), Number(row.duel)),
                }"
              />
            </span>
            <span class="tabular-nums text-xs text-destructive">{{
              row.duelLost
            }}</span>
          </div>
          <p class="mt-1 text-[11px] text-muted-foreground">
            {{
              $t("serp.competitors.ranking.duelSummary", {
                won: row.duelWon,
                tied: row.duelTied,
                lost: row.duelLost,
              })
            }}
          </p>
        </div>
      </template>

      <template #cell-actions="{ row }">
        <span class="flex justify-end">
          <AppCapabilityGate capability="project.write">
            <Button
              v-if="!row.own"
              variant="ghost"
              size="sm"
              :aria-label="$t('serp.competitors.remove')"
              @click.stop="$emit('remove', String(row.id))"
            >
              ×
            </Button>
          </AppCapabilityGate>
        </span>
      </template>
    </AppPrototypeDataTable>
  </div>
</template>
