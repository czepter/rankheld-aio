<script setup lang="ts">
import { overviewAuditLine } from "~/utils/audit-results";
import { displayDomain } from "~/utils/prototype-format";
import { noteMarks, type OverviewNote } from "~/utils/overview-notes";
import {
  ANY_PROBLEM,
  CWV_PROBLEM,
  cwvGoodLine,
  cwvVitals,
  exceedsRollupLookback,
  knowsOnpagePages,
  NOT_OK,
  onpageStrip,
  problemSubtitle,
  problemTypes,
  sitemapRows,
  SITEMAP_NOT_OK,
  sitemapSubtitle,
  STATUS_SERIES,
  statusStack,
  type CwvRow,
  type OnpageTrendResponse,
  type SitemapItem,
  type TechnicalPage,
} from "~/utils/onpage-section";
import { formatShortDay, RH_SERIES_COLOR } from "~/utils/rh-chart";
import { sectionState, stateText } from "~/utils/section-state";
import { projectSitemapPath } from "~~/shared/utils/project-sitemap-paths";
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
import type { AuditRunList } from "~~/shared/types/audit";
import type { OnpageEventsResponse } from "~~/shared/types/onpage-events";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.groups.onpage",
});

const route = useRoute();
const { t } = useI18n();
const router = useRouter();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const projectBase = `/project/${projectId}`;

const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

const visibleFilterQuery = (filters: Partial<ProjectPerformanceFilters>) => {
  const query = projectPerformanceFiltersToQuery({
    ...performanceFilters.value,
    ...filters,
    searchType: DEFAULT_PROJECT_PERFORMANCE_FILTERS.searchType,
    device: DEFAULT_PROJECT_PERFORMANCE_FILTERS.device,
    country: DEFAULT_PROJECT_PERFORMANCE_FILTERS.country,
  });

  return {
    startDate: query.startDate,
    endDate: query.endDate,
    compare: query.compare,
  };
};

const filterQueryString = computed(() =>
  new URLSearchParams(visibleFilterQuery({})).toString(),
);

const updateFilters = (filters: Partial<ProjectPerformanceFilters>) =>
  router.replace({ query: visibleFilterQuery(filters) });

/* Without an id this loads the project list only, which the sidebar shares. */
const { projects } = await useProjectData();
const domainName = computed(() => {
  const project = projects.value.find((item) => item.id === projectId);
  return project ? displayDomain(project.domain) : "";
});

/* ── Data ──────────────────────────────────────────────────────────────── */

/* Not awaited: without stored fetch events the endpoint reads the sitemaps
   live, which can take a while. */
const sitemapsRequest = useSectionResource<{ sitemaps: SitemapItem[] }>(
  projectId,
  "sitemaps",
);

/* Not awaited: the five newest events, which can follow. */
const eventsRequest = useSectionResource<OnpageEventsResponse>(
  projectId,
  "onpage-events",
  "days=7&limit=5",
);

/* Not awaited: the Lighthouse row and one line of the page can follow. */
const auditRequest = useSectionResource<AuditRunList>(projectId, "audit/runs");

const [trendRequest, pagesRequest, cwvRequest, notesRequest] =
  await Promise.all([
    useSectionResource<OnpageTrendResponse>(
      projectId,
      "onpage-trend",
      filterQueryString,
    ),
    useSectionResource<{ pages: TechnicalPage[] }>(
      projectId,
      "pages/technical",
    ),
    useSectionResource<{ cwvData: CwvRow[] }>(projectId, "cwv"),
    useSectionResource<{ annotations: OverviewNote[] }>(
      projectId,
      "annotations",
    ),
  ]);

const trendState = computed(() =>
  sectionState(trendRequest.status.value, trendRequest.data.value),
);
const pagesState = computed(() =>
  sectionState(pagesRequest.status.value, pagesRequest.data.value),
);
const cwvState = computed(() =>
  sectionState(cwvRequest.status.value, cwvRequest.data.value),
);
const sitemapsState = computed(() =>
  sectionState(sitemapsRequest.status.value, sitemapsRequest.data.value),
);

/* Each is the answer, or null while its block says loading or failed. */
const onpage = computed(() =>
  trendState.value === "ready" ? trendRequest.data.value : null,
);
const technicalPages = computed(() =>
  pagesState.value === "ready" ? pagesRequest.data.value!.pages : null,
);
const cwvRows = computed(() =>
  cwvState.value === "ready" ? cwvRequest.data.value!.cwvData : null,
);

/* ── KPI strip ─────────────────────────────────────────────────────────── */

const kpis = computed(() =>
  onpageStrip({
    t,
    trendState: trendState.value,
    trend: onpage.value,
    pagesState: pagesState.value,
    pages: technicalPages.value,
  }),
);

