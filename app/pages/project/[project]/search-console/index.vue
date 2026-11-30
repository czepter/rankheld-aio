<script setup lang="ts">
import type {
  ProjectOverviewData,
  ProjectPageListItem,
  QueryRow,
} from "~/composables/useProjectData";
import { toIsoDay } from "~/utils/iso-day";
import { noteMarks, type OverviewNote } from "~/utils/overview-notes";
import { displayDomain } from "~/utils/prototype-format";
import { projectPagePath } from "~/utils/project-page-paths";
import { formatShortDay } from "~/utils/rh-chart";
import {
  basisLine,
  clicksPerDay,
  EMPTY_PERIOD,
  extraRows,
  lossRows,
  positionBars,
  positionComparisonAvailable,
  rangeLabel,
  searchConsoleStrip,
  topPageRows,
  type QueryInsights,
} from "~/utils/search-console-section";
import { combineStates, sectionState, stateText } from "~/utils/section-state";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  DEFAULT_PROJECT_PERFORMANCE_FILTERS,
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Search Console",
});

const route = useRoute();
const { t } = useI18n();
const router = useRouter();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const projectBase = `/project/${projectId}`;

// Zeitraum and Land only. searchType and device exist in the shared filter
// shape but nothing downstream reads them — the GSC tables are dimensioned by
// country, not by device or search type — so rendering them as controls would
// be a switch that does nothing.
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
  });

  return {
    country: query.country,
    startDate: query.startDate,
    endDate: query.endDate,
    compare: query.compare,
  };
};

const normalizedFilterQuery = computed(() => visibleFilterQuery({}));
const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

// The striking-distance view gets country and comparison only, never the
// dates: it has its own 28-day default, and handing it this page's 3-month
// range would make that default unreachable from here.
const strikingDistanceQueryString = computed(() =>
  new URLSearchParams({
    country: normalizedFilterQuery.value.country,
    compare: normalizedFilterQuery.value.compare,
  }).toString(),
);

const updateFilters = (filters: Partial<ProjectPerformanceFilters>) =>
  router.replace({ query: visibleFilterQuery(filters) });

/* Without an id this loads the project list only, which the sidebar shares. */
const { projects } = await useProjectData();
const project = computed(
  () => projects.value.find((item) => item.id === projectId) ?? null,
);

if (!project.value) {
  throw createError({ statusCode: 404, message: "Project not found" });
}

useHead({ title: () => `Search Console – ${project.value?.name ?? ""}` });

const domainName = computed(() => displayDomain(project.value?.domain ?? ""));

/* ── Data ──────────────────────────────────────────────────────────────── */

const [
  freshnessRequest,
  overviewRequest,
  queriesRequest,
  pagesRequest,
  insightsRequest,
  notesRequest,
] = await Promise.all([
  useProjectDataFreshness(projectId),
  useSectionResource<ProjectOverviewData>(
    projectId,
    "overview",
    filterQueryString,
  ),
  useSectionResource<{ queries: QueryRow[] }>(
    projectId,
    "queries",
    filterQueryString,
  ),
  useSectionResource<{ pages: ProjectPageListItem[] }>(
    projectId,
    "pages",
    filterQueryString,
  ),
  useSectionResource<QueryInsights>(
    projectId,
    "query-insights",
    filterQueryString,
  ),
  useSectionResource<{ annotations: OverviewNote[] }>(projectId, "annotations"),
]);

/* False only once the request has said so: its default claims no gap. */
const connected = computed(() => freshnessRequest.data.value.gscConnected);

const overviewState = computed(() =>
  sectionState(overviewRequest.status.value, overviewRequest.data.value),
);
const queriesState = computed(() =>
  sectionState(queriesRequest.status.value, queriesRequest.data.value),
);
const pagesState = computed(() =>
  sectionState(pagesRequest.status.value, pagesRequest.data.value),
);
const insightsState = computed(() =>
  sectionState(insightsRequest.status.value, insightsRequest.data.value),
);
/* The losses also depend on the newest data day. */
const lossState = computed(() =>
  combineStates(
    queriesState.value,
    sectionState(freshnessRequest.status.value, freshnessRequest.data.value),
  ),
);

