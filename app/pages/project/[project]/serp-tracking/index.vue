<script setup lang="ts">
import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import type { SerpBlockOverview } from "~~/shared/types/serp-blocks";
import { SERP_BLOCKS, type SerpBlock } from "~~/shared/utils/serp-blocks";
import { toIsoDay } from "~/utils/iso-day";
import {
  moverDetailWindow,
  overviewWindows,
  windowQuery,
} from "~/utils/overview-windows";
import { displayDomain } from "~/utils/prototype-format";
import { formatShortDay, RH_SERIES_COLOR } from "~/utils/rh-chart";
import { combineStates, sectionState } from "~/utils/section-state";
import {
  distributionBars,
  distributionSeries,
  distributionStepLabel,
  formatVisibility,
  rankBucketRows,
  serpDayKpis,
  serpExtraKpis,
  serpFeatureRows,
  serpMovers,
  serpStrip,
  visibilityLines,
  weeklyDistribution,
  type Translate,
} from "~/utils/serp-section";
import { asOfLine } from "~/utils/as-of-line";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  DEFAULT_PROJECT_PERFORMANCE_FILTERS,
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.groups.serpTracking",
});

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const projectId = route.params.project as string;
const projectBase = `/project/${projectId}`;

const translate: Translate = (key, named = {}, plural) =>
  plural === undefined ? t(key, named) : t(key, named, plural);

// Same date-range/compare contract as every other board. searchType, country
// and device are part of the shared filter shape but the SERP pipeline has no
// such dimension, so they are normalized away and kept out of the URL rather
// than rendered as controls that would do nothing.
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

function updateFilters(partial: Partial<ProjectPerformanceFilters>) {
  const query = projectPerformanceFiltersToQuery({
    ...performanceFilters.value,
    ...partial,
    searchType: DEFAULT_PROJECT_PERFORMANCE_FILTERS.searchType,
    country: DEFAULT_PROJECT_PERFORMANCE_FILTERS.country,
    device: DEFAULT_PROJECT_PERFORMANCE_FILTERS.device,
  });

  router.replace({
    query: {
      startDate: query.startDate,
      endDate: query.endDate,
      compare: query.compare,
    },
  });
}

const serpDateFilters = computed(() => ({
  startDate: performanceFilters.value.startDate,
  endDate: performanceFilters.value.endDate,
  compare: performanceFilters.value.compare,
}));

const filterQueryString = computed(() => windowQuery(serpDateFilters.value));

/* Without an id this loads the project list only, which the sidebar shares. */
const { projects } = await useProjectData();
const domain = computed(() => {
  const project = projects.value.find((item) => item.id === projectId);
  return project ? displayDomain(project.domain) : "";
});

/* ── Data ──────────────────────────────────────────────────────────────── */

const rankingsRequest = useKeywordRankings(projectId);
const blocksRequest = useSectionResource<SerpBlockOverview>(
  projectId,
  "serp-blocks",
  filterQueryString,
);
const trendRequest = useSerpTrend(projectId, serpDateFilters);
const boardQueryString = computed(() => `${filterQueryString.value}&matrix=0`);
const boardRequest = await useSectionResource<CompetitorBoard>(
  projectId,
  "competitors/board",
  boardQueryString,
);

/* Both requests have defaults that read as "nothing there", so only `status`
   says whether their data is an answer; it is never shown otherwise. */
const rankingsState = computed(() =>
  sectionState(rankingsRequest.status.value, rankingsRequest.data.value),
);
const trendState = computed(() =>
  sectionState(trendRequest.status.value, trendRequest.data.value),
);
const boardState = computed(() =>
  sectionState(boardRequest.status.value, boardRequest.data.value),
);

const board = computed(() =>
  boardState.value === "ready" ? boardRequest.data.value : null,
);
const trend = computed(() =>
  trendState.value === "ready" ? trendRequest.data.value.trend : [],
);
const latestDay = computed(() =>
  trendState.value === "ready" ? trendRequest.data.value.latestDay : null,
);
const rankings = computed(() =>
  rankingsState.value === "ready" ? rankingsRequest.data.value : null,
);

const stateText = (state: "failed" | "loading" | "ready") =>
  t(`serp.overview.${state === "failed" ? "failed" : "loading"}`);

