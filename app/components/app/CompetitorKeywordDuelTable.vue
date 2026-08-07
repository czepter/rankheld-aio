<script setup lang="ts">
import { normalizePageUrl, projectPagePath } from "~/utils/project-page-paths";
import { classifyCompetitorCell } from "~~/shared/utils/competitor-board";

type Side = {
  position: number | null;
  url: string | null;
  title: string | null;
};
type Row = {
  cuid: string;
  keyword: string;
  volume: number | null;
  own: Side;
  rival: Side;
  gap: number | null;
  gapScore: number;
};
type SortMode = "gap" | "volume";
type PageOption = { id: string; url: string };

const props = defineProps<{
  rows: Row[];
  projectId: string;
  pageOptions: PageOption[];
}>();

const localePath = useLocalePath();

const sortMode = ref<SortMode>("gap");

// Same join the keywords page uses: match the ranking URL against the
// project's known pages so the cell can link inward (/onpage/pages/:cuid)
// instead of off-site. A redirect/404/never-crawled ranking URL simply gets
// no match and the cell falls back to the live URL.
const pageIdByUrl = computed(
  () =>
    new Map(
      props.pageOptions.map((page) => [normalizePageUrl(page.url), page.id]),
    ),
);

function ownPageTo(row: Row) {
  if (!row.own.url) return null;
  const id = pageIdByUrl.value.get(normalizePageUrl(row.own.url));
  if (!id) return null;
  return localePath(projectPagePath(props.projectId, { id, url: row.own.url }));
}

function keywordHref(cuid: string) {
  return localePath(
    `/project/${props.projectId}/serp-tracking/rankings/${cuid}`,
  );
}

/** The gap's sign is the whole finding on this table, so it is spelled out rather than left to colour alone. */
function formatGap(gap: number | null) {
  if (gap === null) return "—";
  return gap > 0 ? "+" + gap : String(gap);
}

const sortedRows = computed(() => {
  const rows = [...props.rows];
  if (sortMode.value === "volume")
    rows.sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
  else rows.sort((a, b) => b.gapScore - a.gapScore);
  return rows;
});

/**
 * Reuses the shared ±2 tie band instead of a raw gap-sign check, so this
 * cell's colour agrees with the duel strip's head-to-head tally and the
 * board's matrix for the same keyword — all three now read one threshold.
 */
function gapClass(row: Row) {
  const state = classifyCompetitorCell(row.own.position, row.rival.position);
  if (state === "ahead") return "text-emerald-400";
  if (state === "behind") return "text-destructive";
  return "text-muted-foreground"; // tie or absent
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex justify-end">
      <div class="inline-flex overflow-hidden rounded-sm border border-border">
        <button
          v-for="mode in ['gap', 'volume'] as SortMode[]"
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
          {{ $t(`serp.competitors.detail.keywords.sort.${mode}`) }}
        </button>
      </div>
    </div>

    <div class="prototype-card overflow-hidden">
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
          >
            <th class="px-3 py-2 text-left font-medium">
              {{ $t("serp.competitors.matrix.keyword") }}
            </th>
            <th class="px-3 py-2 text-right font-medium">
              {{ $t("serp.competitors.matrix.volume") }}
            </th>
            <th class="px-3 py-2 text-right font-medium">
              {{ $t("serp.competitors.matrix.you") }}
            </th>
            <th class="px-3 py-2 text-right font-medium">
              {{ $t("serp.competitors.detail.keywords.rival") }}
            </th>
            <th class="px-3 py-2 text-right font-medium">
              {{ $t("serp.competitors.detail.keywords.gap") }}
            </th>
            <th class="w-56 px-3 py-2 text-left font-medium">
              {{ $t("serp.competitors.detail.keywords.ownPage") }}
            </th>
            <th class="w-56 px-3 py-2 text-left font-medium">
              {{ $t("serp.competitors.detail.keywords.rivalPage") }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in sortedRows"
            :key="row.cuid"
            class="border-b border-border last:border-0"
          >
            <td class="px-3 py-2">
              <NuxtLink
                :to="keywordHref(row.cuid)"
                class="hover:text-primary"
                >{{ row.keyword }}</NuxtLink
              >
            </td>
            <td
              class="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground"
            >
              {{ row.volume ?? "—" }}
            </td>
            <td
              class="px-3 py-2 text-right font-mono tabular-nums text-[var(--primary)]"
            >
              {{ row.own.position ?? "—" }}
            </td>
            <td class="px-3 py-2 text-right font-mono tabular-nums">
              {{ row.rival.position ?? "—" }}
            </td>
            <td
              class="px-3 py-2 text-right font-mono tabular-nums"
              :class="gapClass(row)"
            >
              {{ formatGap(row.gap) }}
            </td>
            <td class="px-3 py-2">
              <AppRankingPageCell
                :url="row.own.url"
                :title="row.own.title"
                :cannibalization-urls="[]"
                :to="ownPageTo(row)"
              />
            </td>
            <td class="px-3 py-2">
              <AppRankingPageCell
                :url="row.rival.url"
                :title="row.rival.title"
                :cannibalization-urls="[]"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
