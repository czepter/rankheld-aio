<script setup lang="ts">
import type { CwvRow, CwvStatus, QueryRow } from "~/composables/useProjectData";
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
const slug = route.params.slug as string;
const decodedSlug = decodeURIComponent(slug);

const { pages, cwvData } = await useProjectData(projectId);

const candidateUrls = computed(() => {
  if (decodedSlug.startsWith("http://") || decodedSlug.startsWith("https://")) {
    return [decodedSlug];
  }

  if (decodedSlug.startsWith("/")) {
    return [decodedSlug];
  }

  return [`/${decodedSlug}`, decodedSlug];
});

const page = computed(
  () => pages.value.find((p) => candidateUrls.value.includes(p.url)) ?? null,
);

const pageTitle = computed(() =>
  page.value ? displayUrl(page.value.url) : displayUrl(decodedSlug),
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Seiten", to: localePath(`/project/${projectId}/pages`) },
  { label: pageTitle.value },
]);

const backPath = computed(() => localePath(`/project/${projectId}/pages`));

const topQueries = computed(() => [] as QueryRow[]);

const queryCoverage = computed(() => ({
  queries: "—",
  top1: "—",
  top3: "—",
  top10: "—",
}));

const normalizeUrl = (url: string) =>
  decodeURIComponent(url)
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");

const selectedCwv = computed<CwvRow | null>(() => {
  const selected = page.value?.url ?? decodedSlug;
  const normalizedSelected = normalizeUrl(selected);

  return (
    cwvData.value.find(
      (entry) => normalizeUrl(entry.url) === normalizedSelected,
    ) ??
    cwvData.value.find((entry) =>
      normalizeUrl(entry.url).endsWith(normalizedSelected),
    ) ??
    null
  );
});

const cwvSummaryStatus = computed<CwvStatus | null>(() => {
  const row = selectedCwv.value;
  if (!row) return null;

  if (
    row.lcpStatus === "poor" ||
    row.inpStatus === "poor" ||
    row.clsStatus === "poor"
  ) {
    return "poor";
  }

  if (
    row.lcpStatus === "needs-improvement" ||
    row.inpStatus === "needs-improvement" ||
    row.clsStatus === "needs-improvement"
  ) {
    return "needs-improvement";
  }

  return "good";
});

const cwvStatusText = (status: CwvStatus | null) => {
  if (status === "good") return "Gut";
  if (status === "needs-improvement") return "Verbesserung nötig";
  if (status === "poor") return "Schlecht";
  return "Nicht verfügbar";
};

const queryPath = (query: string) =>
  localePath(`/project/${projectId}/keywords/${encodeURIComponent(query)}`);

const topQuery = computed(() => topQueries.value[0] ?? null);

const trendClass = (change: number) =>
  change >= 0 ? "text-success" : "text-destructive";