/* ── Pages without status 200 ──────────────────────────────────────────── */

const stack = computed(() => statusStack(onpage.value?.trend ?? [], t));
const statusSeries = computed(() =>
  STATUS_SERIES.map((series) => ({ ...series, label: t(series.labelKey) })),
);

const stackSubtitle = computed(() =>
  exceedsRollupLookback(performanceFilters.value)
    ? t("onpageOverview.maxDays")
    : undefined,
);

/* ── Core Web Vitals ───────────────────────────────────────────────────── */

const cwvLine = computed(() => cwvGoodLine(onpage.value?.trend ?? []));

const cwvMarks = computed(() =>
  cwvLine.value
    ? noteMarks(notesRequest.data.value?.annotations ?? [], [cwvLine.value])
    : [],
);

const vitals = computed(() =>
  cwvVitals(cwvRows.value, onpage.value?.summary ?? null, t),
);

const percent = (value: number) =>
  `${value.toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;

/* ── Lists ─────────────────────────────────────────────────────────────── */

const problems = computed(() => problemTypes(technicalPages.value ?? [], t));

const problemsNotice = computed(() => {
  if (pagesState.value !== "ready") return stateText(pagesState.value, t);
  if (technicalPages.value!.length === 0) return t("overview.onpage.noPages");
  return problems.value.length === 0 ? t("onpageOverview.noProblems") : null;
});

const sitemaps = computed(() =>
  sitemapsState.value === "ready"
    ? sitemapRows(sitemapsRequest.data.value!.sitemaps, domainName.value, t)
    : [],
);

const sitemapsNotice = computed(() => {
  if (sitemapsState.value === "failed") {
    return stateText("failed", t);
  }
  if (sitemapsState.value === "loading") return stateText("loading", t);
  return sitemaps.value.length === 0 ? t("onpageOverview.noSitemap") : null;
});

const eventsState = computed(() =>
  sectionState(eventsRequest.status.value, eventsRequest.data.value),
);
const latestEvents = computed(() =>
  eventsState.value === "ready" ? eventsRequest.data.value!.events : [],
);
const eventsNotice = computed(() => {
  if (eventsState.value !== "ready") return stateText(eventsState.value, t);
  return latestEvents.value.length === 0 ? t("onpageOverview.noEvents") : null;
});

const orphaned = computed(() =>
  knowsOnpagePages(t, onpage.value)
    ? onpage.value!.summary!.sitemapOrphaned
    : null,
);

/* ── The latest site audit ─────────────────────────────────────────────── */

const auditLine = computed(() =>
  auditRequest.data.value
    ? overviewAuditLine(t, auditRequest.data.value.runs)
    : null,
);
const auditPath = computed(() =>
  localePath(
    auditLine.value?.cuid
      ? `${projectBase}/onpage/audit/${auditLine.value.cuid}`
      : `${projectBase}/onpage/audit`,
  ),
);

const auditState = computed(() =>
  sectionState(auditRequest.status.value, auditRequest.data.value),
);
const auditBase = computed(() => localePath(`${projectBase}/onpage/audit`));

/* ── Links: each carries the page's current period ─────────────────────── */

const withFilters = (path: string) =>
  localePath(`${projectBase}${path}?${filterQueryString.value}`);

const problemPath = (problem: string) =>
  withFilters(`/onpage/pages`) + `&problem=${encodeURIComponent(problem)}`;
const sitemapsPath = computed(() => withFilters("/onpage/sitemaps"));
const eventsPath = computed(() => localePath(`${projectBase}/onpage/events`));
const sitemapPath = (sitemap: { cuid: string; path: string }) =>
  localePath(
    `${projectSitemapPath(projectId, { cuid: sitemap.cuid, url: sitemap.path })}?${filterQueryString.value}`,
  );
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader title="OnPage">
      <template #actions>
        <AppPrototypeDateRangeFilter
          :label="t('onpageOverview.period')"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
      </template>
    </RhPageHeader>

    <RhKpiStrip class="mt-[30px]" :kpis="kpis" />

    <AppOnpageLighthouse
      class="mt-10"
      :project-id="projectId"
      :runs="auditRequest.data.value?.runs ?? []"
      :state="auditState"
      :can-measure="auditRequest.data.value?.renderAvailable ?? false"
      :audit-path="auditBase"
    />

    <h2 class="mt-10 mb-4 text-[17px] font-medium text-fg-2">
      {{ t("onpageOverview.breakdown") }}
    </h2>
    <div class="grid grid-cols-1 gap-[22px] xl:grid-cols-2">
      <RhChartCard
        :title="t('onpageOverview.notOkTitle')"
        :subtitle="stackSubtitle"
        :link-to="problemPath(NOT_OK)"
        :link-label="t('onpageOverview.openPages')"
        :state="trendState"
        :empty-text="
          stack.categories.length === 0 ? t('notesPage.noDataSentence') : null
        "
      >
        <template #chart>
          <RhStackedBarChart
            :categories="stack.categories"
            :series="statusSeries"
            :summary="t('onpageOverview.notOkSummary')"
          />
        </template>
        <template #table>
          <table class="rh-table">
            <thead>
              <tr>
                <th>{{ t("overview.clicks.day") }}</th>
                <th class="text-right">3xx</th>
                <th class="text-right">4xx</th>
                <th class="text-right">5xx</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="day in stack.rows" :key="day.date">
                <td>{{ formatShortDay(day.date) }}</td>
                <td
                  v-for="(value, index) in day.values"
                  :key="index"
                  class="text-right"
                >
                  {{ value.toLocaleString("de-DE") }}
                </td>
              </tr>
            </tbody>
          </table>
        </template>
        <template #footer>
          <div
            v-if="trendState === 'ready' && stack.latest"
            class="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-fg-2"
            data-legend
          >
            <span
              v-for="(series, index) in statusSeries"
              :key="series.key"
              class="inline-flex items-center gap-[7px]"
            >
              <span
                class="size-2.5 rounded-[3px]"
                :style="{ background: RH_SERIES_COLOR[series.color] }"
                aria-hidden="true"
              />
              {{ series.label }} ·
              {{ stack.latest.values[index]!.toLocaleString("de-DE") }}
            </span>
            <span>{{
              t("overview.asOf", { date: formatShortDay(stack.latest.date) })
            }}</span>
          </div>
        </template>
      </RhChartCard>

      <RhChartCard
        title="Core Web Vitals"
        :subtitle="t('onpageOverview.goodShareSubtitle')"
        :link-to="problemPath(CWV_PROBLEM)"
        :link-label="t('onpageOverview.openPages')"
        :state="trendState"
        :empty-text="cwvLine ? null : t('notesPage.noDataSentence')"
      >
        <template #chart>
          <RhLineChart
            v-if="cwvLine"
            :start-date="cwvLine.startDate"
            :end-date="cwvLine.endDate"
            :series="[
              {
                key: 'cwvGood',
                name: t('overview.onpage.cwvGood'),
                color: 'blue',
                points: cwvLine.points,
              },
            ]"
            :marks="cwvMarks"
            axis="percent"
            unit=" %"
            :summary="
              t('onpageOverview.cwvSummary', {
                from: formatShortDay(cwvLine.startDate),
                to: formatShortDay(cwvLine.endDate),
              })
            "
          />
        </template>
        <template #table>
          <table class="rh-table">
            <thead>
              <tr>
                <th>{{ t("onpageOverview.metric") }}</th>
                <th class="text-right">{{ t("onpageOverview.good") }}</th>
                <th class="text-right">
                  {{ t("onpageOverview.needsImprovement") }}
                </th>
                <th class="text-right">{{ t("onpageOverview.poor") }}</th>
                <th class="text-right">p75</th>
                <th class="text-right">{{ t("onpageOverview.target") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="vital in vitals" :key="vital.name">
                <td>{{ vital.name }}</td>
                <td class="text-right">{{ vital.good }}</td>
                <td class="text-right">{{ vital.needsImprovement }}</td>
                <td class="text-right">{{ vital.poor }}</td>
                <td class="text-right">{{ vital.p75 }}</td>
                <td class="text-right">{{ vital.target }}</td>
              </tr>
            </tbody>
          </table>
          <table class="rh-table mt-4">
            <thead>
              <tr>
                <th>{{ t("overview.clicks.day") }}</th>
                <th class="text-right">{{ t("overview.onpage.cwvGood") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="day in cwvLine?.rows ?? []" :key="day.date">
                <td>{{ formatShortDay(day.date) }}</td>
                <td class="text-right">{{ percent(day.value) }}</td>
              </tr>
            </tbody>
          </table>
        </template>
        <!-- Today's state of the three vitals: shown in both views and also
             without a line, from two requests with states of their own. -->
        <template #footer>
          <p
            v-if="notesRequest.error.value && trendState === 'ready' && cwvLine"
            class="mt-3 text-[13px] text-fg-2"
          >
            {{ t("searchConsole.notesFailed") }}
          </p>
          <div class="mt-4 border-t border-line-soft pt-3.5">
            <h4 class="text-[13px] text-fg-2">
              {{ t("onpageOverview.currentByMetric") }}
            </h4>
            <dl class="mt-2 grid grid-cols-3 gap-3">
              <div v-for="vital in vitals" :key="vital.name" class="min-w-0">
                <dt class="text-[13px] text-fg-2">{{ vital.name }}</dt>
                <dd class="mt-0.5 text-sm font-medium text-fg">
                  {{ vital.share }}
                </dd>
                <dd class="text-[13px] text-fg-2">p75 {{ vital.p75 }}</dd>
                <!-- Without a line there is no table view for the counts. -->
                <dd
                  v-if="trendState === 'ready' && !cwvLine && vital.measured"
                  class="text-[12.5px] text-fg-2"
                >
                  {{
                    t("onpageOverview.counts", {
                      good: vital.good,
                      needsImprovement: vital.needsImprovement,
                      poor: vital.poor,
                    })
                  }}
                </dd>
              </div>
            </dl>
            <p v-if="cwvState !== 'ready'" class="mt-2 text-[13px] text-fg-2">
              {{ t("onpageOverview.shares") }}: {{ stateText(cwvState, t) }}
            </p>
            <p v-if="trendState !== 'ready'" class="mt-1 text-[13px] text-fg-2">
              p75: {{ stateText(trendState, t) }}
            </p>
          </div>
        </template>
      </RhChartCard>
    </div>

    <div class="mt-10 grid grid-cols-1 gap-x-14 gap-y-10 xl:grid-cols-2">
      <div class="min-w-0">
        <RhRowList
          :title="t('onpageOverview.problemsByType')"
          stacked="always"
          :subtitle="
            technicalPages && problems.length > 0
              ? problemSubtitle(technicalPages, t)
              : undefined
          "
          :link-to="problemPath(ANY_PROBLEM)"
          :link-label="t('onpageOverview.openPages')"
        >
          <p v-if="problemsNotice" class="py-3.5 text-sm text-fg-2">
            {{ problemsNotice }}
          </p>
          <template v-else>
            <RhRow
              v-for="type in problems"
              :key="type.key"
              :to="problemPath(type.key)"
              :primary="type.label"
              :secondary="type.secondary"
              :value="type.value"
              wrap
            >
              <template #meter>
                <RhMeter :pct="type.pct" color="orange" />
              </template>
            </RhRow>
          </template>
        </RhRowList>
        <p v-if="auditLine" class="mt-2 text-[13px] text-fg-2">
          <template v-if="auditLine.cuid">
            <NuxtLink :to="auditPath" class="rh-link">
              {{ auditLine.text }}
            </NuxtLink>
          </template>
          <template v-else>
            {{ auditLine.text }}
            <NuxtLink :to="auditPath" class="rh-link">
              {{ $t("audit.overviewLine.start") }}
            </NuxtLink>
          </template>
        </p>
      </div>

      <div class="min-w-0">
        <RhRowList
          title="Sitemaps"
          stacked="narrow"
          :subtitle="
            sitemapsState === 'ready'
              ? sitemapSubtitle(sitemapsRequest.data.value!.sitemaps.length, t)
              : undefined
          "
          :link-to="sitemapsPath"
          :link-label="t('onpageOverview.openSitemaps')"
        >
          <p v-if="sitemapsNotice" class="py-3.5 text-sm text-fg-2">
            {{ sitemapsNotice }}
          </p>
          <template v-else>
            <RhRow
              v-for="sitemap in sitemaps"
              :key="sitemap.cuid"
              :to="sitemapPath(sitemap)"
              :primary="sitemap.path"
              :secondary="sitemap.secondary"
              mono
              wrap
            >
              <template #chip>
                <RhChip :tone="sitemap.tone">{{ sitemap.chip }}</RhChip>
              </template>
            </RhRow>
          </template>
        </RhRowList>
        <p
          v-if="orphaned !== null"
          class="mt-2 text-[13px] leading-relaxed text-fg-2"
        >
          <NuxtLink :to="problemPath(SITEMAP_NOT_OK)" class="rh-link">
            {{
              t("onpageOverview.orphaned", {
                n: orphaned.toLocaleString("de-DE"),
              })
            }}
          </NuxtLink>
        </p>
      </div>
    </div>
    <div class="mt-10">
      <RhRowList
        :title="t('onpageOverview.latestEvents')"
        :subtitle="
          eventsState === 'ready' && eventsRequest.data.value!.counts.total > 0
            ? t('onpageOverview.eventsShown', {
                shown: latestEvents.length,
                total:
                  eventsRequest.data.value!.counts.total.toLocaleString(
                    'de-DE',
                  ),
              })
            : undefined
        "
        :link-to="eventsPath"
        :link-label="t('onpageOverview.allEvents')"
      >
        <p v-if="eventsNotice" class="py-3.5 text-sm text-fg-2">
          {{ eventsNotice }}
        </p>
        <ul v-else>
          <AppOnpageEventRow
            v-for="event in latestEvents"
            :key="event.id"
            :event="event"
            :project-id="projectId"
            :domain="domainName"
            compact
          />
        </ul>
      </RhRowList>
    </div>
  </div>
</template>
