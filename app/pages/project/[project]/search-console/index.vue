<script setup lang="ts">
import type {
  ProjectOverviewData,
  ProjectPageListItem,
} from "~/composables/useProjectData";
import { countryWithArticle } from "~/utils/country-article";
import {
  activeGscPeriod,
  gscPeriodRange,
  GSC_PERIODS,
  periodText,
  type GscPeriod,
} from "~/utils/gsc-period";
import { comparisonRange } from "~/utils/brand-split";
import { localeTag, percentSign } from "~/utils/locale-tag";
import { noteMarks, type OverviewNote } from "~/utils/overview-notes";
import {
  displayDomain,
  displayProjectRelativeUrl,
} from "~/utils/prototype-format";
import { projectPagePath } from "~/utils/project-page-paths";
import { formatAxisDay, formatShortDay } from "~/utils/rh-chart";
import {
  clicksPerDay,
  extraKpis,
  positionBars,
  searchConsoleStrip,
  topPageRows,
  type QueryInsights,
} from "~/utils/search-console-section";
import {
  combineStates,
  sectionState,
  type SectionState,
} from "~/utils/section-state";
import { bingReadOutcome, bingWeeksRange } from "~/utils/bing-section";
import {
  bingCrawlKpis,
  bingNoticeKey,
  bingStrip,
  combinedKpis,
  combinedTopPages,
  dailyClickPoints,
  listMode,
  bingAsTotals,
  summedClickPoints,
} from "~/utils/search-performance-view";
import type { BingOverviewResponse } from "~~/shared/types/bing";
import { withStrikingDistanceDefaultRange } from "~/utils/striking-distance-filters";
import {
  normalizeProjectPerformanceFilters,
  type ProjectPerformanceFilterQuery,
} from "~/utils/project-performance-filters";
import type {
  BrandRulesResponse,
  BrandSplitResponse,
  GscChangesResponse,
  GscCountriesResponse,
} from "~~/shared/types/gsc-brand";
import { canonicalBrandSpec } from "~~/shared/utils/brand-match";
import { countryName } from "~~/shared/utils/country-names";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Search Performance",
});

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const projectBase = `/project/${projectId}`;

/* ── Filters, all in the URL ───────────────────────────────────────────── */

// Without dates in the URL the page shows the last 28 days. searchType and
// device exist in the shared filter shape but nothing downstream reads them,
// so there is no control for them.
const filters = computed(() =>
  normalizeProjectPerformanceFilters(
    withStrikingDistanceDefaultRange(
      route.query as ProjectPerformanceFilterQuery,
    ),
  ),
);
const changesDimension = computed<"query" | "page">(() =>
  route.query.changes === "pages" ? "page" : "query",
);
/* Pages have no search query, so the brand filter does not apply to them. */
const brand = computed(() =>
  changesDimension.value === "query" &&
  (route.query.brand === "branded" || route.query.brand === "non_branded")
    ? route.query.brand
    : "all",
);

const requestFilters = computed(() => ({
  country: filters.value.country,
  startDate: filters.value.startDate,
  endDate: filters.value.endDate,
  compare: filters.value.compare,
}));
const filterQueryString = computed(() =>
  new URLSearchParams(requestFilters.value).toString(),
);
const changesQueryString = computed(
  () =>
    `dimension=${changesDimension.value}&${filterQueryString.value}&brand=${brand.value}`,
);
const previousQueryString = computed(() =>
  new URLSearchParams({
    ...requestFilters.value,
    ...comparisonRange(filters.value, filters.value.compare),
  }).toString(),
);

/* ── Bing: asked only when the source includes it ──────────────────────── */

const {
  source,
  available: bingAvailable,
  includeGoogle,
  includeBing,
  needsReconnect,
  status: bingConnection,
} = useSearchPerformanceSource(projectId);

/* The country filter makes Bing answer "excluded"; the brand filter only
   shapes Google's lists, so it is not sent. */
