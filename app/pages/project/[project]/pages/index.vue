<script setup lang="ts">
import type { CwvStatus, PageRow } from "~/composables/useProjectData";
import { projectPagePath } from "~/utils/project-page-paths";
import {
  displayUrl,
  formatInt,
  formatPct,
  formatPosition,
} from "~/utils/prototype-format";
import {
  normalizeHttpStatusFilter,
  pageMatchesHttpStatus,
} from "~/utils/project-page-status";
import type { HttpStatusFilter } from "~/utils/project-page-status";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_DEVICE_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const normalizedFilterQuery = computed(() =>
  projectPerformanceFiltersToQuery(performanceFilters.value),
);
const activeHttpStatusFilter = computed(() =>
  normalizeHttpStatusFilter(route.query.httpStatus),
);
const projectDataFilters = computed(() => ({
  ...normalizedFilterQuery.value,
  ...(activeHttpStatusFilter.value
    ? { httpStatus: activeHttpStatusFilter.value }
    : {}),
}));
const dimension = computed(() =>
  route.query.dimension === "device" || route.query.dimension === "country"
    ? route.query.dimension
    : "page",
);
const { pages, pagesSummary, performanceSummary } = await useProjectData(
  projectId,
  projectDataFilters,
);

const search = ref("");
const filtered = computed(() => {
  const normalizedSearch = search.value.trim().toLowerCase();

  return pages.value.filter((p) => {
    const matchesSearch =
      normalizedSearch.length === 0 ||
      `${p.title ?? ""} ${p.url}`.toLowerCase().includes(normalizedSearch);

    return (
      matchesSearch && pageMatchesHttpStatus(p, activeHttpStatusFilter.value)
    );
  });
});

const maxVisibleClicks = computed(() =>
  Math.max(...filtered.value.map((page) => page.clicks), 0),
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  {
    label:
      dimension.value === "device"
        ? "Geräte"
        : dimension.value === "country"
          ? "Länder"
          : "Seiten",
  },
]);

const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const performancePath = (path: string) =>
  localePath(`${path}?${filterQueryString.value}`);

const performanceTabsWithPagesActive = computed(() => [
  { label: "Übersicht", to: performancePath(`/project/${projectId}`) },
  {
    label: "Suchanfragen",
    to: performancePath(`/project/${projectId}/queries`),
  },
  {
    label: "Seiten",
    to: performancePath(`/project/${projectId}/pages`),
    active: dimension.value === "page",
  },
  {
    label: "Geräte",
    to: localePath(
      `/project/${projectId}/pages?${new URLSearchParams({
        ...normalizedFilterQuery.value,
        dimension: "device",
      }).toString()}`,
    ),
    active: dimension.value === "device",
  },
  {
    label: "Länder",
    to: localePath(
      `/project/${projectId}/pages?${new URLSearchParams({
        ...normalizedFilterQuery.value,
        dimension: "country",
      }).toString()}`,
    ),
    active: dimension.value === "country",
  },
]);

const updatePerformanceFilter = async (
  key: keyof ProjectPerformanceFilters,
  value: string,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      ...projectPerformanceFiltersToQuery({
        ...performanceFilters.value,
        [key]: value,
      }),
    },
  });
};

const updateHttpStatusFilter = async (value: HttpStatusFilter) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      httpStatus: activeHttpStatusFilter.value === value ? undefined : value,
    },
  });
};

const pagePath = (page: PageRow) =>
  localePath(projectPagePath(projectId, page));

const pageIndexByUrl = computed(
  () => new Map(pages.value.map((page, index) => [page.url, index])),
);

const stablePageIndex = (url: string) => pageIndexByUrl.value.get(url) ?? 0;

function cwvStatusForIndex(index: number): CwvStatus {
  return index % 7 === 0
    ? "poor"
    : index % 3 === 0
      ? "needs-improvement"
      : "good";
}

const cwvStatusForUrl = (url: string) =>
  cwvStatusForIndex(stablePageIndex(url));

const cwvStatusLabel = (status: CwvStatus) => {
  const labels = {
    good: "Gut",
    "needs-improvement": "Verbesserung nötig",
    poor: "Schlecht",
  };

  return labels[status];
};

const trendValue = (index: number) =>
  index % 5 === 0 ? -(index + 1) : index + 1;

const trendValueForUrl = (url: string) => trendValue(stablePageIndex(url));

const trendClass = (change: number) =>
  change >= 0 ? "text-success" : "text-destructive";

const formatTrend = (change: number) => `${change >= 0 ? "+" : ""}${change}`;

const pageTitle = (url: string, title?: string) => title ?? displayUrl(url);

