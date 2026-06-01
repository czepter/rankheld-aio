<script setup lang="ts">
import type { PageRow, QueryRow } from "~/composables/useProjectData";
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
const queryParam = decodeURIComponent(route.params.query as string);

const { queries } = await useProjectData(projectId);

const keyword = computed(
  () => queries.value.find((q) => q.query === queryParam) ?? null,
);

const title = computed(() =>
  keyword.value ? `"${keyword.value.query}"` : `"${queryParam}"`,
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Suchanfragen", to: localePath(`/project/${projectId}/queries`) },
  { label: queryParam },
]);

const backPath = computed(() => localePath(`/project/${projectId}/queries`));

const rankedPages = computed(() => [] as PageRow[]);

const relatedQueries = computed(() => [] as QueryRow[]);

const pageCoverage = computed(() => ({
  pages: "—",
  bestPosition: "—",
  top3: "—",
  top10: "—",
}));

const pagePath = (url: string) =>
  localePath(`/project/${projectId}/pages/${encodeURIComponent(url)}`);

const keywordPath = (query: string) =>
  localePath(`/project/${projectId}/keywords/${encodeURIComponent(query)}`);

const formatTrend = (change: number) => `${change >= 0 ? "+" : ""}${change}`;
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="title" :crumbs="crumbs" />

    <section class="prototype-content space-y-4">
      <div class="flex items-center justify-between gap-3">
        <NuxtLink
          :to="backPath"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-primary"
        >
          <Icon name="lucide:arrow-left" class="size-3.5" aria-hidden="true" />
          Zurück
        </NuxtLink>
        <span class="text-xs text-muted-foreground">
          Zeitraum: Letzte 90 Tage
        </span>
      </div>

      <template v-if="keyword">
        <div
          class="grid gap-0 overflow-hidden rounded-md border border-border sm:grid-cols-2 xl:grid-cols-4"
        >
          <AppMetricCard label="Klicks" :value="formatInt(keyword.clicks)" />
          <AppMetricCard
            label="Impressions"
            :value="formatInt(keyword.impressions)"
          />
          <AppMetricCard label="CTR" :value="formatPct(keyword.ctr)" />
          <AppMetricCard
            label="Position"
            :value="formatPosition(keyword.position)"
            :change="formatTrend(keyword.change)"
            :tone="keyword.change >= 0 ? 'danger' : 'success'"
          />
          <AppMetricCard label="Seiten" :value="pageCoverage.pages" />
          <AppMetricCard label="Beste Pos." :value="pageCoverage.bestPosition" />
          <AppMetricCard label="Top 3 Seiten" :value="pageCoverage.top3" />
          <AppMetricCard label="Top 10 Seiten" :value="pageCoverage.top10" />
        </div>

        <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div class="space-y-4">
            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Klicks — 90 Tage</h2>
                <span class="text-xs text-muted-foreground">Websuche</span>
              </div>
              <div class="p-6 text-sm text-muted-foreground">
                Keine query-spezifischen Verlaufsdaten verfügbar.
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">
                  Seiten, die für diese Suchanfrage ranken
                </h2>
                <span class="text-xs text-muted-foreground">
                  {{ formatInt(rankedPages.length) }} Seiten
                </span>
              </div>
              <div class="overflow-x-auto">
                <table class="prototype-table w-full min-w-[760px]">
                  <thead>
                    <tr>
                      <th>Seite</th>
                      <th class="text-right">Klicks</th>
                      <th class="text-right">Impressions</th>
                      <th class="text-right">CTR</th>
                      <th class="text-right">Pos.</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="pageRow in rankedPages"
                      :key="pageRow.url"
                      class="transition-colors hover:bg-secondary/40"
                    >
                      <td class="max-w-xs font-mono">
                        <NuxtLink
                          :to="pagePath(pageRow.url)"
                          :title="pageRow.url"
                          class="block truncate text-foreground transition-colors hover:text-primary"
                        >
                          {{ displayUrl(pageRow.url) }}
                        </NuxtLink>
                      </td>
                      <td class="text-right font-mono">
                        {{ formatInt(pageRow.clicks) }}
                      </td>
                      <td class="text-right font-mono text-muted-foreground">
                        {{ formatInt(pageRow.impressions) }}
                      </td>
                      <td class="text-right font-mono">
                        {{ formatPct(pageRow.ctr) }}
                      </td>
                      <td class="text-right font-mono">
                        {{ formatPosition(pageRow.position) }}
                      </td>
                      <td>
                        <span
                          class="inline-flex rounded-sm border border-[rgba(74,222,128,0.25)] bg-[rgba(74,222,128,0.1)] px-2 py-0.5 text-xs font-medium text-success"
                        >
                          Aktiv
                        </span>
                      </td>
                    </tr>
                    <tr v-if="rankedPages.length === 0">
                      <td
                        colspan="6"
                        class="py-8 text-center text-sm text-muted-foreground"
                      >
                        Keine query-spezifischen Seitendaten verfügbar.
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <aside class="space-y-4">
            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Suchanfragen-Info</h2>
                <span
                  class="inline-flex rounded-sm border border-[rgba(74,222,128,0.25)] bg-[rgba(74,222,128,0.1)] px-2 py-0.5 text-xs font-medium text-success"
                >
                  Daten vorhanden
                </span>
              </div>
              <dl class="divide-y divide-border px-4 text-xs">
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Suchanfrage</dt>
                  <dd class="max-w-[180px] truncate font-mono">
                    {{ keyword.query }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Beste Seite</dt>
                  <dd class="max-w-[180px] truncate font-mono">
                    Nicht verfügbar
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Letzte Daten</dt>
                  <dd class="font-mono">Nicht verfügbar</dd>
                </div>
              </dl>
            </div>

            <div class="prototype-card overflow-hidden">
              <div class="border-b border-border px-4 py-3">
                <h2 class="text-sm font-semibold">Verwandte Anfragen</h2>
              </div>
              <div class="divide-y divide-border">
                <NuxtLink
                  v-for="queryRow in relatedQueries"
                  :key="queryRow.query"
                  :to="keywordPath(queryRow.query)"
                  class="flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-secondary/40"
                >
                  <span class="truncate font-mono text-foreground">
                    {{ queryRow.query }}
                  </span>
                  <span class="shrink-0 font-mono text-muted-foreground">
                    Pos. {{ formatPosition(queryRow.position) }}
                  </span>
                </NuxtLink>
                <p
                  v-if="relatedQueries.length === 0"
                  class="px-4 py-6 text-sm text-muted-foreground"
                >
                  Keine verwandten Anfragen verfügbar.
                </p>
              </div>
            </div>
          </aside>
        </div>
      </template>

      <div v-else class="prototype-card p-6">
        <div class="max-w-xl">
          <h2 class="text-base font-semibold">Suchanfrage nicht gefunden</h2>
          <p class="mt-2 text-sm text-muted-foreground">
            Für "{{ queryParam }}" liegen in diesem Projekt aktuell keine
            Performance-Daten vor.
          </p>
          <NuxtLink
            :to="backPath"
            class="mt-4 inline-flex text-sm font-medium text-primary"
          >
            Zurück zu Suchanfragen
          </NuxtLink>
        </div>
      </div>
    </section>
  </div>
</template>