const {
  data: bingData,
  status: bingRequest,
  error: bingError,
} = useBingSection<BingOverviewResponse>(
  projectId,
  "overview",
  filterQueryString,
  includeBing,
);
const bingOutcome = computed(() =>
  bingData.value ? bingReadOutcome(bingData.value) : null,
);
const bingLoading = computed(
  () =>
    includeBing.value &&
    !bingError.value &&
    (bingRequest.value === "pending" || !bingData.value),
);
/* While Bing loads, the chosen source keeps its blocks (with dashes). */
const view = computed(() =>
  listMode({
    /* A project with a Bing site only has no Google figures to draw. */
    includeGoogle:
      includeGoogle.value && (connected.value || !bingAvailable.value),
    includeBing: includeBing.value,
    bingUsable: bingOutcome.value
      ? bingOutcome.value.usable
      : bingLoading.value,
    bingOutcome: bingOutcome.value,
  }),
);
const bingNotice = computed(() =>
  bingNoticeKey({
    includeBing: includeBing.value,
    requestFailed: !!bingError.value,
    outcome: bingOutcome.value,
  }),
);
const bingOverview = computed(() =>
  bingData.value?.connected && bingOutcome.value?.usable
    ? bingData.value
    : null,
);
const bingState = computed<SectionState>(() =>
  bingError.value ? "failed" : bingLoading.value ? "loading" : "ready",
);
const bingWeeksText = computed(() => {
  if (view.value === "google" || !bingOverview.value) return null;
  const range = bingWeeksRange(bingOverview.value.weeks, locale.value);
  return range
    ? t("searchPerformance.bingWeeks", range)
    : t("searchPerformance.bingMissing");
});
const bingEmpty = computed(
  () => bingOverview.value !== null && bingOverview.value.trend.length === 0,
);

type FilterChange = Partial<{
  country: string;
  brand: string;
  period: string;
  compare: string;
  changes: string;
}>;

function change({ period, ...next }: FilterChange) {
  const range = period ? gscPeriodRange(period as GscPeriod) : {};
  void router.replace({ query: { ...route.query, ...next, ...range } });
}

const changeDimension = (value: string) =>
  change(
    value === "page"
      ? { changes: "pages", brand: undefined }
      : { changes: undefined },
  );

const period = computed(() => activeGscPeriod(filters.value));
const periodOptions = computed(() =>
  GSC_PERIODS.map((value) => ({ value, label: t(`gscPeriod.${value}`) })),
);
/* A phone has room for three. */
const shortPeriodOptions = computed(() => periodOptions.value.slice(0, 3));
const compareOptions = computed(() => [
  { value: "previous", label: t("gscPeriod.previous") },
  { value: "year", label: t("gscPeriod.year") },
]);

/* Without an id this loads the project list only, which the sidebar shares. */
const { projects } = await useProjectData();
const project = computed(
  () => projects.value.find((item) => item.id === projectId) ?? null,
);

if (!project.value) {
  throw createError({ statusCode: 404, message: "Project not found" });
}

useHead({
  title: () =>
    `${t("nav.groups.searchConsole")} – ${project.value?.name ?? ""}`,
});

const domainName = computed(() => displayDomain(project.value?.domain ?? ""));

/* ── Data ──────────────────────────────────────────────────────────────── */

const [
  freshnessRequest,
  overviewRequest,
  pagesRequest,
  insightsRequest,
  notesRequest,
  changesRequest,
  splitRequest,
  previousSplitRequest,
  countriesRequest,
  brandRequest,
] = await Promise.all([
  useProjectDataFreshness(projectId),
  useSectionResource<ProjectOverviewData>(
    projectId,
    "overview",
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
    computed(() => `${filterQueryString.value}&brand=${brand.value}`),
  ),
  useSectionResource<{ annotations: OverviewNote[] }>(projectId, "annotations"),
  useSectionResource<GscChangesResponse>(
    projectId,
    "search-console/changes",
    changesQueryString,
  ),
  useSectionResource<BrandSplitResponse>(
    projectId,
    "search-console/brand-split",
    filterQueryString,
  ),
  useSectionResource<BrandSplitResponse>(
    projectId,
    "search-console/brand-split",
    previousQueryString,
  ),
  useSectionResource<GscCountriesResponse>(
    projectId,
    "search-console/countries",
    computed(
      () =>
        `startDate=${filters.value.startDate}&endDate=${filters.value.endDate}`,
    ),
  ),
  useSectionResource<BrandRulesResponse>(projectId, "brand-rules"),
]);

/* False only once the request has said so: its default claims no gap. */
const connected = computed(() => freshnessRequest.data.value.gscConnected);

const overviewState = computed(() =>
  sectionState(overviewRequest.status.value, overviewRequest.data.value),
);
const pagesState = computed(() =>
  sectionState(pagesRequest.status.value, pagesRequest.data.value),
);
const insightsState = computed(() =>
  sectionState(insightsRequest.status.value, insightsRequest.data.value),
);
const changesState = computed(() =>
  sectionState(changesRequest.status.value, changesRequest.data.value),
);

/* Each is the answer, or null while its block says loading or failed. */
const overview = computed(() =>
  overviewState.value === "ready" ? overviewRequest.data.value : null,
);
const insights = computed(() =>
  insightsState.value === "ready" ? insightsRequest.data.value : null,
);
const changes = computed(() =>
  changesState.value === "ready" ? changesRequest.data.value : null,
);