/* Each is the answer, or null while its block says loading or failed. */
const overview = computed(() =>
  overviewState.value === "ready" ? overviewRequest.data.value : null,
);
const insights = computed(() =>
  insightsState.value === "ready" ? insightsRequest.data.value : null,
);

/* ── KPI strip ─────────────────────────────────────────────────────────── */

const kpis = computed(() =>
  searchConsoleStrip(
    t,
    overviewState.value,
    overview.value,
    performanceFilters.value,
  ),
);

const basis = computed(() =>
  basisLine(kpis.value, performanceFilters.value.compare),
);

/* ── Charts ────────────────────────────────────────────────────────────── */

const trend = computed(() => overview.value?.trend ?? []);

const clickPoints = computed(() =>
  clicksPerDay(trend.value, performanceFilters.value),
);

const marks = computed(() =>
  noteMarks(notesRequest.data.value?.annotations ?? [], [
    performanceFilters.value,
  ]),
);

const clickRows = computed(() =>
  [...trend.value].sort((a, b) => b.date.localeCompare(a.date)),
);

const bars = computed(() =>
  positionBars(insights.value?.positionBuckets ?? []),
);

const longDay = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

/** "Daten ab 01.09.2026": how far back the server's scan reached. */
const scannedFromLabel = computed(() => {
  const from = insights.value?.scannedFrom;
  return from
    ? `Daten ab ${longDay.format(new Date(`${from}T00:00:00Z`))}`
    : "";
});

/* The chart names the day only when the 90-day cap cut the window. */
const bucketsSubtitle = computed(() => {
  const base = "Wie viel jede Positionsstufe beiträgt";
  const capped =
    insights.value &&
    insights.value.scannedFrom > performanceFilters.value.startDate;
  return capped ? `${base} · ${scannedFromLabel.value}` : base;
});

const bucketLabel = (key: string) =>
  bars.value.find((bar) => bar.key === key)?.label ?? key;

const count = (value: number) => value.toLocaleString("de-DE");

