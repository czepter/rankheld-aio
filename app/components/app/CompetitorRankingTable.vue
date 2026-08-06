<script setup lang="ts">
type RankingRow = {
  id: string | null;
  domain: string;
  label: string | null;
  own: boolean;
  rank: number;
  visibility: number;
  visibilityDelta: number | null;
  avgPosition: number | null;
  coveragePct: number;
  overlapCount: number | null;
};

const props = defineProps<{
  rows: RankingRow[];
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
  {
    key: "visibility",
    label: t("serp.competitors.columns.visibility"),
    align: "right" as const,
  },
  { key: "delta", label: deltaLabel.value, align: "right" as const },
  {
    key: "avgPosition",
    label: t("serp.competitors.columns.avgPosition"),
    align: "right" as const,
  },
  {
    key: "coverage",
    label: t("serp.competitors.columns.coverage"),
    align: "right" as const,
  },
  {
    key: "overlap",
    label: t("serp.competitors.columns.overlap"),
    align: "right" as const,
  },
  {
    key: "actions",
    label: "",
    ariaLabel: t("serp.competitors.ranking.actionsColumn"),
  },
]);

/** The sign carries the direction on its own, so colour never has to. */
function formatDelta(value: number | null) {
  if (value === null) return "—";
  if (value === 0) return "±0";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}`;
}

const tableRows = computed(() =>
  props.rows.map((row) => ({
    id: row.id ?? "",
    own: row.own ? 1 : 0,
    place: row.own
      ? t("serp.competitors.ranking.placeOf", {
          rank: row.rank,
          total: props.rows.length,
        })
      : String(row.rank),
    domain: row.label ? `${row.domain} (${row.label})` : row.domain,
    visibility: `${row.visibility.toFixed(1)} %`,
    delta: formatDelta(row.visibilityDelta),
    deltaValue: row.visibilityDelta,
    avgPosition: row.avgPosition ?? "—",
    coverage: `${row.coveragePct.toFixed(1)} %`,
    overlap: row.overlapCount ?? "—",
  })),
);

const deltaClass = (value: unknown) => {
  if (typeof value !== "number" || value === 0) return "text-muted-foreground";
  return value > 0 ? "text-emerald-400" : "text-destructive";
};
</script>

<template>
  <div class="prototype-card overflow-hidden">
    <AppPrototypeDataTable
      :columns="columns"
      :rows="tableRows"
      :row-sorts-first="(row) => row.own === 1"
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
        <span
          v-if="row.own"
          class="ml-2 text-[10px] uppercase tracking-wider text-muted-foreground"
        >
          {{ $t("serp.competitors.ranking.yourDomain") }}
        </span>
      </template>
      <template #cell-delta="{ row }">
        <span
          class="font-mono tabular-nums"
          :class="deltaClass(row.deltaValue)"
          >{{ row.delta }}</span
        >
      </template>
      <template #cell-actions="{ row }">
        <span class="flex justify-end">
          <Button
            v-if="!row.own"
            variant="ghost"
            size="sm"
            :aria-label="$t('serp.competitors.remove')"
            @click.stop="$emit('remove', String(row.id))"
          >
            ×
          </Button>
        </span>
      </template>
    </AppPrototypeDataTable>
  </div>
</template>
