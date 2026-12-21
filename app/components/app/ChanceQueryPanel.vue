<script setup lang="ts">
/* One query of Striking Distance: the calculation, its positions and pages. */
import {
  displayProjectRelativeUrl,
  formatInt,
  formatPct,
  formatPosition,
} from "~/utils/prototype-format";
import { queryParts } from "~/utils/search-chances";
import { sectionState } from "~/utils/section-state";
import type {
  StrikingDistanceQueryDetail,
  StrikingDistanceRow,
} from "~~/shared/types/striking-distance";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";

const props = defineProps<{
  projectId: string;
  row: StrikingDistanceRow;
  /** Country and period of the list, as a query string. */
  filterQuery: string;
  domain: string;
}>();

const emit = defineEmits<{ tracked: [] }>();

const { t, locale } = useI18n();
const chartPosition = (value: number) => formatPosition(value, locale.value);
const localePath = useLocalePath();

const detailQuery = computed(() => {
  const params = new URLSearchParams(props.filterQuery);
  params.set("query", props.row.query);
  return params.toString();
});

const { data, status, refresh } =
  useSectionResource<StrikingDistanceQueryDetail>(
    props.projectId,
    "search-console/opportunities/query",
    detailQuery,
  );

const state = computed(() => sectionState(status.value, data.value));
const parts = computed(() => queryParts(t, props.row, locale.value));
const path = (url: string) => displayProjectRelativeUrl(url, props.domain);

/* Only desktop is tracked. */
const serpPoints = computed(() => data.value?.serpPositions.desktop ?? null);

const series = computed(() => [
  {
    key: "position",
    name: serpPoints.value
      ? t("chances.serp.seriesGsc")
      : t("chances.position"),
    color: "blue" as const,
    points: (data.value?.positions ?? []).map((day) => ({
      date: day.date,
      value: day.position,
    })),
  },
  ...(serpPoints.value
    ? [
        {
          key: "serp",
          name: t("chances.serp.seriesSerp"),
          color: "orange" as const,
          points: serpPoints.value.map((day) => ({
            date: day.date,
            value: day.position,
          })),
        },
      ]
    : []),
]);

/* The page that ranks: the tracked one, else the one with most of the clicks. */
const factsUrl = computed(
  () => props.row.serp?.rankingUrl ?? data.value?.pages[0]?.url ?? null,
);

const hasPositions = computed(() =>
  series.value.some((line) =>
    line.points.some((point) => point.value !== null),
  ),
);

const serpKeywordPath = computed(() => {
  const serp = props.row.serp;
  const id = serp?.desktop?.trackedKeywordId;
  return id
    ? localePath(`/project/${props.projectId}/serp-tracking/rankings/${id}`)
    : null;
});

const detailPath = computed(() =>
  props.row.id
    ? localePath(
        `${projectKeywordQueryPath(props.projectId, { id: props.row.id, query: props.row.query })}?${props.filterQuery}`,
      )
    : null,
);

const noteOpen = ref(false);
useReturnFocus(noteOpen);

/* Where the panel takes the list's place, the list moves the focus here. */
const heading = ref<HTMLElement | null>(null);
defineExpose({
  focusHeading: () => heading.value?.focus({ preventScroll: true }),
});
</script>

