<script setup lang="ts">
import { unknownRankLabel } from "~/utils/unknown-rank";
import {
  classifyCompetitorCell,
  type CompetitorCellState,
  headToHeadRecord,
} from "~~/shared/utils/competitor-board";

type Matrix = {
  keywords: {
    cuid: string;
    keyword: string;
    volume: number | null;
    gapScore: number;
  }[];
  domains: string[];
  cells: (number | null)[][];
  unknown: boolean[][];
  /** Per keyword: how far its latest list was checked (RANKH-169). */
  checkedDepth?: (number | null)[];
};

type SortMode = "gap" | "volume" | "alpha";

const props = defineProps<{
  matrix: Matrix;
  projectId: string;
  measurementDepth: number;
}>();

const localePath = useLocalePath();
const { t } = useI18n();

const sortMode = ref<SortMode>("gap");
const onlyLosing = ref(false);

/* "Not in the top" at the depth the keyword's list was checked to: one that
   ended at 30 says 30, not the measurement depth. */
const absentDepth = (checkedDepth: number | null | undefined) =>
  Math.min(props.measurementDepth, checkedDepth ?? props.measurementDepth);

const rows = computed(() =>
  props.matrix.keywords.map((keyword, keywordIndex) => {
    const positions = props.matrix.cells[keywordIndex] ?? [];
    const ownPosition = positions[0] ?? null;
    const unknown = props.matrix.unknown[keywordIndex] ?? [];
    const depth = absentDepth(props.matrix.checkedDepth?.[keywordIndex]);
    return {
      cuid: keyword.cuid,
      depth,
      keyword: keyword.keyword,
      volume: keyword.volume,
      gapScore: keyword.gapScore,
      cells: positions.map((position, columnIndex) => ({
        position,
        columnIndex,
        unknown: unknown[columnIndex] ?? false,
        // The own column is the anchor; it is outlined, never classified
        // against itself. Against an unknown position there is no verdict.
        state:
          columnIndex === 0
            ? ("own" as const)
            : unknown[0] || unknown[columnIndex]
              ? ("unknown" as const)
              : (classifyCompetitorCell(
                  ownPosition,
                  position,
                ) as CompetitorCellState),
      })),
    };
  }),
);

/* The legend holds for every dash: the shallowest depth of a row with one. */
const legendDepth = computed(() =>
  Math.min(
    props.measurementDepth,
    ...rows.value
      .filter((row) =>
        row.cells.some((cell) => !cell.unknown && cell.position === null),
      )
      .map((row) => row.depth),
  ),
);

const visibleRows = computed(() => {
  const filtered = onlyLosing.value
    ? rows.value.filter((row) =>
        row.cells.some((cell) => cell.state === "behind"),
      )
    : rows.value;

  const sorted = [...filtered];
  if (sortMode.value === "volume") {
    sorted.sort((left, right) => (right.volume ?? 0) - (left.volume ?? 0));
  } else if (sortMode.value === "alpha") {
    sorted.sort((left, right) => left.keyword.localeCompare(right.keyword));
  } else {
    sorted.sort((left, right) => right.gapScore - left.gapScore);
  }
  return sorted;
});

/**
 * Each column header carries the balance of that column, so the grid answers
 * "how do I stand against this domain" without the reader counting cells.
 * The own column reports coverage instead — it has no opponent to score.
 */
const columnSummaries = computed(() => {
  /* A duel needs both positions; unknown ones are null and drop out. */
  const ownPositions = props.matrix.cells.map((row) => row[0] ?? null);
  const knownOwn = props.matrix.unknown.filter((row) => !row[0]).length;

  return props.matrix.domains.map((domain, columnIndex) => {
    if (columnIndex === 0) {
      return {
        domain,
        own: true,
        record: null,
        rankedCount: ownPositions.filter((position) => position !== null)
          .length,
        total: knownOwn,
      };
    }

    return {
      domain,
      own: false,
      record: headToHeadRecord(
        ownPositions,
        props.matrix.cells.map((row) => row[columnIndex] ?? null),
      ),
      rankedCount: 0,
      total: 0,
    };
  });
});

const cellClass = (state: string) => {
  const classes: Record<string, string> = {
    own: "ring-1 ring-primary/50 font-semibold",
    ahead: "bg-green-bg text-green",
    behind: "bg-red-bg text-red",
    tie: "bg-raised text-muted-foreground",
    absent: "text-muted-foreground",
    unknown: "text-muted-foreground",
  };
  return classes[state] ?? "";
};