/** For the ratios (0 to 1) of the overview and query-insights answers. */
const percent = (ratio: number) =>
  `${(ratio * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;

const decimal = (value: number) =>
  value.toLocaleString("de-DE", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

/* ── Lists ─────────────────────────────────────────────────────────────── */

const comparisonPossible = computed(() =>
  positionComparisonAvailable(
    performanceFilters.value,
    freshnessRequest.data.value.gscDataThrough,
    toIsoDay(new Date()),
  ),
);

const losses = computed(() =>
  lossState.value === "ready" && comparisonPossible.value
    ? lossRows(t, queriesRequest.data.value!.queries)
    : [],
);

const lossNotice = computed(() => {
  if (lossState.value !== "ready") return stateText(lossState.value);
  if (!comparisonPossible.value) {
    return "Für diesen Zeitraum ist kein 7-Tage-Vergleich möglich.";
  }
  return losses.value.length === 0
    ? "Keine Positionsverluste bei Suchanfragen mit Klicks."
    : null;
});

const topPages = computed(() =>
  pagesState.value === "ready"
    ? topPageRows(pagesRequest.data.value!.pages, domainName.value)
    : [],
);

const pagesNotice = computed(() => {
  if (pagesState.value !== "ready") return stateText(pagesState.value);
  return topPages.value.length === 0
    ? "Keine Seiten mit Klicks in diesem Zeitraum."
    : null;
});

const extras = computed(() =>
  overview.value
    ? extraRows(overview.value, performanceFilters.value.compare)
    : [],
);

const extrasNotice = computed(() => {
  if (overviewState.value !== "ready") return stateText(overviewState.value);
  return extras.value.length === 0 ? EMPTY_PERIOD : null;
});

const opportunities = computed(() => insights.value?.opportunities ?? []);

const opportunitiesNotice = computed(() => {
  if (insightsState.value !== "ready") return stateText(insightsState.value);
  return opportunities.value.length === 0
    ? "Keine Suchanfrage bleibt hinter ihrem Rang zurück."
    : null;
});

/* ── Links: each carries the page's current filter ─────────────────────── */

const withFilters = (path: string) =>
  localePath(`${path}?${filterQueryString.value}`);

const pagesPath = computed(() =>
  withFilters(`${projectBase}/search-console/pages`),
);
const queriesPath = computed(() =>
  withFilters(`${projectBase}/search-console/queries`),
);
const queryPath = (row: { id: string; query: string }) =>
  withFilters(projectKeywordQueryPath(projectId, row));
const pagePath = (page: { id: string; url: string }) =>
  withFilters(projectPagePath(projectId, page));
const strikingDistancePath = computed(() =>
  localePath(
    `${projectBase}/search-console/opportunities?${strikingDistanceQueryString.value}`,
  ),
);
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader
      title="Search Console"
      description="Wie Google deine Seiten in der Suche zeigt und wo Klicks verloren gehen."
    >
      <template #actions>
        <AppPrototypeDateRangeFilter
          label="Zeitraum"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
        <AppPrototypeSelectFilter
          label="Land"
          :model-value="performanceFilters.country"
          :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
          @update:model-value="updateFilters({ country: $event })"
        />
      </template>
    </RhPageHeader>

    <RhCard v-if="!connected" class="mt-[30px] text-sm text-fg-2">
      Search Console nicht verbunden.
      <NuxtLink
        :to="localePath(`${projectBase}/settings/syncs`)"
        class="rh-link"
      >
        Verbinden
      </NuxtLink>
    </RhCard>

    <template v-else>
      <RhKpiStrip class="mt-[30px]" :kpis="kpis" />
      <p v-if="basis" class="mt-2.5 text-[13px] text-fg-2">{{ basis }}</p>

      <h2 class="mt-10 mb-4 text-[17px] font-medium text-fg-2">
        Aufschlüsselung
      </h2>
      <div class="grid grid-cols-1 gap-[22px] xl:grid-cols-2">
        <RhChartCard
          title="Klicks pro Tag"
          subtitle="Pro Tag im gewählten Zeitraum"
          :link-to="pagesPath"
          link-label="Seiten öffnen"
          :state="overviewState"
          :empty-text="
            trend.length === 0 ? 'Keine Klickdaten in diesem Zeitraum.' : null
          "
        >
          <template #chart>
            <RhLineChart
              :start-date="performanceFilters.startDate"
              :end-date="performanceFilters.endDate"
              :series="[
                {
                  key: 'clicks',
                  name: 'Klicks',
                  color: 'blue',
                  points: clickPoints,
                },
              ]"
              :marks="marks"
              axis="count"
              :summary="`Klicks pro Tag ${rangeLabel(performanceFilters)}`"
            />
          </template>
          <template #table>
            <table class="rh-table">
              <thead>
                <tr>
                  <th>Tag</th>
                  <th class="text-right">Klicks</th>
                  <th class="text-right">Impressionen</th>
                  <th class="text-right">CTR</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in clickRows" :key="row.date">
                  <td>{{ formatShortDay(row.date) }}</td>
                  <td class="text-right">{{ count(row.clicks) }}</td>
                  <td class="text-right">{{ count(row.impressions) }}</td>
                  <td class="text-right">
                    {{ row.impressions > 0 ? percent(row.ctr) : "—" }}
                  </td>
                </tr>
              </tbody>
            </table>
          </template>
          <template #footer>
            <p
              v-if="
                notesRequest.error.value &&
                overviewState === 'ready' &&
                trend.length > 0
              "
              class="mt-3 text-[13px] text-fg-2"
            >
              Die Notizen konnten nicht geladen werden.
            </p>
          </template>
        </RhChartCard>

        <RhChartCard
          title="Klicks nach Position"
          :subtitle="bucketsSubtitle"
          :link-to="queriesPath"
          link-label="Suchanfragen öffnen"
          :state="insightsState"
          :empty-text="
            insights && insights.totalQueries === 0
              ? 'Keine Suchanfragen im ausgewählten Zeitraum.'
              : null
          "
        >
          <template #chart>
            <RhStackedBarChart
              :categories="bars"
              :series="[{ key: 'clicks', color: 'blue' }]"
              summary="Klicks je Positionsstufe"
            />
          </template>
          <template #table>
            <table class="rh-table">
              <thead>
                <tr>
                  <th>Positionsstufe</th>
                  <th class="text-right">Suchanfragen</th>
                  <th class="text-right">Klicks</th>
                  <th class="text-right">Impressionen</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="bucket in insights?.positionBuckets ?? []"
                  :key="bucket.bucket"
                >
                  <td>{{ bucketLabel(bucket.bucket) }}</td>
                  <td class="text-right">{{ count(bucket.queries) }}</td>
                  <td class="text-right">{{ count(bucket.clicks) }}</td>
                  <td class="text-right">{{ count(bucket.impressions) }}</td>
                </tr>
              </tbody>
            </table>
          </template>
        </RhChartCard>
      </div>

      <div class="mt-10 grid grid-cols-1 gap-x-14 gap-y-10 xl:grid-cols-2">
        <RhRowList
          title="Wo Klicks verloren gehen"
          subtitle="Größte Positionsverluste bei Suchanfragen mit Klicks · letzte 7 Tage gegenüber den 7 davor"
          stacked="always"
          :link-to="queriesPath"
          link-label="Alle Suchanfragen"
        >
          <p v-if="lossNotice" class="py-3.5 text-sm text-fg-2">
            {{ lossNotice }}
          </p>
          <template v-else>
            <RhRow
              v-for="row in losses"
              :key="row.id"
              :to="queryPath(row)"
              :primary="row.query"
              :secondary="row.secondary"
              :value="row.value"
              :tone="row.tone"
              wrap
            />
          </template>
        </RhRowList>

        <RhRowList
          title="Top-Seiten"
          subtitle="nach Klicks"
          stacked="narrow"
          :link-to="pagesPath"
          link-label="Seiten öffnen"
        >
          <p v-if="pagesNotice" class="py-3.5 text-sm text-fg-2">
            {{ pagesNotice }}
          </p>
          <template v-else>
            <RhRow
              v-for="page in topPages"
              :key="page.id"
              :to="pagePath(page)"
              :primary="page.path"
              :secondary="page.secondary"
              mono
              wrap
            >
              <template #meter><RhMeter :pct="page.pct" /></template>
            </RhRow>
          </template>
        </RhRowList>
      </div>

      <RhRowList
        class="mt-10"
        title="Weitere Kennzahlen"
        subtitle="aus der Search Console"
        stacked="narrow"
      >
        <p v-if="extrasNotice" class="py-3.5 text-sm text-fg-2">
          {{ extrasNotice }}
        </p>
        <template v-else>
          <RhRow
            v-for="row in extras"
            :key="row.key"
            :primary="row.label"
            :secondary="row.secondary"
            :value="row.value"
            wrap
          />
        </template>
      </RhRowList>

      <RhCard class="mt-10 min-w-0">
        <div class="flex flex-wrap items-start gap-x-4 gap-y-2">
          <div class="min-w-0 grow basis-52">
            <h3 class="text-[15px] font-medium text-fg">
              Chancen: viele Impressionen, schwache CTR
            </h3>
            <p class="mt-1.5 text-sm text-fg-2">
              gemessen gegen den Rang-Durchschnitt<template
                v-if="scannedFromLabel"
              >
                · {{ scannedFromLabel }}</template
              >
            </p>
          </div>
          <NuxtLink
            :to="strikingDistancePath"
            class="rh-link text-[14.5px] !whitespace-normal"
          >
            {{ $t("opportunities.linkFromOverview") }}
          </NuxtLink>
        </div>
        <p v-if="opportunitiesNotice" class="mt-[22px] text-sm text-fg-2">
          {{ opportunitiesNotice }}
        </p>
        <div
          v-else
          class="mt-3.5 overflow-x-auto"
          role="region"
          aria-label="Chancen als Tabelle"
          tabindex="0"
        >
          <table class="rh-table">
            <thead>
              <tr>
                <th>Suchanfrage</th>
                <th class="text-right">Impressionen</th>
                <th class="text-right">CTR</th>
                <th class="text-right">Ø CTR im Rang</th>
                <th class="text-right">Position</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in opportunities" :key="row.query">
                <td>
                  <!-- Without a keyword_queries row there is no detail page. -->
                  <NuxtLink
                    v-if="row.id"
                    :to="queryPath({ id: row.id, query: row.query })"
                    class="rh-link"
                  >
                    {{ row.query }}
                  </NuxtLink>
                  <template v-else>{{ row.query }}</template>
                </td>
                <td class="text-right">{{ count(row.impressions) }}</td>
                <td class="text-right">{{ percent(row.ctr) }}</td>
                <td class="text-right">{{ percent(row.bucketCtr) }}</td>
                <td class="text-right">{{ decimal(row.position) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </RhCard>
    </template>
  </div>
</template>
