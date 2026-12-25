<script setup lang="ts">
import type {
  BingCrawlIssuesResponse,
  BingCrawlResponse,
} from "~~/shared/types/bing";
import { crawlStrip, issuesLastWeek } from "~/utils/bing-crawl-view";
import { crawlStatusSegments, formatBingCount } from "~/utils/bing-section";
import {
  activeGscPeriod,
  dayWithYear,
  gscPeriodRange,
  GSC_PERIODS,
  type GscPeriod,
} from "~/utils/gsc-period";
import {
  normalizeProjectPerformanceFilters,
  type ProjectPerformanceFilterQuery,
} from "~/utils/project-performance-filters";
import { formatAxisDay, formatShortDay } from "~/utils/rh-chart";
import { sectionState } from "~/utils/section-state";
import { withStrikingDistanceDefaultRange } from "~/utils/striking-distance-filters";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.searchConsole.crawl",
});

/* Crawl and index figures from Bing: daily crawl statistics and the issue list
   of the newest snapshot. Bing only, so there is no source switch. */

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const projectId = route.params.project as string;

const filters = computed(() =>
  normalizeProjectPerformanceFilters(
    withStrikingDistanceDefaultRange(
      route.query as ProjectPerformanceFilterQuery,
    ),
  ),
);
const period = computed(() => activeGscPeriod(filters.value));
const periodOptions = computed(() =>
  GSC_PERIODS.map((value) => ({ value, label: t(`gscPeriod.${value}`) })),
);
const crawlQuery = computed(() =>
  new URLSearchParams({
    startDate: filters.value.startDate,
    endDate: filters.value.endDate,
  }).toString(),
);

function changePeriod(value: string) {
  void router.replace({
    query: { ...route.query, ...gscPeriodRange(value as GscPeriod) },
  });
}

const { projects } = await useProjectData();
const project = computed(
  () => projects.value.find((item) => item.id === projectId) ?? null,
);
if (!project.value) {
  throw createError({
    statusCode: 404,
    message: t("overview.projectNotFound"),
  });
}
useHead({ title: () => `Crawl & Index – ${project.value?.name ?? ""}` });

const [crawlRequest, issuesRequest] = await Promise.all([
  useSectionResource<BingCrawlResponse>(projectId, "bing/crawl", crawlQuery),
  useSectionResource<BingCrawlIssuesResponse>(
    projectId,
    "bing/crawl-issues",
    "limit=500",
  ),
]);

const crawl = computed(() =>
  crawlRequest.data.value?.connected ? crawlRequest.data.value : null,
);
const issues = computed(() =>
  issuesRequest.data.value?.connected ? issuesRequest.data.value : null,
);
const crawlState = computed(() =>
  sectionState(crawlRequest.status.value, crawlRequest.data.value),
);
const issuesState = computed(() =>
  sectionState(issuesRequest.status.value, issuesRequest.data.value),
);

const empty = computed(
  () =>
    crawlState.value === "ready" &&
    (crawl.value?.series.length ?? 0) === 0 &&
    !crawl.value?.latest,
);

const kpiLabel = (key: string) =>
  key === "blocked"
    ? t("bing.crawl.blocked")
    : key === "inLinks"
      ? t("bing.crawl.inLinks")
      : t(`bing.kpi.${key}`);
const kpis = computed(() =>
  crawl.value ? crawlStrip(crawl.value, kpiLabel, locale.value) : [],
);

const points = computed(() =>
  (crawl.value?.series ?? []).map((day) => ({
    date: day.date,
    value: day.crawledPages,
  })),
);

const segments = computed(() =>
  crawlStatusSegments(crawl.value?.latest ?? null),
);
const segmentTotal = computed(() =>
  segments.value.reduce((sum, segment) => sum + segment.value, 0),
);

const snapshot = computed(() => issues.value?.capturedOn ?? null);
const issueTotal = computed(() => crawl.value?.issues.total ?? 0);
const issuesMeta = computed(() => {
  if (!snapshot.value) return undefined;
  const params = {
    count: formatBingCount(issueTotal.value, locale.value),
    date: dayWithYear(snapshot.value, locale.value),
  };
  const previous = crawl.value
    ? issuesLastWeek(crawl.value.issues.history, snapshot.value)
    : null;
  return previous === null
    ? t("bing.crawl.issuesMeta", params)
    : t("bing.crawl.issuesMetaPrevious", {
        ...params,
        previous: formatBingCount(previous, locale.value),
      });
});

const showHistory = ref(false);
const history = computed(() =>
  [...(crawl.value?.issues.history ?? [])].reverse(),
);
</script>