const clickBarWidth = (clicks: number) =>
  maxVisibleClicks.value > 0
    ? `${Math.round((clicks / maxVisibleClicks.value) * 100)}%`
    : "0%";

const pagesExportPath = computed(
  () =>
    `/api/projects/${encodeURIComponent(projectId)}/pages?${new URLSearchParams(
      {
        ...normalizedFilterQuery.value,
        ...(activeHttpStatusFilter.value
          ? { httpStatus: activeHttpStatusFilter.value }
          : {}),
      },
    ).toString()}`,
);

const statusDistribution = computed(
  () => pagesSummary.value.httpStatusDistribution,
);

const httpStatusCardClass = (value: HttpStatusFilter) => [
  "block text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
  activeHttpStatusFilter.value === value
    ? "bg-primary/10 [&>div]:border-primary"
    : "hover:bg-secondary/40",
];
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="
        dimension === 'device'
          ? 'Geräte'
          : dimension === 'country'
            ? 'Länder'
            : 'Seiten'
      "
      :crumbs="crumbs"
    />
    <AppPrototypeTabs :tabs="performanceTabsWithPagesActive" />

    <section class="prototype-content space-y-4">
      <div
        class="grid grid-cols-4 gap-0 overflow-hidden rounded-md border border-border"
      >
        <AppMetricCard
          label="Klicks"
          :value="formatInt(performanceSummary.clicks)"
          :change="performanceSummary.clicksDelta"
          tone="success"
        />
        <AppMetricCard
          label="Impressionen"
          :value="formatInt(performanceSummary.impressions)"
          :change="performanceSummary.impressionsDelta"
          tone="success"
        />
        <AppMetricCard
          label="CTR"
          :value="formatPct(performanceSummary.ctr)"
          :change="performanceSummary.ctrDelta"
          tone="success"
        />
        <AppMetricCard
          label="Ø Position"
          :value="formatPosition(performanceSummary.position)"
          :change="performanceSummary.positionDelta"
          tone="success"
        />
      </div>

      <div
        class="grid grid-cols-2 gap-0 overflow-hidden rounded-md border border-border md:grid-cols-4 xl:grid-cols-7"
      >
        <AppMetricCard
          label="Seiten Top 10"
          :value="formatInt(pagesSummary.top10Pages)"
          tone="success"
        />
        <AppMetricCard
          label="Entdeckte Seiten"
          :value="formatInt(pagesSummary.totalDiscoveredPages)"
        />
        <button
          type="button"
          :class="httpStatusCardClass('2xx')"
          :aria-pressed="activeHttpStatusFilter === '2xx'"
          @click="updateHttpStatusFilter('2xx')"
        >
          <AppMetricCard
            label="HTTP 2xx"
            :value="formatInt(statusDistribution['2xx'])"
            tone="success"
          />
        </button>
        <button
          type="button"
          :class="httpStatusCardClass('3xx')"
          :aria-pressed="activeHttpStatusFilter === '3xx'"
          @click="updateHttpStatusFilter('3xx')"
        >
          <AppMetricCard
            label="HTTP 3xx"
            :value="formatInt(statusDistribution['3xx'])"
            tone="warning"
          />
        </button>
        <button
          type="button"
          :class="httpStatusCardClass('4xx')"
          :aria-pressed="activeHttpStatusFilter === '4xx'"
          @click="updateHttpStatusFilter('4xx')"
        >
          <AppMetricCard
            label="HTTP 4xx"
            :value="formatInt(statusDistribution['4xx'])"
            tone="danger"
          />
        </button>
        <button
          type="button"
          :class="httpStatusCardClass('5xx')"
          :aria-pressed="activeHttpStatusFilter === '5xx'"
          @click="updateHttpStatusFilter('5xx')"
        >
          <AppMetricCard
            label="HTTP 5xx"
            :value="formatInt(statusDistribution['5xx'])"
            tone="danger"
          />
        </button>
        <button
          type="button"
          :class="httpStatusCardClass('unknown')"
          :aria-pressed="activeHttpStatusFilter === 'unknown'"
          @click="updateHttpStatusFilter('unknown')"
        >
          <AppMetricCard
            label="Unbekannt"
            :value="formatInt(statusDistribution.unknown)"
            tone="warning"
          />
        </button>
      </div>

      <AppPrototypeToolbar>
        <template #filters>
          <AppPrototypeDateRangeFilter
            label="Zeitraum"
            :model-value="performanceFilters.period"
            :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
            @update:model-value="updatePerformanceFilter('period', $event)"
          />
          <AppPrototypeSelectFilter
            label="Gerät"
            :model-value="performanceFilters.device"
            :options="PROJECT_PERFORMANCE_DEVICE_OPTIONS"
            @update:model-value="updatePerformanceFilter('device', $event)"
          />
          <AppPrototypeSelectFilter
            label="Land"
            :model-value="performanceFilters.country"
            :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
            @update:model-value="updatePerformanceFilter('country', $event)"
          />
          <AppPrototypeSelectFilter
            label="Suchtyp"
            :model-value="performanceFilters.searchType"
            :options="PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS"
            @update:model-value="updatePerformanceFilter('searchType', $event)"
          />
          <div class="relative">
            <label for="page-search" class="sr-only"> Seite filtern </label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="page-search"
              v-model="search"
              type="search"
              placeholder="Seite filtern"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
        </template>

        <template #actions>
          <Button as="a" variant="outline" :href="pagesExportPath" download>
            Export
          </Button>
          <Button variant="outline" disabled>Spalten</Button>
        </template>
      </AppPrototypeToolbar>

      <div v-if="dimension !== 'page'" class="prototype-card p-6 text-sm">
        <p class="text-muted-foreground">
          {{
            dimension === "device"
              ? "Geräte-Daten sind im aktuellen GSC-Datenmodell noch nicht verfügbar."
              : "Länder-Daten werden über die Filter auf Suchanfragen und Seiten angewendet."
          }}
        </p>
      </div>

      <div v-else class="prototype-card overflow-hidden">
        <table class="w-full text-sm">
          <thead>
            <tr
              class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
            >
              <th class="px-4 py-2 text-left font-medium">Seite</th>
              <th class="px-4 py-2 text-right font-medium">Klicks</th>
              <th class="px-4 py-2 text-right font-medium">Impressionen</th>
              <th class="px-4 py-2 text-right font-medium">CTR</th>
              <th class="px-4 py-2 text-right font-medium">Ø Position</th>
              <th class="px-4 py-2 text-center font-medium">Core Web Vitals</th>
              <th class="px-4 py-2 text-right font-medium">Trend</th>
              <th class="px-4 py-2 text-right font-medium">Keywords</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="p in filtered"
              :key="p.url"
              class="border-b border-border transition-colors last:border-0 hover:bg-secondary/40"
            >
              <td class="max-w-xs font-mono text-[13px]">
                <NuxtLink
                  :to="pagePath(p)"
                  :title="p.url"
                  class="block px-4 py-2 transition-colors hover:text-primary"
                >
                  <span
                    class="block truncate font-sans text-[13px] text-foreground"
                  >
                    {{ pageTitle(p.url, p.title) }}
                  </span>
                  <span
                    class="block truncate text-[11px] text-muted-foreground"
                  >
                    {{ p.url }}
                  </span>
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="pagePath(p)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  <span class="block tabular-nums">{{
                    formatInt(p.clicks)
                  }}</span>
                  <span
                    class="mt-1 block h-1 min-w-[60px] overflow-hidden rounded-sm bg-border"
                  >
                    <span
                      class="block h-full rounded-sm bg-primary"
                      :style="{ width: clickBarWidth(p.clicks) }"
                    />
                  </span>
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="pagePath(p)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  {{ formatInt(p.impressions) }}
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="pagePath(p)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  {{ formatPct(p.ctr) }}
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="pagePath(p)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  {{ formatPosition(p.position) }}
                </NuxtLink>
              </td>
              <td class="text-center text-[13px]">
                <NuxtLink
                  :to="pagePath(p)"
                  class="block px-4 py-2"
                  :aria-label="`Core Web Vitals fuer ${displayUrl(p.url)}: ${cwvStatusLabel(cwvStatusForUrl(p.url))}`"
                >
                  <AppCwvBadge :status="cwvStatusForUrl(p.url)" />
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="pagePath(p)"
                  :class="[
                    'block px-4 py-2 transition-colors hover:text-primary',
                    trendClass(trendValueForUrl(p.url)),
                  ]"
                >
                  {{ formatTrend(trendValueForUrl(p.url)) }}
                </NuxtLink>
              </td>
              <td class="text-right text-[13px] font-medium">
                <NuxtLink
                  :to="pagePath(p)"
                  class="block px-4 py-2 text-primary"
                >
                  Kontext
                </NuxtLink>
              </td>
            </tr>
            <tr v-if="filtered.length === 0">
              <td
                colspan="8"
                class="px-4 py-6 text-center text-[13px] text-muted-foreground"
              >
                Keine Seiten gefunden. Verbinde die Google Search Console oder
                starte einen Sync.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