/* A selected country without a single day of data gets its own answer. */
const emptyCountry = computed(
  () => filters.value.country !== "all" && overview.value?.trend.length === 0,
);

/* ── Filter bar ────────────────────────────────────────────────────────── */

const language = computed(() => (locale.value === "en" ? "en" : "de"));
const countryOptions = computed(() => {
  const listed = (countriesRequest.data.value?.countries ?? []).map(
    (entry) => ({ value: entry.code, label: entry.name[language.value] }),
  );
  const selected = filters.value.country;
  /* A country from the URL without data stays selectable. */
  if (selected !== "all" && !listed.some((item) => item.value === selected)) {
    listed.push({
      value: selected,
      label: countryName(selected, language.value),
    });
  }
  return [{ value: "all", label: t("chances.allCountries") }, ...listed];
});

/* Only an answer may say that the brand name is missing. */
const brandMissing = computed(
  () => brandRequest.data.value?.hasBrandTerms === false,
);
const brandOptions = computed(() => {
  const locked = changesDimension.value === "page";
  const disabled = locked || !brandRequest.data.value?.hasBrandTerms;
  const title = locked ? t("searchConsole.brandLocked") : undefined;
  return [
    { value: "all", label: t("searchConsole.brand.all") },
    {
      value: "branded",
      label: t("searchConsole.brand.branded"),
      disabled,
      title,
    },
    {
      value: "non_branded",
      label: t("searchConsole.brand.nonBranded"),
      disabled,
      title,
    },
  ];
});
const brandSpec = computed(() => {
  const answer = brandRequest.data.value;
  return answer?.hasBrandTerms
    ? canonicalBrandSpec({ terms: answer.terms, rules: answer.rules })
    : null;
});

const description = computed(() =>
  emptyCountry.value
    ? undefined
    : t("chances.windows", {
        current: periodText(filters.value, locale.value),
        previous: periodText(
          comparisonRange(filters.value, filters.value.compare),
          locale.value,
        ),
      }),
);

const countryTitle = computed(() =>
  countryWithArticle(
    filters.value.country,
    countryName(filters.value.country, language.value),
    language.value,
  ),
);

/* ── KPI strips ────────────────────────────────────────────────────────── */

const kpis = computed(() =>
  searchConsoleStrip(
    t,
    overviewState.value,
    overview.value,
    filters.value,
    locale.value,
  ),
);

const extras = computed(() =>
  overview.value
    ? extraKpis(t, overview.value, filters.value, locale.value)
    : [],
);

/* Bing alone: its own strip, then its crawl tiles. */
const bingKpis = computed(() =>
  bingStrip(t, bingState.value, bingOverview.value, locale.value),
);
const crawlKpis = computed(() =>
  bingOverview.value ? bingCrawlKpis(t, bingOverview.value, locale.value) : [],
);
/* Both: clicks and impressions as sums (both are daily totals), the rates and
   positions once per source. Until Bing has answered the Google strip stands. */
const combined = computed(() =>
  overview.value && bingOverview.value
    ? combinedKpis(
        t,
        overview.value,
        bingAsTotals(bingOverview.value),
        locale.value,
        !bingEmpty.value,
      )
    : null,
);

/* ── Brand split, or the unsplit clicks while there is none ────────────── */

const split = computed(() => {
  const answer = splitRequest.data.value;
  return splitRequest.status.value !== "pending" && answer?.status === "ready"
    ? answer
    : null;
});
const rebuilding = computed(
  () => splitRequest.data.value?.status === "rebuilding",
);

const trend = computed(() => overview.value?.trend ?? []);
const clickPoints = computed(() => clicksPerDay(trend.value, filters.value));
const marks = computed(() =>
  noteMarks(notesRequest.data.value?.annotations ?? [], [filters.value]),
);
const clickRows = computed(() =>
  [...trend.value].sort((a, b) => b.date.localeCompare(a.date)),
);

