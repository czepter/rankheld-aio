<script setup lang="ts">
import { useAnalyticsAccess } from "~/composables/useAnalyticsAccess";
import {
  activeGscPeriod,
  gscPeriodRange,
  periodText,
  stampText,
  type GscPeriod,
} from "~/utils/gsc-period";
import { displayDomain } from "~/utils/prototype-format";
import { sectionState } from "~/utils/section-state";
import {
  normalizeProjectPerformanceFilters,
  type ProjectPerformanceFilterQuery,
} from "~/utils/project-performance-filters";
import { withStrikingDistanceDefaultRange } from "~/utils/striking-distance-filters";
import type {
  BrandRulesResponse,
  GscCountriesResponse,
} from "~~/shared/types/gsc-brand";
import type { StrikingDistanceResponse } from "~~/shared/types/striking-distance";
import { SERP_KEYWORD_SORTS } from "~~/shared/utils/serp-keyword-score";
import { countryName } from "~~/shared/utils/country-names";
import {
  STRIKING_DISTANCE_SORTS,
  type StrikingDistanceSort,
} from "~~/shared/utils/striking-distance";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.dashboard.strikingDistance",
});

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const projectId = route.params.project as string;

/* Without an id this loads the project list only, which the sidebar shares. */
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
const domain = computed(() => displayDomain(project.value?.domain ?? ""));

useHead({ title: () => t("opportunities.title") });

/* The pages tab lives on a connected source: without one and without the
   right to connect there is nothing on it. */
const analytics = useAnalyticsAccess(projectId);
const hasPagesTab = computed(
  () => analytics.canConnect.value || analytics.connected.value,
);

const tab = computed(() =>
  route.query.tab === "seiten" && hasPagesTab.value
    ? "pages"
    : route.query.tab === "serp"
      ? "serp"
      : "queries",
);

/* ── Filters of the queries tab, all in the URL ──────────────────────── */

// Without dates in the URL the view shows the last 28 days, not the 3 months
// of the shared filter.
const filters = computed(() =>
  normalizeProjectPerformanceFilters(
    withStrikingDistanceDefaultRange(
      route.query as ProjectPerformanceFilterQuery,
    ),
  ),
);
const brand = computed(() =>
  route.query.brand === "branded" || route.query.brand === "non_branded"
    ? route.query.brand
    : "all",
);
const sort = computed<StrikingDistanceSort>(
  () =>
    STRIKING_DISTANCE_SORTS.find((value) => value === route.query.sort) ??
    STRIKING_DISTANCE_SORTS[0],
);

const requestFilters = computed(() => ({
  country: filters.value.country,
  startDate: filters.value.startDate,
  endDate: filters.value.endDate,
  compare: filters.value.compare,
  brand: brand.value,
}));
const filterQuery = computed(() =>
  new URLSearchParams(requestFilters.value).toString(),
);
const listQuery = computed(() => `${filterQuery.value}&sort=${sort.value}`);

type FilterChange = Partial<{
  sort: string;
  country: string;
  brand: string;
  period: string;
  compare: string;
}>;

function change({ period, ...next }: FilterChange) {
  const range = period ? gscPeriodRange(period as GscPeriod) : {};
  void router.replace({
    query: { ...route.query, ...next, ...range },
  });
}

const period = computed(() => activeGscPeriod(filters.value));
/* The list evaluates at most 90 days, so there is no 12-month choice. */
const periodOptions = computed(() =>
  (["7d", "28d", "3m"] as const).map((value) => ({
    value,
    label: t(`gscPeriod.${value}`),
  })),
);
const compareOptions = computed(() => [
  { value: "previous", label: t("gscPeriod.previous") },
  { value: "year", label: t("gscPeriod.year") },
]);

/* ── Data ────────────────────────────────────────────────────────────── */

const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const api = `/api/projects/${encodeURIComponent(projectId)}`;

/* The pages tab has its own request; this one waits until it is looked at. */
const { data, status, refresh } = await useAsyncData(
  computed(
    () =>
      `striking-distance:${projectId}:${tab.value === "queries" ? listQuery.value : "idle"}`,
  ),
  () =>
    tab.value === "queries"
      ? $fetch<StrikingDistanceResponse>(
          `${api}/search-console/opportunities?${listQuery.value}&limit=50&offset=0`,
          { headers },
        )
      : Promise.resolve(null),
  { default: () => null },
);

const state = computed(() => sectionState(status.value, data.value));