/** Only an answer without keywords is "nothing tracked yet". */
const nothingTracked = computed(
  () => rankings.value?.summary.trackedCount === 0,
);

const description = computed(() => {
  const tracked = rankings.value?.summary.trackedCount ?? 0;
  if (tracked === 0) return undefined;
  return tracked === 1
    ? t("serp.overview.descriptionOne")
    : t("serp.overview.description", {
        count: tracked.toLocaleString("de-DE"),
      });
});

// New keywords change every block and the monthly forecast.
async function onKeywordsTracked() {
  await Promise.all([
    rankingsRequest.refresh(),
    trendRequest.refresh(),
    boardRequest.refresh(),
    blocksRequest.refresh(),
    refreshNuxtData(serpCostForecastKey(projectId)),
  ]);
}

/* ── KPI strip ─────────────────────────────────────────────────────────── */

const kpis = computed(() =>
  serpStrip(translate, {
    trendState: trendState.value,
    trend: trend.value,
    /* Without a complete day its empty buckets would count 0 keywords. */
    latestDay: latestDay.value?.measuredOn ? latestDay.value : null,
    deltas: trendRequest.data.value.deltas,
    boardState: boardState.value,
    board: board.value,
  }),
);

/* ── Ranking distribution ──────────────────────────────────────────────── */

/** The depth the project measures at: no label names a position past it. */
const depth = computed(() => trendRequest.data.value.measurementDepth);
const steps = computed(() =>
  distributionSeries(depth.value).map((series) => ({
    ...series,
    label: distributionStepLabel(translate, series.key, depth.value),
  })),
);
const weeks = computed(() => weeklyDistribution(trend.value));
const bars = computed(() =>
  distributionBars(translate, weeks.value, depth.value),
);
/** The legend counts the newest bar that is drawn, and names its day. */
const newestBar = computed(() => weeks.value.findLast((week) => week.values));
const weekRows = computed(() => [...weeks.value].reverse());

const countText = (value: number | null | undefined) =>
  value?.toLocaleString("de-DE") ?? "—";

const bucketRows = computed(() =>
  latestDay.value?.measuredOn
    ? rankBucketRows(
        translate,
        latestDay.value.rankBuckets,
        depth.value,
        latestDay.value.measuredDepth,
      )
    : [],
);

const longDay = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

const formatLongDay = (day: string) =>
  longDay.format(new Date(`${day}T00:00:00Z`));

const rankBucketsTitle = computed(() =>
  latestDay.value?.measuredOn
    ? t("serp.overview.rankBucketsAsOf", {
        date: formatLongDay(latestDay.value.measuredOn),
      })
    : "",
);

/* ── Visibility against competitors ────────────────────────────────────── */

const visibility = computed(() =>
  visibilityLines(board.value, performanceFilters.value),
);

const visibilityNames = computed(() =>
  visibility.value.series.map((line) => line.name).join(", "),
);

/* ── Winners, losers and the rest ──────────────────────────────────────── */

const movers = computed(() =>
  serpMovers(translate, rankings.value?.keywords ?? [], domain.value),
);

const moverLists = computed(() =>
  (["winners", "losers"] as const).map((key) => {
    const rows = movers.value[key];
    const empty = key === "winners" ? "noWinners" : "noLosers";
    return {
      key,
      title: t(`serp.overview.movers.${key}`),
      rows,
      asOf: asOfLine(t, movers.value[`${key}AsOf`], formatLongDay),
      notice:
        rankingsState.value !== "ready"
          ? stateText(rankingsState.value)
          : rows.length === 0
            ? t(`serp.overview.movers.${empty}`)
            : null,
    };
  }),
);

const summaryCards = useSerpKpiCards(
  () => rankingsRequest.data.value.summary,
  () => trendRequest.data.value,
);

/* Figures from both requests; the zeros of a default are never printed. */
const extrasState = computed(() =>
  combineStates(rankingsState.value, trendState.value),
);

