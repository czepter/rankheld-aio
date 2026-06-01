<script setup lang="ts">
import { formatInt, formatPct, formatPosition } from "~/utils/prototype-format";

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const { queries, performanceSummary } = await useProjectData(projectId);

const search = ref("");

const filtered = computed(() =>
  search.value
    ? queries.value.filter((q) =>
        q.query.toLowerCase().includes(search.value.toLowerCase()),
      )
    : queries.value,
);

const maxVisibleClicks = computed(() =>
  Math.max(...filtered.value.map((query) => query.clicks), 0),
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Suchanfragen" },
]);

const performanceTabsWithQueriesActive = [
  { label: "Übersicht", to: localePath(`/project/${projectId}`) },
  {
    label: "Suchanfragen",
    to: localePath(`/project/${projectId}/queries`),
    active: true,
  },
  { label: "Seiten", to: localePath(`/project/${projectId}/pages`) },
  { label: "Geräte" },
  { label: "Länder" },
];

const keywordPath = (query: string) =>
  localePath(`/project/${projectId}/keywords/${encodeURIComponent(query)}`);

const trendClass = (change: number) =>
  change >= 0 ? "text-success" : "text-destructive";

const formatTrend = (change: number) => `${change >= 0 ? "+" : ""}${change}`;

const targetStatus = (index: number) =>
  index === 3 ? "Kannibalisierung" : "Kein Konflikt";

const targetStatusClass = (index: number) =>
  index === 3
    ? "text-warning bg-[rgba(251,191,36,0.1)] border-[rgba(251,191,36,0.25)]"
    : "text-success bg-[rgba(74,222,128,0.1)] border-[rgba(74,222,128,0.25)]";

const clickBarWidth = (clicks: number) =>
  maxVisibleClicks.value > 0
    ? `${Math.round((clicks / maxVisibleClicks.value) * 100)}%`
    : "0%";
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Suchanfragen" :crumbs="crumbs" />
    <AppPrototypeTabs :tabs="performanceTabsWithQueriesActive" />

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
            <label for="query-search" class="sr-only">
              Suchanfrage filtern
            </label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="query-search"
              v-model="search"
              type="search"
              placeholder="Suchanfrage filtern"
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
              <th class="px-4 py-2 text-left font-medium">Suchanfrage</th>
              <th class="px-4 py-2 text-right font-medium">Klicks</th>
              <th class="px-4 py-2 text-right font-medium">Impressionen</th>
              <th class="px-4 py-2 text-right font-medium">CTR</th>
              <th class="px-4 py-2 text-right font-medium">Ø Position</th>
              <th class="px-4 py-2 text-right font-medium">Trend</th>
              <th class="px-4 py-2 text-right font-medium">Ziel-Seite</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(q, index) in filtered"
              :key="q.query"
              class="border-b border-border transition-colors last:border-0 hover:bg-secondary/40"
            >
              <td class="max-w-xs font-mono text-[13px]">
                <NuxtLink
                  :to="keywordPath(q.query)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  {{ q.query }}
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="keywordPath(q.query)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  <span class="block tabular-nums">{{ formatInt(q.clicks) }}</span>
                  <span
                    class="mt-1 block h-[3px] min-w-12 overflow-hidden rounded-sm bg-border"
                  >
                    <span
                      class="block h-full rounded-sm bg-primary"
                      :style="{ width: clickBarWidth(q.clicks) }"
                    />
                  </span>
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="keywordPath(q.query)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  {{ formatInt(q.impressions) }}
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="keywordPath(q.query)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  {{ formatPct(q.ctr) }}
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="keywordPath(q.query)"
                  class="block px-4 py-2 text-foreground transition-colors hover:text-primary"
                >
                  {{ formatPosition(q.position) }}
                </NuxtLink>
              </td>
              <td class="text-right font-mono text-[13px]">
                <NuxtLink
                  :to="keywordPath(q.query)"
                  :class="[
                    'block px-4 py-2 transition-colors hover:text-primary',
                    trendClass(q.change),
                  ]"
                >
                  {{ formatTrend(q.change) }}
                </NuxtLink>
              </td>
              <td class="text-right text-[13px] font-medium">
                <NuxtLink
                  :to="keywordPath(q.query)"
                  class="block px-4 py-2"
                >
                  <span
                    :class="[
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium',
                      targetStatusClass(index),
                    ]"
                  >
                    {{ targetStatus(index) }}
                  </span>
                </NuxtLink>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