<template>
  <div class="rounded-xl bg-card px-[22px] py-5 shadow-card">
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0">
        <h2
          ref="heading"
          tabindex="-1"
          class="text-[19px] font-medium break-words text-fg focus-visible:outline-2 focus-visible:outline-ring"
        >
          {{ row.query }}
        </h2>
        <p
          v-if="row.bestPage"
          class="mt-1 font-mono text-[13px] break-all text-fg-2"
        >
          {{ path(row.bestPage.url) }}
        </p>
        <p class="mt-1.5 text-[13px] text-fg-3">
          {{
            $t("chances.clicksCtr", {
              clicks: formatInt(row.clicks, locale),
              ctr: formatPct(row.ctr, locale),
            })
          }}
        </p>
      </div>
      <p class="shrink-0 whitespace-nowrap">
        <span
          class="text-[34px] leading-none font-medium text-fg tabular-nums"
          >{{ row.score }}</span
        >
        <span class="ml-1 text-[13px] text-fg-3">{{
          $t("chances.of100")
        }}</span>
      </p>
    </div>

    <AppChanceSerpBlock
      class="mt-5"
      heading
      :project-id="projectId"
      :keyword="row.query"
      :serp="row.serp"
      @tracked="emit('tracked')"
    />

    <AppChanceParts
      class="mt-6"
      :parts="parts"
      :rank-heading="$t('chances.rankAmongQueries')"
    />

    <AppChancePageFacts :project-id="projectId" :url="factsUrl" />

    <h3 class="mt-7 text-[13.5px] font-medium text-fg-2">
      {{
        serpPoints
          ? $t("chances.serp.positionPerDay")
          : $t("chances.positionPerDay")
      }}
    </h3>
    <p v-if="state === 'loading'" class="mt-3 text-sm text-fg-3">
      {{ $t("chances.loading") }}
    </p>
    <div v-else-if="state === 'failed'" class="mt-3 text-sm">
      <p class="text-fg-2">{{ $t("chances.failed") }}</p>
      <RhButton class="mt-2" variant="secondary" @click="refresh()">
        {{ $t("chances.reload") }}
      </RhButton>
    </div>
    <template v-else>
      <RhLineChart
        v-if="hasPositions && data!.window"
        class="mt-2"
        :start-date="data!.window.startDate"
        :end-date="data!.window.endDate"
        :series="series"
        inverted
        axis="position"
        :height="180"
        :format="chartPosition"
        :locale="locale"
        :summary="
          $t(
            serpPoints ? 'chances.serp.chartSummary' : 'chances.chartSummary',
            {
              query: row.query,
            },
          )
        "
      />
      <p v-else class="mt-3 text-sm text-fg-3">{{ $t("chances.noData") }}</p>

      <p v-if="data!.country !== 'all'" class="mt-5 text-[12.5px] text-fg-3">
        {{ $t("chances.pagesAllCountries") }}
      </p>
      <div v-if="data!.pages.length" class="mt-4 overflow-x-auto">
        <table class="rh-table w-full border-collapse text-[13.5px]">
          <thead>
            <tr class="border-b border-line text-fg-2">
              <th class="pr-3 pb-2.5 text-left font-medium">
                {{ $t("chances.page") }}
              </th>
              <th class="pr-3 pb-2.5 text-right font-medium">
                {{ $t("chances.impressions") }}
              </th>
              <th class="pr-3 pb-2.5 text-right font-medium">
                {{ $t("chances.clicks") }}
              </th>
              <th class="pb-2.5 text-right font-medium">
                {{ $t("chances.positionColumn") }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="page in data!.pages"
              :key="page.url"
              class="border-b border-line-soft last:border-b-0"
            >
              <td class="py-2.5 pr-3 font-mono text-[13px] break-all">
                {{ path(page.url) }}
              </td>
              <td class="py-2.5 pr-3 text-right tabular-nums">
                {{ formatInt(page.impressions, locale) }}
              </td>
              <td class="py-2.5 pr-3 text-right tabular-nums">
                {{ formatInt(page.clicks, locale) }}
              </td>
              <td class="py-2.5 text-right tabular-nums">
                {{ formatPosition(page.position, locale) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <div class="mt-5 flex flex-wrap items-center gap-2">
      <RhButton
        v-if="serpKeywordPath"
        variant="secondary"
        :to="serpKeywordPath"
      >
        {{ $t("chances.serp.openKeyword") }}
      </RhButton>
      <AppCapabilityGate capability="project.write" :label="$t('chances.note')">
        <RhButton variant="secondary" @click="noteOpen = true">
          {{ $t("chances.note") }}
        </RhButton>
      </AppCapabilityGate>
      <RhButton v-if="detailPath" variant="secondary" :to="detailPath">
        {{ $t("chances.openQuery") }}
      </RhButton>
    </div>
    <AppNoteCreateDialog
      v-model:open="noteOpen"
      :project-id="projectId"
      :default-keywords="[row.query]"
    />
  </div>
</template>