/* The daily clicks of each source, and their sum on the days both have. */
const bingClickPoints = computed(() =>
  dailyClickPoints(bingOverview.value?.trend ?? [], filters.value),
);
const showSum = ref(false);
const chartSeries = computed(() => {
  if (view.value === "bing") {
    return [
      {
        key: "bing",
        name: t("searchPerformance.source.bing"),
        color: "orange" as const,
        points: bingClickPoints.value,
      },
    ];
  }
  if (view.value === "all" && bingOverview.value) {
    return [
      {
        key: "google",
        name: t("searchPerformance.source.google"),
        color: "blue" as const,
        points: clickPoints.value,
      },
      {
        key: "bing",
        name: t("searchPerformance.source.bing"),
        color: "orange" as const,
        points: bingClickPoints.value,
      },
      ...(showSum.value
        ? [
            {
              key: "sum",
              name: t("bing.kpi.sum"),
              color: "grey" as const,
              points: summedClickPoints(
                clickPoints.value,
                bingClickPoints.value,
              ),
            },
          ]
        : []),
    ];
  }
  return [
    {
      key: "clicks",
      name: t("searchConsole.kpi.clicks"),
      color: "blue" as const,
      points: clickPoints.value,
    },
  ];
});
/* Day by day, newest first: Google's clicks, Bing's clicks, or both. */
const dayRows = computed(() => {
  const google = new Map(trend.value.map((row) => [row.date, row.clicks]));
  const bing = new Map(
    (bingOverview.value?.trend ?? []).map((row) => [row.date, row.clicks]),
  );
  return [...new Set([...google.keys(), ...bing.keys()])]
    .sort((a, b) => b.localeCompare(a))
    .map((date) => ({
      date,
      google: google.get(date) ?? null,
      bing: bing.get(date) ?? null,
    }));
});
/* Google's chart state, or Bing's, or the two together. */
const chartState = computed<SectionState>(() =>
  view.value === "bing"
    ? bingState.value
    : view.value === "all"
      ? combineStates(overviewState.value, bingState.value)
      : overviewState.value,
);
const chartEmpty = computed(() => {
  if (view.value === "bing") {
    return bingEmpty.value ? t("searchConsole.noData") : null;
  }
  return trend.value.length === 0 ? t("searchConsole.noData") : null;
});

const tag = computed(() => localeTag(locale.value));
const count = (value: number) => value.toLocaleString(tag.value);

/** For the ratios (0 to 1) of the overview and query-insights answers. */
const percent = (ratio: number) =>
  `${(ratio * 100).toLocaleString(tag.value, { maximumFractionDigits: 1 })}${percentSign(locale.value)}`;

