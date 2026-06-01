<script setup lang="ts">
import type { CwvStatus } from "~/composables/useProjectData";
import {
  displayUrl,
  formatInt,
  formatPct,
  formatPosition,
} from "~/utils/prototype-format";

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const { pages, performanceSummary } = await useProjectData(projectId);

const search = ref("");
const filtered = computed(() =>
  search.value
    ? pages.value.filter((p) =>
        `${p.title ?? ""} ${p.url}`
          .toLowerCase()
          .includes(search.value.toLowerCase()),
      )
    : pages.value,
);

const maxVisibleClicks = computed(() =>
  Math.max(...filtered.value.map((page) => page.clicks), 0),
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Seiten" },
]);

const performanceTabsWithPagesActive = [
  { label: "Übersicht", to: localePath(`/project/${projectId}`) },
  { label: "Suchanfragen", to: localePath(`/project/${projectId}/queries`) },
  {
    label: "Seiten",
    to: localePath(`/project/${projectId}/pages`),
    active: true,
  },
  {
    label: "Geräte",
    to: localePath(`/project/${projectId}/pages?dimension=device`),
  },
  {
    label: "Länder",
    to: localePath(`/project/${projectId}/pages?dimension=country`),
  },
];

const pagePath = (url: string) =>
  localePath(`/project/${projectId}/pages/${encodeURIComponent(url)}`);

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
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Seiten" :crumbs="crumbs" />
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

      <AppPrototypeToolbar>
        <template #filters>
          <Button variant="outline" size="sm" class="text-xs">
            Zeitraum: Letzte 3 Monate
          </Button>
          <Button variant="outline" size="sm" class="text-xs">
            Gerät: Alle Geräte
          </Button>
          <Button variant="outline" size="sm" class="text-xs">
            Land: Alle Länder
          </Button>
          <Button variant="outline" size="sm" class="text-xs">
            Suchtyp: Web
          </Button>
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
          <Button variant="outline">Export</Button>
          <Button variant="outline">Spalten</Button>
        </template>
      </AppPrototypeToolbar>

      <div class="prototype-card overflow-hidden">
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
                  :to="pagePath(p.url)"
                  :title="p.url"
                  class="block px-4 py-2 transition-colors hover:text-primary"
                >
                  <span class="block truncate font-sans text-[13px] text-foreground">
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
                  :to="pagePath(p.url)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  <span class="block tabular-nums">{{ formatInt(p.clicks) }}</span>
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
                  :to="pagePath(p.url)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  {{ formatInt(p.impressions) }}
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="pagePath(p.url)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  {{ formatPct(p.ctr) }}
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="pagePath(p.url)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  {{ formatPosition(p.position) }}
                </NuxtLink>
              </td>
              <td class="text-center text-[13px]">
                <NuxtLink
                  :to="pagePath(p.url)"
                  class="block px-4 py-2"
                  :aria-label="`Core Web Vitals fuer ${displayUrl(p.url)}: ${cwvStatusLabel(cwvStatusForUrl(p.url))}`"
                >
                  <AppCwvBadge :status="cwvStatusForUrl(p.url)" />
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="pagePath(p.url)"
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
                  :to="pagePath(p.url)"
                  class="block px-4 py-2 text-primary"
                >
                  Kontext
                </NuxtLink>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