const formatTrend = (change: number) => `${change >= 0 ? "+" : ""}${change}`;
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="pageTitle" :crumbs="crumbs" />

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

      <template v-if="page">
        <div
          class="grid gap-0 overflow-hidden rounded-md border border-border sm:grid-cols-2 xl:grid-cols-4"
        >
          <AppMetricCard label="Klicks" :value="formatInt(page.clicks)" />
          <AppMetricCard
            label="Impressions"
            :value="formatInt(page.impressions)"
          />
          <AppMetricCard label="CTR" :value="formatPct(page.ctr)" />
          <AppMetricCard label="Position" :value="formatPosition(page.position)" />
          <AppMetricCard label="Queries" :value="queryCoverage.queries" />
          <AppMetricCard label="Top 1" :value="queryCoverage.top1" />
          <AppMetricCard label="Top 3" :value="queryCoverage.top3" />
          <AppMetricCard label="Top 10" :value="queryCoverage.top10" />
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
                Keine seitenspezifischen Verlaufsdaten verfügbar.
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Core Web Vitals</h2>
                <AppCwvBadge v-if="cwvSummaryStatus" :status="cwvSummaryStatus" />
                <span
                  v-else
                  class="inline-flex rounded-sm border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground"
                >
                  Nicht verfügbar
                </span>
              </div>
              <div class="grid gap-0 md:grid-cols-3">
                <div
                  class="border-b border-border p-4 md:border-b-0 md:border-r"
                >
                  <div
                    class="flex items-center justify-between gap-3 text-[11px] font-semibold uppercase text-muted-foreground"
                  >
                    <span>LCP</span>
                    <AppCwvBadge
                      v-if="selectedCwv"
                      :status="selectedCwv.lcpStatus"
                    />
                  </div>
                  <p class="mt-3 font-mono text-2xl font-bold">
                    {{ selectedCwv ? `${selectedCwv.lcp}s` : "—" }}
                  </p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    Largest Contentful Paint
                  </p>
                </div>
                <div
                  class="border-b border-border p-4 md:border-b-0 md:border-r"
                >
                  <div
                    class="flex items-center justify-between gap-3 text-[11px] font-semibold uppercase text-muted-foreground"
                  >
                    <span>INP</span>
                    <AppCwvBadge
                      v-if="selectedCwv"
                      :status="selectedCwv.inpStatus"
                    />
                  </div>
                  <p class="mt-3 font-mono text-2xl font-bold">
                    {{ selectedCwv ? `${selectedCwv.inp}ms` : "—" }}
                  </p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    Interaction to Next Paint
                  </p>
                </div>
                <div class="p-4">
                  <div
                    class="flex items-center justify-between gap-3 text-[11px] font-semibold uppercase text-muted-foreground"
                  >
                    <span>CLS</span>
                    <AppCwvBadge
                      v-if="selectedCwv"
                      :status="selectedCwv.clsStatus"
                    />
                  </div>
                  <p class="mt-3 font-mono text-2xl font-bold">
                    {{ selectedCwv ? selectedCwv.cls : "—" }}
                  </p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    Cumulative Layout Shift
                  </p>
                </div>
              </div>
              <div
                class="border-t border-border px-4 py-3 text-xs text-muted-foreground"
              >
                Status: {{ cwvStatusText(cwvSummaryStatus) }} · Quelle: Nicht
                verfügbar
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Suchanfragen</h2>
                <span class="text-xs text-muted-foreground">
                  {{ formatInt(topQueries.length) }} Anfragen
                </span>
              </div>
              <div class="overflow-x-auto">
                <table class="prototype-table w-full min-w-[720px]">
                  <thead>
                    <tr>
                      <th>Suchanfrage</th>
                      <th class="text-right">Klicks</th>
                      <th class="text-right">Impressions</th>
                      <th class="text-right">CTR</th>
                      <th class="text-right">Pos.</th>
                      <th class="text-right">Trend</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="queryRow in topQueries"
                      :key="queryRow.query"
                      class="transition-colors hover:bg-secondary/40"
                    >
                      <td class="max-w-xs font-mono">
                        <NuxtLink
                          :to="queryPath(queryRow.query)"
                          class="block truncate text-foreground transition-colors hover:text-primary"
                        >
                          {{ queryRow.query }}
                        </NuxtLink>
                      </td>
                      <td class="text-right font-mono">
                        {{ formatInt(queryRow.clicks) }}
                      </td>
                      <td class="text-right font-mono text-muted-foreground">
                        {{ formatInt(queryRow.impressions) }}
                      </td>
                      <td class="text-right font-mono">
                        {{ formatPct(queryRow.ctr) }}
                      </td>
                      <td class="text-right font-mono">
                        {{ formatPosition(queryRow.position) }}
                      </td>
                      <td
                        :class="[
                          'text-right font-mono',
                          trendClass(queryRow.change),
                        ]"
                      >
                        {{ formatTrend(queryRow.change) }}
                      </td>
                    </tr>
                    <tr v-if="topQueries.length === 0">
                      <td
                        colspan="6"
                        class="py-8 text-center text-sm text-muted-foreground"
                      >
                        Keine seitenspezifischen Suchanfragen verfügbar.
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
                <h2 class="text-sm font-semibold">Index-Status</h2>
                <span
                  class="inline-flex rounded-sm border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground"
                >
                  Nicht verfügbar
                </span>
              </div>
              <dl class="divide-y divide-border px-4 text-xs">
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">URL</dt>
                  <dd class="max-w-[180px] truncate font-mono">
                    {{ displayUrl(page.url) }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Kanonisch</dt>
                  <dd class="font-mono">Nicht verfügbar</dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">robots.txt</dt>
                  <dd class="font-mono">Nicht verfügbar</dd>
                </div>
              </dl>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Weiterleitungen</h2>
                <span
                  class="inline-flex rounded-sm border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground"
                >
                  Nicht verfügbar
                </span>
              </div>
              <p class="px-4 py-4 text-sm text-muted-foreground">
                Keine Weiterleitungsdaten verfügbar.
              </p>
            </div>

            <div class="prototype-card overflow-hidden">
              <div class="border-b border-border px-4 py-3">
                <h2 class="text-sm font-semibold">Ziel-Suchanfrage</h2>
              </div>
              <div class="px-4 py-4">
                <NuxtLink
                  v-if="topQuery"
                  :to="queryPath(topQuery.query)"
                  class="font-mono text-sm text-primary"
                >
                  {{ topQuery.query }}
                </NuxtLink>
                <p v-else class="text-sm text-muted-foreground">
                  Keine Ziel-Suchanfrage verfügbar.
                </p>
              </div>
            </div>
          </aside>
        </div>
      </template>

      <div v-else class="prototype-card p-6">
        <div class="max-w-xl">
          <h2 class="text-base font-semibold">Seite nicht gefunden</h2>
          <p class="mt-2 text-sm text-muted-foreground">
            Für "{{ decodedSlug }}" liegen in diesem Projekt aktuell keine
            Performance-Daten vor.
          </p>
          <NuxtLink
            :to="backPath"
            class="mt-4 inline-flex text-sm font-medium text-primary"
          >
            Zurück zu Seiten
          </NuxtLink>
        </div>
      </div>
    </section>
  </div>
</template>