/* Top 1 and the pages need the trend alone, so they keep their state. */
const extras = computed(() => [
  ...serpDayKpis(
    translate,
    trendState.value,
    trend.value,
    trendRequest.data.value.deltas,
  ),
  ...(extrasState.value === "ready"
    ? serpExtraKpis(
        translate,
        summaryCards.value,
        trendRequest.data.value.deltas,
        trend.value,
        {
          current: trendRequest.data.value.summary.volatility,
          previous: trendRequest.data.value.comparisonSummary.volatility,
        },
        asOfLine(t, rankingsRequest.data.value.summary.movedOn, formatLongDay),
      )
    : []),
]);

const features = computed(() =>
  latestDay.value
    ? serpFeatureRows(translate, latestDay.value, trend.value)
    : [],
);

const blocksState = computed(() =>
  sectionState(blocksRequest.status.value, blocksRequest.data.value),
);
const blockOverview = computed(() =>
  blocksState.value === "ready" ? blocksRequest.data.value : null,
);
const blocks = computed(() => blockOverview.value?.blocks ?? []);
const showsBusinessNameHint = computed(
  () =>
    blockOverview.value?.needsBusinessName === true &&
    blocks.value.some((row) => row.block === "local_pack"),
);

/* The features without an "are we in it": named with their count only. */
const otherFeatures = computed(() =>
  features.value
    .filter((row) => !(SERP_BLOCKS as readonly string[]).includes(row.key))
    .map((row) => `${row.label} (${row.value})`)
    .join(", "),
);

const featuresNotice = computed(() => {
  if (blocksState.value !== "ready") return stateText(blocksState.value);
  return blocks.value.length === 0 && !otherFeatures.value
    ? t("serp.overview.featuresEmpty")
    : null;
});

/* ── Links ─────────────────────────────────────────────────────────────── */

const withFilters = (path: string) =>
  localePath(`${projectBase}${path}?${filterQueryString.value}`);

const keywordsPath = computed(() => withFilters("/serp-tracking/keywords"));
/* The keyword list, narrowed to the figure that led there. */
const viewPath = (view: string) =>
  withFilters(`/serp-tracking/keywords`) + `&view=${view}`;
const competitorsPath = computed(() =>
  withFilters("/serp-tracking/competitors"),
);
const blockPath = (block: SerpBlock) =>
  `${keywordsPath.value}&layout=blocks&block=${block}`;

/* A movement opens on the 90 days that contain it; the page's own period may
   cut off the earlier measurement. */