const [countriesRequest, brandRequest] = await Promise.all([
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
const hasBrandTerms = computed(
  () => brandRequest.data.value?.hasBrandTerms ?? false,
);

/* ── Header ──────────────────────────────────────────────────────────── */

const serpMeasured = ref<string | null>(null);

const description = computed(() => {
  if (tab.value === "serp") {
    return serpMeasured.value
      ? t("chances.serp.lastMeasured", {
          date: stampText(serpMeasured.value, locale.value).split(",")[0],
        })
      : undefined;
  }
  if (tab.value !== "queries") return undefined;
  const { window, comparisonWindow } = data.value ?? {};
  if (!window || !comparisonWindow) return undefined;
  return t("chances.windows", {
    current: periodText(window, locale.value),
    previous: periodText(comparisonWindow, locale.value),
  });
});

const search = ref("");
const pageSearch = ref("");
const mapping = ref("");

const queryExport = computed(() => ({
  ...requestFilters.value,
  ...(search.value.trim() ? { search: search.value.trim() } : {}),
}));
const serpSearch = ref("");
const serpLocation = ref("");
const serpGroup = ref("");
const serpSort = ref<string>(SERP_KEYWORD_SORTS[0]);
const serpExport = computed(() => ({
  ...(serpLocation.value ? { location: Number(serpLocation.value) } : {}),
  ...(serpGroup.value ? { group: serpGroup.value } : {}),
  ...(serpSearch.value.trim() ? { search: serpSearch.value.trim() } : {}),
}));
const pageExport = computed(() => ({
  valueMissing: mapping.value === "missing",
  ...(pageSearch.value.trim() ? { search: pageSearch.value.trim() } : {}),
}));

const tabs = computed(() => [
  { key: "queries", label: t("chances.tabs.queries"), tab: undefined },
  { key: "serp", label: t("chances.tabs.serp"), tab: "serp" },
  ...(hasPagesTab.value
    ? [{ key: "pages", label: t("chances.tabs.pages"), tab: "seiten" }]
    : []),
]);
</script>

<template>
  <div class="px-4 pt-6 pb-14 md:px-[34px] md:pt-[30px]">
    <RhPageHeader :title="t('opportunities.title')" :description="description">
      <template #actions>
        <div v-if="tab === 'queries'" class="hidden items-start gap-2 md:flex">
          <RhSegmented
            :model-value="period"
            :options="periodOptions"
            :label="t('gscPeriod.label')"
            @update:model-value="change({ period: $event })"
          />
          <AppFilterSelect
            :label="t('gscPeriod.compare')"
            :options="compareOptions"
            :model-value="filters.compare"
            @update:model-value="change({ compare: $event })"
          />
          <RhExportMenu
            :project-id="projectId"
            table="striking-distance"
            :filters="queryExport"
            :sort="{ key: sort, direction: 'desc' }"
          />
        </div>
        <div v-else-if="tab === 'serp'" class="hidden md:block">
          <RhExportMenu
            :project-id="projectId"
            table="serp-keywords"
            :filters="serpExport"
            :sort="{ key: serpSort, direction: 'desc' }"
          />
        </div>
        <div v-else class="hidden md:block">
          <RhExportMenu
            :project-id="projectId"
            table="page-opportunities"
            :filters="pageExport"
          />
        </div>
      </template>
    </RhPageHeader>

    <nav
      class="mt-6 flex gap-1 border-b border-line-soft"
      :aria-label="t('chances.tabs.label')"
    >
      <NuxtLink
        v-for="entry in tabs"
        :key="entry.key"
        :to="{ path: route.path, query: { ...route.query, tab: entry.tab } }"
        class="-mb-px border-b-2 px-3.5 py-2.5 text-sm no-underline"
        :class="
          tab === entry.key
            ? 'border-fg font-medium text-fg'
            : 'border-transparent text-fg-2 hover:text-fg'
        "
        :aria-current="tab === entry.key ? 'page' : undefined"
      >
        {{ entry.label }}
      </NuxtLink>
    </nav>

    <div class="mt-4">
      <AppChancesQueries
        v-if="tab === 'queries'"
        v-model:search="search"
        :project-id="projectId"
        :domain="domain"
        :data="data"
        :state="state"
        :list-query="listQuery"
        :filter-query="filterQuery"
        :sort="sort"
        :country="filters.country"
        :brand="brand"
        :has-brand-terms="hasBrandTerms"
        :country-options="countryOptions"
        :period-options="periodOptions"
        :period="period"
        @filter="change"
        @retry="refresh()"
        @tracked="refresh()"
      />
      <AppChancesSerp
        v-else-if="tab === 'serp'"
        v-model:search="serpSearch"
        v-model:location="serpLocation"
        v-model:group="serpGroup"
        v-model:sort="serpSort"
        :project-id="projectId"
        :domain="domain"
        @measured="serpMeasured = $event"
      />
      <AppChancesPages
        v-else
        v-model:search="pageSearch"
        v-model:mapping="mapping"
        :project-id="projectId"
        :domain="domain"
      />
    </div>
  </div>
</template>
