<script setup lang="ts">
import { unknownRankLabel } from "~/utils/unknown-rank";
import { normalizePageUrl, projectPagePath } from "~/utils/project-page-paths";
import { duelRows, gapBar, maxPlaceDistance } from "~/utils/competitor-gap";
import {
  DETAIL_TABLE_CLASS,
  DETAIL_TABLE_SCROLL_CLASS,
  formatCount,
  urlPath,
} from "~~/shared/utils/detail-format";
import { formatCountDelta } from "~~/shared/utils/rh-delta";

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
  ownUnknown: boolean;
  rivalUnknown: boolean;
};
type SortMode = "gap" | "volume";
type PageOption = { id: string; url: string };

const props = defineProps<{
  rows: Row[];
  projectId: string;
  pageOptions: PageOption[];
}>();

const localePath = useLocalePath();
const { t } = useI18n();

const VISIBLE = 20;
const showAll = ref(false);
const sortMode = ref<SortMode>("gap");
const sortOptions = computed(() => [
  { value: "gap", label: t("detail.competitor.sort.gap") },
  { value: "volume", label: t("detail.competitor.sort.volume") },
]);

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

const sortedRows = computed(() => {
  const rows = duelRows(props.rows);
  if (sortMode.value === "volume")
    rows.sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
  else rows.sort((a, b) => b.gapScore - a.gapScore);
  return rows;
});

const maxDistance = computed(() => maxPlaceDistance(sortedRows.value));

/**
 * The bar's side comes from the shared ±2 tie band, so it agrees with the
 * duel strip's head-to-head tally and the board's matrix.
 */
const tableRows = computed(() =>
  (showAll.value ? sortedRows.value : sortedRows.value.slice(0, VISIBLE)).map(
    (row) => ({
      ...row,
      bar: gapBar(row, maxDistance.value),
      ownTo: ownPageTo(row),
    }),
  ),
);

/* The bar in words, so neither its side nor its colour is the only carrier. */
function barText(row: (typeof tableRows.value)[number]) {
  const { state, places } = row.bar;
  if (state === "unknown") return unknownRankLabel(t);
  if (places === null) {
    return t(
      state === "ahead"
        ? "detail.competitor.gap.onlyYou"
        : "detail.competitor.gap.onlyThem",
    );
  }
  const signed = formatCountDelta(places);
  return t(
    state === "tie"
      ? "detail.competitor.gap.tie"
      : state === "ahead"
        ? "detail.competitor.gap.ahead"
        : "detail.competitor.gap.behind",
    { places: signed },
    Math.abs(Math.round(places)),
  );
}
</script>

<template>
  <section class="min-w-0">
    <div class="mb-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <h2 class="text-[17px] font-medium text-fg">
        {{ $t("serp.competitors.detail.keywordsTitle") }}
      </h2>
      <!-- A line of its own on narrow screens; with a basis of 0 it shrank to
           a few pixels beside the sort control instead of wrapping. -->
      <span
        class="basis-full text-[14.5px] text-fg-2 sm:min-w-[180px] sm:flex-1 sm:basis-0"
      >
        {{
          $t(
            "detail.competitor.rowCount",
            { count: formatCount(sortedRows.length) },
            sortedRows.length,
          )
        }}
      </span>
      <AppFilterSelect
        :model-value="sortMode"
        :label="$t('detail.competitor.sortLabel')"
        :options="sortOptions"
        @update:model-value="sortMode = $event as SortMode"
      />
    </div>

    <p v-if="sortedRows.length === 0" class="py-3.5 text-sm text-fg-2">
      {{ $t("serp.competitors.detail.rivalPages.empty") }}
    </p>
    <template v-else>
      <div :class="DETAIL_TABLE_SCROLL_CLASS">
        <table :class="DETAIL_TABLE_CLASS">
          <thead>
            <tr>
              <th>{{ $t("serp.competitors.matrix.keyword") }}</th>
              <th class="text-right">
                {{ $t("serp.competitors.matrix.volume") }}
              </th>
              <th class="text-right">
                {{ $t("serp.competitors.matrix.you") }}
              </th>
              <th class="text-right">
                {{ $t("serp.competitors.detail.keywords.rival") }}
              </th>
              <th class="!text-center">
                {{ $t("serp.competitors.detail.keywords.gap") }}
                <span
                  class="mx-auto flex w-[120px] justify-between font-normal"
                >
                  <span>{{ $t("detail.competitor.gapSide.them") }}</span>
                  <span>{{ $t("detail.competitor.gapSide.you") }}</span>
                </span>
              </th>
              <th>{{ $t("serp.competitors.detail.keywords.ownPage") }}</th>
              <th>{{ $t("serp.competitors.detail.keywords.rivalPage") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in tableRows" :key="row.cuid">
              <td>
                <NuxtLink
                  :to="keywordHref(row.cuid)"
                  class="block max-w-[260px] truncate hover:underline"
                  :title="row.keyword"
                  >{{ row.keyword }}</NuxtLink
                >
              </td>
              <td class="text-right">
                {{ row.volume === null ? "—" : formatCount(row.volume) }}
              </td>
              <td class="text-right">
                {{
                  row.ownUnknown
                    ? unknownRankLabel(t)
                    : (row.own.position ?? "—")
                }}
              </td>
              <td class="text-right">
                {{
                  row.rivalUnknown
                    ? unknownRankLabel(t)
                    : (row.rival.position ?? "—")
                }}
              </td>
              <td class="text-center">
                <span
                  class="relative inline-block h-2 w-[120px] align-middle before:absolute before:-top-1 before:-bottom-1 before:left-1/2 before:w-px before:bg-chart-guide"
                  aria-hidden="true"
                >
                  <span
                    v-if="row.bar.side === 'left'"
                    class="absolute inset-y-0 right-1/2 rounded-l-full bg-orange"
                    :style="{ width: `${row.bar.width / 2}%` }"
                  />
                  <span
                    v-else-if="row.bar.side === 'right'"
                    class="absolute inset-y-0 left-1/2 rounded-r-full bg-blue"
                    :style="{ width: `${row.bar.width / 2}%` }"
                  />
                </span>
                <span class="sr-only">{{ barText(row) }}</span>
              </td>
              <td class="font-mono !text-[12.5px]">
                <NuxtLink
                  v-if="row.ownTo"
                  :to="row.ownTo"
                  class="block max-w-[220px] truncate text-blue-ink hover:underline"
                  :title="row.own.url ?? undefined"
                  >{{ urlPath(row.own.url!) }}</NuxtLink
                >
                <a
                  v-else-if="row.own.url"
                  :href="row.own.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="block max-w-[220px] truncate hover:underline"
                  :title="row.own.url"
                  >{{ urlPath(row.own.url) }}</a
                >
                <span v-else class="text-fg-3">—</span>
              </td>
              <td class="font-mono !text-[12.5px] text-fg-3">
                <a
                  v-if="row.rival.url"
                  :href="row.rival.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="block max-w-[220px] truncate hover:underline"
                  :title="row.rival.url"
                  >{{ urlPath(row.rival.url) }}</a
                >
                <span v-else>—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <button
        v-if="sortedRows.length > VISIBLE"
        type="button"
        class="rh-link mt-3 cursor-pointer text-[14.5px]"
        :aria-expanded="showAll"
        @click="showAll = !showAll"
      >
        {{
          showAll
            ? $t("detail.common.showLess")
            : $t("detail.common.showAll", { count: sortedRows.length })
        }}
      </button>
    </template>
  </section>
</template>