const decimal = (value: number) =>
  value.toLocaleString(tag.value, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

/* ── Lists ─────────────────────────────────────────────────────────────── */

/** What a block says instead of its content while it is not ready. */
const stateNotice = (state: Exclude<SectionState, "ready">) =>
  t(state === "failed" ? "searchConsole.loadFailed" : "searchConsole.loading");

const bars = computed(() => {
  const rows = positionBars(
    t,
    insights.value?.positionBuckets ?? [],
    locale.value,
  );
  const largest = Math.max(0, ...rows.map((row) => row.values[0]!));
  return rows.map((row) => ({
    key: row.key,
    label: row.label,
    text: row.text,
    value: count(row.values[0]!),
    pct: largest > 0 ? (row.values[0]! / largest) * 100 : 0,
  }));
});
const barsNotice = computed(() => {
  if (insightsState.value !== "ready") return stateNotice(insightsState.value);
  return insights.value!.totalQueries === 0 ? t("searchConsole.noData") : null;
});

const longDay = (isoDay: string) =>
  new Intl.DateTimeFormat(tag.value, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${isoDay}T00:00:00Z`));
/* Named only when the server's 90-day limit cut the period. */
const barsSubtitle = computed(() => {
  const from = insights.value?.scannedFrom;
  return from && from > filters.value.startDate
    ? t("searchConsole.dataFrom", { date: longDay(from) })
    : undefined;
});

const topPages = computed(() =>
  pagesState.value === "ready"
    ? topPageRows(
        pagesRequest.data.value!.pages,
        domainName.value,
        t,
        locale.value,
      )
    : [],
);
const pagesNotice = computed(() => {
  if (pagesState.value !== "ready") return stateNotice(pagesState.value);
  return topPages.value.length === 0 ? t("searchConsole.noData") : null;
});

/* Google's top pages with Bing's clicks beside them. */
const combinedPages = computed(() =>
  pagesState.value === "ready" && bingOverview.value
    ? combinedTopPages(
        topPages.value,
        bingOverview.value.topPages,
        locale.value,
      )
    : topPages.value.map((page) => ({ ...page, bingValue: "—" })),
);
/* Bing alone: the weekly top lists. */
const bingTopQueries = computed(() =>
  (bingOverview.value?.topQueries ?? []).slice(0, 5).map((row) => ({
    key: row.id,
    primary: row.query,
    secondary: t("searchConsole.positionOf", {
      position: row.position === null ? "—" : decimal(row.position),
    }),
    value: count(row.clicks),
  })),
);
const bingTopPages = computed(() =>
  (bingOverview.value?.topPages ?? []).slice(0, 5).map((row) => ({
    key: row.id,
    primary: displayProjectRelativeUrl(row.url, domainName.value),
    secondary: t("searchConsole.positionOf", {
      position: row.position === null ? "—" : decimal(row.position),
    }),
    value: count(row.clicks),
    to: row.pageId ? pagePath({ id: row.pageId, url: row.url }) : undefined,
  })),
);
const bingListNotice = computed(() => {
  if (bingState.value !== "ready") return stateNotice(bingState.value);
  return bingOverview.value && bingOverview.value.weeks.from === null
    ? t("searchPerformance.bingMissing")
    : null;
});
const bingWeeklySubtitle = computed(
  () =>
    bingWeeksText.value ??
    `${t("searchPerformance.source.bing")}, ${t("bing.weekly")}`,
);

const opportunities = computed(() => insights.value?.opportunities ?? []);
const opportunitiesNotice = computed(() => {
  if (insightsState.value !== "ready") return stateNotice(insightsState.value);
  return opportunities.value.length === 0 ? t("searchConsole.noChances") : null;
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
const viewPath = (view: string) => `${queriesPath.value}&view=${view}`;
const queryPath = (row: { id: string; query: string }) =>
  withFilters(projectKeywordQueryPath(projectId, row));
const pagePath = (page: { id: string; url: string }) =>
  withFilters(projectPagePath(projectId, page));
/* A row's key is the query text or the page URL. */
const changePath = (row: { id: string | null; key: string }) => {
  if (!row.id) return null;
  return changesDimension.value === "query"
    ? queryPath({ id: row.id, query: row.key })
    : pagePath({ id: row.id, url: row.key });
};

// Country, comparison and brand only, never the dates: the chances have their
// own window.
const chancesPath = computed(() =>
  localePath(
    `${projectBase}/search-console/opportunities?${new URLSearchParams({
      country: filters.value.country,
      compare: filters.value.compare,
      ...(brand.value === "all" ? {} : { brand: brand.value }),
    })}`,
  ),
);
const brandPath = computed(() => localePath(`${projectBase}/settings/brand`));
</script>

<template>
  <div class="px-4 pt-5 pb-14 md:px-[34px] md:pt-[30px]">
    <RhPageHeader
      :title="$t('nav.groups.searchConsole')"
      :description="description"
    >
      <template #actions>
        <RhSegmented
          class="max-md:!hidden"
          :model-value="period"
          :options="periodOptions"
          :label="$t('gscPeriod.label')"
          @update:model-value="change({ period: $event })"
        />
        <div class="max-md:hidden">
          <AppFilterSelect
            :label="$t('gscPeriod.compare')"
            :model-value="filters.compare"
            :options="compareOptions"
            @update:model-value="change({ compare: $event })"
          />
        </div>
      </template>
    </RhPageHeader>

    <RhCard v-if="!connected" class="mt-[30px] text-sm text-fg-2">
      {{ $t("searchConsole.notConnected") }}
      <NuxtLink
        :to="localePath(`${projectBase}/settings/search-console`)"
        class="rh-link"
      >
        {{ $t("searchConsole.connect") }}
      </NuxtLink>
    </RhCard>

    <template v-if="connected || bingAvailable">
      <AppBingReauthNotice
        v-if="needsReconnect"
        class="mt-4 md:mt-[30px]"
        :project-id="projectId"
        :since="bingConnection?.reauthRequiredAt ?? null"
      />
      <div
        class="flex flex-wrap items-center gap-2"
        :class="needsReconnect ? 'mt-4' : 'mt-4 md:mt-[30px]'"
      >
        <AppSourceSwitch v-model="source" :available="bingAvailable" />
        <div
          v-if="view !== 'bing'"
          class="flex flex-wrap items-center gap-x-2 gap-y-1 max-md:w-full"
        >
          <span class="text-[13.5px] text-fg-3 max-md:sr-only">{{
            $t("searchConsole.brand.label")
          }}</span>
          <RhSegmented
            class="max-md:flex max-md:w-full max-md:[&>button]:flex-1 max-md:[&>button]:justify-center"
            :model-value="brand"
            :options="brandOptions"
            :label="$t('searchConsole.brand.label')"
            @update:model-value="
              change({ brand: $event === 'all' ? undefined : $event })
            "
          />
          <span v-if="brandMissing" class="text-[13.5px] text-fg-2">
            {{ $t("searchConsole.brandMissing") }}
            <NuxtLink :to="brandPath" class="rh-link">{{
              $t("searchConsole.brandAdd")
            }}</NuxtLink>
          </span>
        </div>
        <div class="flex min-w-0 items-center gap-2 max-md:flex-1">
          <AppFilterSelect
            :label="$t('chances.country')"
            :model-value="filters.country"
            :options="countryOptions"
            @update:model-value="change({ country: $event })"
          />
        </div>
        <span v-if="bingNotice" class="text-[13.5px] text-fg-2">
          {{ $t(bingNotice) }}
        </span>
        <RhSegmented
          class="md:!hidden"
          :model-value="period"
          :options="shortPeriodOptions"
          :label="$t('gscPeriod.label')"
          @update:model-value="change({ period: $event })"
        />
        <NuxtLink
          v-if="!brandMissing"
          :to="brandPath"
          class="rh-link ml-auto text-[13.5px] max-md:hidden"
        >
          {{ $t("searchConsole.editBrandRules") }}
        </NuxtLink>
      </div>

      <RhCard v-if="emptyCountry" class="mt-[15px] py-10">
        <h2 class="text-[15px] font-medium text-fg">
          {{ $t("searchConsole.noCountryData", { country: countryTitle }) }}
        </h2>
        <p class="mt-2 text-sm text-fg-2">
          {{ $t("searchConsole.noCountryDataText") }}
        </p>
        <button
          type="button"
          class="mt-4 h-[30px] cursor-pointer rounded-md bg-raised px-3 text-[13.5px] font-medium text-fg hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
          @click="change({ country: 'all' })"
        >
          {{ $t("searchConsole.showAllCountries") }}
        </button>
      </RhCard>

      <template v-else>
        <RhKpiStrip
          v-if="view === 'google' || (view === 'all' && !combined)"
          class="mt-[15px]"
          :kpis="kpis"
        />
        <RhKpiStrip
          v-else-if="view === 'bing'"
          class="mt-[15px]"
          :kpis="bingKpis"
        />
        <RhKpiStrip v-else class="mt-[15px]" :columns="4">
          <template v-for="kpi in combined" :key="kpi.key">
            <RhKpi
              v-if="kpi.kind === 'sum'"
              :label="kpi.label"
              :value="kpi.value"
              :change="kpi.change"
              :tone="kpi.tone"
            >
              <template #note>
                <span class="text-blue-ink">{{
                  $t("searchPerformance.source.google")
                }}</span>
                {{ kpi.google }} ·
                <span class="text-orange">{{
                  $t("searchPerformance.source.bing")
                }}</span>
                {{ kpi.bing }}
              </template>
            </RhKpi>
            <AppSearchPerformanceDuoKpi
              v-else
              :label="kpi.label"
              :google="kpi.google"
              :bing="kpi.bing"
              :bing-note="
                kpi.key === 'position' ? $t('bing.weekly') : undefined
              "
            />
          </template>
        </RhKpiStrip>
        <template v-if="view !== 'bing'">
          <div v-if="view === 'all' && extras.length > 0" class="mt-[14px]">
            <RhChip>{{ $t("searchPerformance.source.google") }}</RhChip>
          </div>
          <RhKpiStrip
            v-if="extras.length > 0"
            :class="view === 'all' ? 'mt-1.5' : 'mt-[14px]'"
            :kpis="extras"
            :columns="7"
            compact
          />
        </template>
        <template v-if="view !== 'google' && crawlKpis.length > 0">
          <div class="mt-[14px]">
            <RhChip>{{ $t("searchPerformance.source.bing") }}</RhChip>
          </div>
          <RhKpiStrip class="mt-1.5" :kpis="crawlKpis" :columns="4" compact />
        </template>

        <div class="mt-[22px]">
          <AppBrandSplitCard
            v-if="split && view === 'google'"
            :split="split"
            :previous="previousSplitRequest.data.value"
            :start-date="filters.startDate"
            :end-date="filters.endDate"
            :brand="brand"
            :marks="marks"
          />
          <RhChartCard
            v-else
            :title="$t('searchConsole.clicksPerDay')"
            :subtitle="
              rebuilding && view === 'google'
                ? $t('searchConsole.split.rebuilding')
                : undefined
            "
            :state="chartState"
            :empty-text="chartEmpty"
            :chart-label="$t('searchConsole.chartView')"
            :table-label="$t('searchConsole.tableView')"
            :table-region-label="
              t('searchConsole.asTable', {
                title: t('searchConsole.clicksPerDay'),
              })
            "
            :loading-text="$t('searchConsole.loading')"
            :failed-text="$t('searchConsole.loadFailed')"
          >
            <template #chart>
              <RhLineChart
                :start-date="filters.startDate"
                :end-date="filters.endDate"
                :series="chartSeries"
                :marks="marks"
                axis="count"
                :locale="locale"
                :summary="
                  t('searchConsole.clicksRange', {
                    from: formatAxisDay(filters.startDate, locale),
                    to: formatAxisDay(filters.endDate, locale),
                  })
                "
              />
            </template>
            <template #table>
              <table v-if="view !== 'google'" class="rh-table">
                <thead>
                  <tr>
                    <th>{{ $t("searchConsole.split.day") }}</th>
                    <th v-if="view === 'all'" class="text-right">
                      {{ $t("searchPerformance.source.google") }}
                    </th>
                    <th class="text-right">
                      {{ $t("searchPerformance.source.bing") }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in dayRows" :key="row.date">
                    <td>{{ formatShortDay(row.date, locale) }}</td>
                    <td v-if="view === 'all'" class="text-right">
                      {{ row.google === null ? "—" : count(row.google) }}
                    </td>
                    <td class="text-right">
                      {{ row.bing === null ? "—" : count(row.bing) }}
                    </td>
                  </tr>
                </tbody>
              </table>
              <table v-else class="rh-table">
                <thead>
                  <tr>
                    <th>{{ $t("searchConsole.split.day") }}</th>
                    <th class="text-right">
                      {{ $t("searchConsole.kpi.clicks") }}
                    </th>
                    <th class="text-right">
                      {{ $t("searchConsole.kpi.impressions") }}
                    </th>
                    <th class="text-right">
                      {{ $t("searchConsole.kpi.ctr") }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in clickRows" :key="row.date">
                    <td>{{ formatShortDay(row.date, locale) }}</td>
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
              <label
                v-if="view === 'all' && bingOverview"
                class="mt-3.5 flex items-center gap-2.5 text-[13.5px] text-fg-2"
              >
                <Switch v-model="showSum" />
                {{ $t("bing.kpi.sum") }}
              </label>
            </template>
          </RhChartCard>
          <p
            v-if="notesRequest.error.value && overviewState === 'ready'"
            class="mt-3 text-[13px] text-fg-2"
          >
            {{ $t("searchConsole.notesFailed") }}
          </p>
        </div>
      </template>

      <AppSearchConsoleChanges
        v-if="view !== 'bing'"
        class="mt-10"
        :data="changes"
        :state="changesState"
        :dimension="changesDimension"
        :compare="filters.compare"
        :empty-country="emptyCountry"
        :domain="domainName"
        :brand-spec="brandSpec"
        :link-for="changePath"
        :source-chip="
          view === 'all' ? $t('searchPerformance.source.google') : null
        "
        @dimension="changeDimension"
      />

      <template v-if="!emptyCountry">
        <div class="mt-10 grid grid-cols-1 gap-x-14 gap-y-10 xl:grid-cols-2">
          <RhRowList
            v-if="view === 'bing'"
            :title="$t('bing.queries.top')"
            :subtitle="bingWeeklySubtitle"
          >
            <p v-if="bingListNotice" class="py-3.5 text-sm text-fg-2">
              {{ bingListNotice }}
            </p>
            <p
              v-else-if="bingTopQueries.length === 0"
              class="py-3.5 text-sm text-fg-2"
            >
              {{ $t("bing.queries.empty") }}
            </p>
            <template v-else>
              <RhRow
                v-for="row in bingTopQueries"
                :key="row.key"
                :primary="row.primary"
                :secondary="row.secondary"
                :value="row.value"
              />
            </template>
          </RhRowList>
          <RhRowList
            v-else
            :title="$t('searchConsole.clicksByPosition')"
            :subtitle="barsSubtitle"
            :link-to="queriesPath"
            :link-label="$t('searchConsole.openQueries')"
            class="[&>div:last-child]:divide-y-0"
          >
            <template v-if="view === 'all'" #actions>
              <RhChip>{{ $t("searchPerformance.source.google") }}</RhChip>
            </template>
            <p v-if="barsNotice" class="py-3.5 text-sm text-fg-2">
              {{ barsNotice }}
            </p>
            <template v-else>
              <NuxtLink
                v-for="bar in bars"
                :key="bar.key"
                :to="viewPath(bar.key)"
                :aria-label="bar.text"
                class="group flex items-center gap-4 py-[7px] text-sm text-fg no-underline"
              >
                <span
                  class="w-[62px] shrink-0 group-hover:underline group-hover:underline-offset-[3px]"
                  >{{ bar.label }}</span
                >
                <span
                  class="h-3.5 min-w-0 flex-1 overflow-hidden rounded-full bg-track"
                  aria-hidden="true"
                >
                  <span
                    v-if="bar.pct > 0"
                    class="block h-full min-w-1.5 rounded-full bg-blue"
                    :style="{ width: `${bar.pct}%` }"
                  />
                </span>
                <span class="w-14 shrink-0 text-right tabular-nums">{{
                  bar.value
                }}</span>
              </NuxtLink>
            </template>
          </RhRowList>

          <RhRowList
            v-if="view === 'bing'"
            :title="$t('searchConsole.topPages')"
            :subtitle="bingWeeklySubtitle"
            :link-to="pagesPath"
            :link-label="$t('searchConsole.openPages')"
          >
            <p v-if="bingListNotice" class="py-3.5 text-sm text-fg-2">
              {{ bingListNotice }}
            </p>
            <p
              v-else-if="bingTopPages.length === 0"
              class="py-3.5 text-sm text-fg-2"
            >
              {{ $t("bing.pages.empty") }}
            </p>
            <template v-else>
              <RhRow
                v-for="row in bingTopPages"
                :key="row.key"
                :to="row.to"
                :primary="row.primary"
                :secondary="row.secondary"
                :value="row.value"
                mono
                wrap
              />
            </template>
          </RhRowList>
          <RhRowList
            v-else-if="view === 'all'"
            :title="$t('searchConsole.topPages')"
            :subtitle="bingWeeksText ?? undefined"
            :link-to="pagesPath"
            :link-label="$t('searchConsole.openPages')"
          >
            <p v-if="pagesNotice" class="py-3.5 text-sm text-fg-2">
              {{ pagesNotice }}
            </p>
            <template v-else>
              <div
                class="flex justify-end gap-4 py-1.5 text-[13px]"
                aria-hidden="true"
              >
                <span class="w-16 text-right text-blue-ink">{{
                  $t("searchPerformance.source.google")
                }}</span>
                <span class="w-16 text-right text-orange">{{
                  $t("searchPerformance.source.bing")
                }}</span>
              </div>
              <RhRow
                v-for="page in combinedPages"
                :key="page.id"
                :to="pagePath(page)"
                :primary="page.path"
                :secondary="page.secondary"
                mono
                wrap
              >
                <template #chip>
                  <span
                    class="w-16 text-right text-[15px] text-fg"
                    :aria-label="`${$t('searchPerformance.source.google')} ${page.value}`"
                    >{{ page.value }}</span
                  >
                  <span
                    class="w-16 text-right text-[15px] text-fg"
                    :aria-label="`${$t('searchPerformance.source.bing')} ${page.bingValue}`"
                    >{{ page.bingValue }}</span
                  >
                </template>
              </RhRow>
            </template>
          </RhRowList>
          <RhRowList
            v-else
            :title="$t('searchConsole.topPages')"
            :link-to="pagesPath"
            :link-label="$t('searchConsole.openPages')"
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
                :value="page.value"
                mono
                wrap
              >
                <template #meter><RhMeter :pct="page.pct" /></template>
              </RhRow>
            </template>
          </RhRowList>
        </div>

        <RhCard v-if="view !== 'bing'" class="mt-10 min-w-0">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h3
              class="flex items-center gap-2.5 text-[17px] font-medium text-fg"
            >
              {{ $t("searchConsole.chances") }}
              <RhChip v-if="view === 'all'">{{
                $t("searchPerformance.source.google")
              }}</RhChip>
            </h3>
            <NuxtLink :to="chancesPath" class="rh-link text-[14.5px]">
              {{ $t("searchConsole.allChances") }}
            </NuxtLink>
          </div>
          <p v-if="opportunitiesNotice" class="mt-[22px] text-sm text-fg-2">
            {{ opportunitiesNotice }}
          </p>
          <div
            v-else
            class="mt-3.5 overflow-x-auto"
            role="region"
            :aria-label="
              t('searchConsole.asTable', { title: t('searchConsole.chances') })
            "
            tabindex="0"
          >
            <table class="rh-table">
              <thead>
                <tr>
                  <th>{{ $t("searchConsole.query") }}</th>
                  <th class="text-right">
                    {{ $t("searchConsole.kpi.impressions") }}
                  </th>
                  <th class="text-right">{{ $t("searchConsole.kpi.ctr") }}</th>
                  <th class="text-right">
                    {{ $t("searchConsole.bucketCtr") }}
                  </th>
                  <th class="text-right">{{ $t("searchConsole.position") }}</th>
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
    </template>
  </div>
</template>