const moverQuery = windowQuery(
  moverDetailWindow("serp", overviewWindows(toIsoDay(new Date()), null)),
);
const moverPath = (id: string) =>
  localePath(
    `${projectBase}/serp-tracking/rankings/${encodeURIComponent(id)}?${moverQuery}`,
  );
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader :title="t('serp.overview.title')" :description="description">
      <template #actions>
        <AppPrototypeDateRangeFilter
          :label="t('serp.rankings.dateRangeLabel')"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
        <AppTrackKeywordDialog
          :project-id="projectId"
          @tracked="onKeywordsTracked"
        />
        <AppShareButton :project-id="projectId" view="serp_overview" />
      </template>
    </RhPageHeader>

    <AppEmptyState
      v-if="nothingTracked"
      class="mt-[30px]"
      icon="lucide:search"
      :title="t('serp.rankings.emptyStateTitle')"
      :description="t('serp.rankings.empty')"
    />
    <!-- The quota counts every project of the owner, so it shows here too. -->
    <AppProjectQuotaLine
      v-if="nothingTracked"
      class="mt-4 text-[13px]"
      :project-id="projectId"
    />

    <template v-else>
      <!-- The day the tiles speak for. -->
      <p v-if="rankBucketsTitle" class="mt-[30px] mb-2 text-[13px] text-fg-2">
        {{ rankBucketsTitle }}
      </p>
      <RhKpiStrip :class="rankBucketsTitle ? '' : 'mt-[30px]'" :kpis="kpis" />
      <RhKpiStrip class="mt-[14px]" :kpis="extras" :columns="6" compact />

      <h2 class="mt-10 mb-4 text-[17px] font-medium text-fg-2">
        {{ t("serp.overview.breakdown") }}
      </h2>
      <div class="grid grid-cols-1 gap-[22px] xl:grid-cols-2">
        <RhChartCard
          :title="t('serp.overview.distribution.title')"
          :subtitle="t('serp.overview.distribution.subtitle')"
          :link-to="keywordsPath"
          :link-label="t('serp.overview.distribution.link')"
          :state="trendState"
          :empty-text="
            weeks.length === 0 ? t('serp.overview.noMeasurement') : null
          "
          :chart-label="t('serp.overview.chartView')"
          :table-label="t('serp.overview.tableView')"
          :table-region-label="
            t('serp.overview.tableRegion', {
              title: t('serp.overview.distribution.title'),
            })
          "
          :loading-text="t('serp.overview.loading')"
          :failed-text="t('serp.overview.failed')"
        >
          <template #chart>
            <RhStackedBarChart
              :categories="bars"
              :series="steps"
              :summary="t('serp.overview.distribution.summary')"
            />
          </template>
          <template #table>
            <table class="rh-table">
              <thead>
                <tr>
                  <th>{{ t("serp.overview.distribution.columns.week") }}</th>
                  <th>{{ t("serp.overview.distribution.columns.day") }}</th>
                  <th class="text-right">
                    {{ t("serp.overview.distribution.columns.measured") }}
                  </th>
                  <th
                    v-for="series in steps"
                    :key="series.key"
                    class="text-right"
                  >
                    {{ series.label }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="week in weekRows" :key="week.start">
                  <td>
                    {{
                      t("serp.overview.distribution.week", { week: week.week })
                    }}
                  </td>
                  <td>{{ week.day ? formatShortDay(week.day) : "—" }}</td>
                  <td class="text-right">{{ countText(week.measured) }}</td>
                  <td
                    v-for="(series, index) in steps"
                    :key="series.key"
                    class="text-right"
                  >
                    {{ countText(week.values?.[index]) }}
                  </td>
                </tr>
              </tbody>
            </table>
            <table v-if="latestDay?.measuredOn" class="rh-table mt-2">
              <caption
                class="px-3.5 pt-3 pb-1 text-left text-[13px] font-medium text-fg"
              >
                {{
                  rankBucketsTitle
                }}
              </caption>
              <thead>
                <tr>
                  <th>
                    {{ t("serp.overview.distribution.columns.position") }}
                  </th>
                  <th class="text-right">
                    {{ t("serp.overview.distribution.columns.keywords") }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="bucket in bucketRows" :key="bucket.key">
                  <td class="!whitespace-normal">
                    {{ bucket.label }}
                  </td>
                  <td class="text-right">
                    {{ countText(bucket.count) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </template>
          <template #footer>
            <template v-if="trendState === 'ready' && weeks.length > 0">
              <div
                v-if="newestBar"
                class="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-fg-2"
                data-legend
              >
                <NuxtLink
                  v-for="(series, index) in steps"
                  :key="series.key"
                  :to="viewPath(series.key)"
                  class="inline-flex items-center gap-[7px] text-fg-2 no-underline hover:underline"
                >
                  <span
                    class="size-2.5 rounded-[3px]"
                    :style="{ background: RH_SERIES_COLOR[series.color] }"
                    aria-hidden="true"
                  />
                  {{
                    t("serp.overview.distribution.legend", {
                      step: series.label,
                      count: countText(newestBar.values![index]),
                    })
                  }}
                </NuxtLink>
                <span>
                  {{
                    t("serp.overview.distribution.asOf", {
                      date: formatShortDay(newestBar.day!),
                    })
                  }}
                </span>
              </div>
              <p v-else class="mt-3 text-[13px] text-fg-2">
                {{ t("serp.overview.distribution.noComparable") }}
              </p>
            </template>
          </template>
        </RhChartCard>

        <RhChartCard
          :title="t('serp.overview.visibility.title')"
          :subtitle="
            t(
              visibility.weekly
                ? 'serp.overview.visibility.subtitleWeekly'
                : 'serp.overview.visibility.subtitleDaily',
            )
          "
          :link-to="competitorsPath"
          :link-label="t('serp.overview.visibility.link')"
          :state="boardState"
          :empty-text="
            visibility.series.length === 0
              ? t('serp.overview.visibility.empty')
              : null
          "
          :chart-label="t('serp.overview.chartView')"
          :table-label="t('serp.overview.tableView')"
          :table-region-label="
            t('serp.overview.tableRegion', {
              title: t('serp.overview.visibility.title'),
            })
          "
          :loading-text="t('serp.overview.loading')"
          :failed-text="t('serp.overview.failed')"
        >
          <template #chart>
            <RhLineChart
              v-if="visibility.dates.length > 0"
              :start-date="visibility.dates[0]!"
              :end-date="visibility.dates.at(-1)!"
              :series="visibility.series"
              bridge-gaps
              :locale="locale"
              axis="percent"
              unit=" %"
              :summary="
                t('serp.overview.visibility.summary', {
                  names: visibilityNames,
                })
              "
            />
          </template>
          <template #table>
            <table class="rh-table">
              <thead>
                <tr>
                  <th>{{ t("serp.overview.visibility.date") }}</th>
                  <th
                    v-for="line in visibility.series"
                    :key="line.key"
                    class="text-right"
                  >
                    {{ line.name }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in visibility.rows" :key="row.date">
                  <td>{{ formatShortDay(row.date) }}</td>
                  <td
                    v-for="(value, index) in row.values"
                    :key="index"
                    class="text-right"
                  >
                    {{
                      formatVisibility(
                        value,
                        t("serp.keywordsPage.rank.unknown"),
                      )
                    }}
                  </td>
                </tr>
              </tbody>
            </table>
          </template>
          <template #footer>
            <template v-if="boardState === 'ready'">
              <p
                v-if="board?.meta.competitorCount === 0"
                class="mt-3 text-[13px] text-fg-2"
              >
                {{ t("serp.overview.visibility.noCompetitor") }}
                <NuxtLink :to="competitorsPath" class="rh-link">
                  {{ t("serp.overview.visibility.link") }}
                </NuxtLink>
              </p>
            </template>
          </template>
        </RhChartCard>
      </div>

      <div class="mt-10 grid grid-cols-1 gap-x-14 gap-y-10 xl:grid-cols-2">
        <RhRowList
          v-for="list in moverLists"
          :key="list.key"
          :title="list.title"
          :subtitle="list.asOf"
          :stacked="list.asOf ? 'always' : 'narrow'"
          :link-to="viewPath(list.key)"
          :link-label="t('serp.overview.movers.link')"
        >
          <p v-if="list.notice" class="py-3.5 text-sm text-fg-2">
            {{ list.notice }}
          </p>
          <template v-else>
            <RhRow
              v-for="row in list.rows"
              :key="row.id"
              :to="moverPath(row.id)"
              :primary="row.keyword"
              :secondary="row.secondary"
              wrap
            >
              <template #chip>
                <RhChip :tone="row.tone">{{ row.chip }}</RhChip>
              </template>
            </RhRow>
          </template>
        </RhRowList>
      </div>

      <section class="mt-10">
        <h2 class="text-[17px] font-medium text-fg">
          {{ t("serp.overview.featuresTitle") }}
        </h2>
        <p
          v-if="blockOverview?.measuredOn"
          class="mt-1 mb-3 text-[13.5px] text-fg-2"
        >
          {{
            t("serp.overview.featuresAsOf", {
              date: formatShortDay(blockOverview.measuredOn),
            })
          }}
        </p>
        <p v-if="featuresNotice" class="py-3.5 text-sm text-fg-2">
          {{ featuresNotice }}
        </p>
        <template v-else>
          <AppSerpBlockTable
            v-if="blocks.length > 0"
            :blocks="blocks"
            :block-path="blockPath"
          />
          <p v-if="showsBusinessNameHint" class="mt-2 text-[13.5px] text-fg-2">
            {{ t("serpBlocks.needsBusinessName") }}
            <AppCapabilityGate capability="project.write">
              <NuxtLink
                :to="localePath(`${projectBase}/settings/serp-tracking`)"
                class="rh-link"
              >
                {{ t("serpBlocks.addBusinessName") }}
              </NuxtLink>
            </AppCapabilityGate>
          </p>
          <p v-if="otherFeatures" class="mt-2 text-[13.5px] text-fg-2">
            {{ t("serpBlocks.also", { list: otherFeatures }) }}
          </p>
        </template>
      </section>

      <AppSerpCostForecast class="mt-10" :project-id="projectId" />
    </template>
  </div>
</template>