<template>
  <div class="px-4 pt-5 pb-14 md:px-[34px] md:pt-[30px]">
    <RhPageHeader :title="$t('bing.crawl.title')">
      <template #actions>
        <RhSegmented
          :model-value="period"
          :options="periodOptions"
          :label="$t('gscPeriod.label')"
          @update:model-value="changePeriod"
        />
      </template>
    </RhPageHeader>

    <BingConnectGate :project-id="projectId" class="mt-[30px]">
      <RhCard
        v-if="crawlState !== 'ready'"
        :data-section-state="crawlState"
        class="text-sm"
      >
        <p
          :class="crawlState === 'failed' ? 'text-destructive' : 'text-fg-2'"
          :role="crawlState === 'failed' ? 'alert' : undefined"
        >
          {{
            crawlState === "failed" ? $t("bing.loadFailed") : $t("bing.loading")
          }}
        </p>
      </RhCard>
      <RhCard v-else-if="empty" class="text-sm text-fg-2">
        {{ $t("bing.crawl.noData") }}
      </RhCard>

      <template v-else>
        <RhKpiStrip :kpis="kpis" />

        <div
          class="mt-[22px] grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
        >
          <RhChartCard
            :title="$t('bing.crawl.series')"
            :state="crawlState"
            :empty-text="points.length === 0 ? $t('bing.noData') : null"
            :chart-label="$t('searchConsole.chartView')"
            :table-label="$t('searchConsole.tableView')"
            :table-region-label="
              $t('searchConsole.asTable', { title: $t('bing.crawl.series') })
            "
          >
            <template #chart>
              <RhLineChart
                :start-date="filters.startDate"
                :end-date="filters.endDate"
                :series="[
                  {
                    key: 'crawled',
                    name: $t('bing.kpi.crawledPages'),
                    color: 'orange',
                    points,
                  },
                ]"
                axis="count"
                :locale="locale"
                :summary="
                  $t('bing.crawl.seriesRange', {
                    from: formatAxisDay(filters.startDate, locale),
                    to: formatAxisDay(filters.endDate, locale),
                  })
                "
              />
            </template>
            <template #table>
              <table class="rh-table">
                <thead>
                  <tr>
                    <th>{{ $t("bing.crawl.day") }}</th>
                    <th class="text-right">
                      {{ $t("bing.kpi.crawledPages") }}
                    </th>
                    <th class="text-right">{{ $t("bing.kpi.crawlErrors") }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="day in crawl?.series ?? []" :key="day.date">
                    <td>{{ formatShortDay(day.date, locale) }}</td>
                    <td class="text-right">
                      {{ formatBingCount(day.crawledPages, locale) }}
                    </td>
                    <td class="text-right">
                      {{ formatBingCount(day.crawlErrors, locale) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </template>
          </RhChartCard>

          <RhCard data-bing-codes>
            <h3 class="text-[15px] font-medium text-fg">
              {{ $t("bing.crawl.codes") }}
            </h3>
            <p v-if="segments.length === 0" class="mt-3 text-sm text-fg-2">
              {{ $t("bing.noData") }}
            </p>
            <ul v-else class="mt-4 space-y-2.5">
              <li
                v-for="segment in segments"
                :key="segment.key"
                class="flex items-center gap-4 text-sm text-fg"
              >
                <span class="w-14 shrink-0">{{ $t(segment.i18nKey) }}</span>
                <RhMeter
                  :pct="(segment.value / segmentTotal) * 100"
                  color="orange"
                />
                <span class="w-14 shrink-0 text-right tabular-nums">{{
                  formatBingCount(segment.value, locale)
                }}</span>
              </li>
            </ul>
          </RhCard>
        </div>

        <section class="mt-10">
          <div class="mb-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h2 class="text-[17px] font-medium text-fg">
              {{ $t("bing.crawl.issues") }}
            </h2>
            <span class="min-w-0 flex-1 text-[14.5px] text-fg-2">{{
              issuesMeta
            }}</span>
            <button
              v-if="history.length > 0"
              type="button"
              class="rh-link cursor-pointer text-[14.5px]"
              :aria-expanded="showHistory"
              @click="showHistory = !showHistory"
            >
              {{
                showHistory
                  ? $t("bing.crawl.historyHide")
                  : $t("bing.crawl.history")
              }}
            </button>
          </div>

          <RhCard v-if="showHistory" class="mb-3.5" data-bing-history>
            <table class="rh-table">
              <caption class="sr-only">
                {{
                  $t("bing.crawl.historyTitle")
                }}
              </caption>
              <thead>
                <tr>
                  <th>{{ $t("bing.crawl.historyDate") }}</th>
                  <th class="text-right">
                    {{ $t("bing.crawl.historyCount") }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="entry in history" :key="entry.capturedOn">
                  <td>{{ dayWithYear(entry.capturedOn, locale) }}</td>
                  <td class="text-right">
                    {{ formatBingCount(entry.count, locale) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </RhCard>

          <BingIssueList
            :issues="issues?.issues ?? []"
            :state="issuesState"
            :total="issues?.total ?? null"
          />
        </section>
      </template>
    </BingConnectGate>
  </div>
</template>