const keywordHref = (cuid: string) =>
  localePath(`/project/${props.projectId}/serp-tracking/rankings/${cuid}`);
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-end gap-2">
      <div class="inline-flex overflow-hidden rounded-sm border border-border">
        <button
          v-for="mode in ['gap', 'volume', 'alpha'] as SortMode[]"
          :key="mode"
          type="button"
          class="px-2.5 py-1 text-xs"
          :class="
            sortMode === mode
              ? 'bg-secondary text-foreground'
              : 'text-muted-foreground'
          "
          @click="sortMode = mode"
        >
          {{ $t(`serp.competitors.matrix.sort.${mode}`) }}
        </button>
      </div>
      <button
        type="button"
        class="rounded-sm border border-border px-2.5 py-1 text-xs"
        :class="
          onlyLosing ? 'bg-secondary text-foreground' : 'text-muted-foreground'
        "
        :aria-pressed="onlyLosing"
        @click="onlyLosing = !onlyLosing"
      >
        {{ $t("serp.competitors.matrix.onlyLosing") }}
      </button>
    </div>

    <div class="prototype-card overflow-x-auto p-2">
      <table class="w-full border-separate border-spacing-[3px] text-xs">
        <thead>
          <tr class="text-[11px] text-muted-foreground">
            <th class="w-52 px-1 py-2 text-left">
              {{ $t("serp.competitors.matrix.keyword") }}
            </th>
            <th class="w-16 px-1 py-2 text-right">
              {{ $t("serp.competitors.matrix.volume") }}
            </th>
            <th
              v-for="column in columnSummaries"
              :key="column.domain"
              class="px-1 py-2 text-center align-top"
            >
              <span
                class="block truncate"
                :class="column.own ? 'font-semibold text-primary' : ''"
              >
                {{
                  column.own ? $t("serp.competitors.matrix.you") : column.domain
                }}
              </span>
              <span
                v-if="column.own"
                class="mt-0.5 block font-mono text-[10.5px] normal-case tracking-normal"
              >
                {{
                  $t("serp.competitors.matrix.coverageOf", {
                    count: column.rankedCount,
                    total: column.total,
                  })
                }}
              </span>
              <span
                v-else-if="column.record"
                class="mt-0.5 block font-mono text-[10.5px] normal-case tracking-normal"
                :title="
                  $t('serp.competitors.ranking.duelSummary', {
                    won: column.record.won,
                    tied: column.record.tied,
                    lost: column.record.lost,
                  })
                "
              >
                <span class="text-success">{{ column.record.won }}</span>
                <span aria-hidden="true"> · </span>
                <span class="text-destructive">{{ column.record.lost }}</span>
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in visibleRows" :key="row.cuid">
            <td class="max-w-52 truncate px-1 py-1.5 text-left">
              <NuxtLink :to="keywordHref(row.cuid)" class="hover:underline">{{
                row.keyword
              }}</NuxtLink>
            </td>
            <td
              class="px-1 py-1.5 text-right tabular-nums text-muted-foreground"
            >
              {{ row.volume ?? "—" }}
            </td>
            <td
              v-for="cell in row.cells"
              :key="`${row.cuid}-${cell.columnIndex}`"
              class="rounded-sm px-1 py-1.5 text-center tabular-nums"
              :class="cellClass(cell.state)"
            >
              <span v-if="cell.unknown" class="text-muted-foreground">
                {{ unknownRankLabel(t) }}
              </span>
              <span
                v-else
                :title="
                  cell.position === null
                    ? $t('serp.competitors.matrix.legend.absent', {
                        depth: row.depth,
                      })
                    : undefined
                "
                >{{ cell.position ?? "—" }}</span
              >
            </td>
          </tr>
        </tbody>
      </table>

      <ul
        class="mt-2 flex flex-wrap items-center gap-4 border-t border-border/50 px-2 pt-3 text-[11px] text-muted-foreground"
      >
        <li class="flex items-center gap-1.5">
          <!-- The cell tints are faint on a card, so the swatches add a ring in
               the colour of the numbers. -->
          <span
            class="size-3.5 rounded-sm bg-green-bg ring-1 ring-inset ring-green"
          />
          {{ $t("serp.competitors.matrix.legend.ahead") }}
        </li>
        <li class="flex items-center gap-1.5">
          <span class="size-3.5 rounded-sm bg-raised" />
          {{ $t("serp.competitors.matrix.legend.tie") }}
        </li>
        <li class="flex items-center gap-1.5">
          <span
            class="size-3.5 rounded-sm bg-red-bg ring-1 ring-inset ring-red"
          />
          {{ $t("serp.competitors.matrix.legend.behind") }}
        </li>
        <li class="flex items-center gap-1.5">
          <span
            class="flex size-3.5 items-center justify-center text-muted-foreground"
            aria-hidden="true"
            >—</span
          >
          {{
            $t("serp.competitors.matrix.legend.absent", {
              depth: legendDepth,
            })
          }}
        </li>
        <li class="flex items-center gap-1.5">
          <span class="text-muted-foreground">{{ unknownRankLabel(t) }}</span>
          {{ $t("serp.competitors.matrix.legend.unknown") }}
        </li>
        <li class="flex items-center gap-1.5">
          <span class="size-3.5 rounded-sm ring-1 ring-inset ring-primary/50" />
          {{ $t("serp.competitors.matrix.legend.yours") }}
        </li>
      </ul>
    </div>
  </div>
</template>
