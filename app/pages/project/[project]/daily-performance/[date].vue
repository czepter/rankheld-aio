<script setup lang="ts">
import {
  displayUrl,
  formatInt,
  formatOptionalPosition,
  formatPct,
} from "~/utils/prototype-format";
import type { ProjectPerformanceFilterQuery } from "~/utils/project-performance-filters";
import {
  normalizeProjectPerformanceFilters,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();

const projectId = route.params.project as string;
const date = route.params.date as string;

const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

const dateFormatter = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "full",
});
const decimalFormatter = new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 2,
});

const formattedDate = computed(() => {
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  return Number.isNaN(parsedDate.getTime()) ? date : dateFormatter.format(parsedDate);
});

type DailyDetailsFilters = {
  compare?: string;
  country?: string;
  endDate?: string;
  startDate?: string;
};

type DailyDetailsSummary = {
  clicks: number;
  clicksDelta7d: number;
  impressions: number;
  impressionsDelta7d: number;
  ctr: number;
  position: number | null;
};

type DailyDetailsRow = {
  query: string;
  pageId: number | null;
  pageUrl: string | null;
  clicks: number;
  clicksDelta7d: number;
  impressions: number;
  impressionsDelta7d: number;
  ctr: number;
  isAnonymized: boolean;
};

type DailyDetailsResponse = {
  date: string;
  rows: DailyDetailsRow[];
  summary: DailyDetailsSummary;
};

const details = ref<DailyDetailsResponse | null>(null);
const pending = ref(false);
const errorText = ref("");

const filters = computed<DailyDetailsFilters>(() => ({
  country: performanceFilters.value.country,
  startDate: performanceFilters.value.startDate,
  endDate: performanceFilters.value.endDate,
  compare: performanceFilters.value.compare,
}));

const detailsPath = computed(() => {
  const query = new URLSearchParams({ date });

  for (const [key, value] of Object.entries(filters.value)) {
    if (value) query.set(key, value);
  }

  return `/api/projects/${encodeURIComponent(
    projectId,
  )}/performance/daily-details?${query.toString()}`;
});

const formatSignedNumber = (value: number) => {
  if (value === 0) return "0";
  const formatted = decimalFormatter.format(value);
  return value > 0 ? `+${formatted}` : formatted;
};

const deltaClass = (value: number) => {
  if (value > 0) return "text-emerald-600 dark:text-emerald-400";
  if (value < 0) return "text-destructive";
  return "text-muted-foreground";
};

const formatCtr = (value: number) => formatPct(value * 100);

async function loadDetails() {
  if (!date) return;

  pending.value = true;
  errorText.value = "";
  try {
    details.value = await $fetch<DailyDetailsResponse>(detailsPath.value);
  } catch (error) {
    console.error("Failed to load daily performance details", error);
    details.value = null;
    errorText.value = "Daily Details konnten nicht geladen werden.";
  } finally {
    pending.value = false;
  }
}

watch(detailsPath, () => {
  void loadDetails();
}, { immediate: true });

const backPath = computed(() => {
  const query = projectPerformanceFiltersToQuery(performanceFilters.value);
  return localePath(`/project/${projectId}?${query}`);
});

const viewMode = ref<"grouped" | "split">("split");

const collapsedGroups = ref<Set<string>>(new Set());

const toggleGroup = (key: string) => {
  if (collapsedGroups.value.has(key)) {
    collapsedGroups.value.delete(key);
  } else {
    collapsedGroups.value.add(key);
  }
};

type GroupedRow = {
  pageUrl: string | null;
  pageId: number | null;
  isAnonymized: boolean;
  queries: {
    query: string;
    clicks: number;
    clicksDelta7d: number;
    impressions: number;
    impressionsDelta7d: number;
  }[];
  totalClicks: number;
  totalClicksDelta7d: number;
  totalImpressions: number;
  totalImpressionsDelta7d: number;
};

const groupedRows = computed<GroupedRow[]>(() => {
  if (!details.value?.rows) return [];

  const pageMap = new Map<string, GroupedRow>();

  for (const row of details.value.rows) {
    const key = row.pageUrl ?? "anonymous";

    if (!pageMap.has(key)) {
      pageMap.set(key, {
        pageUrl: row.pageUrl,
        pageId: row.pageId,
        isAnonymized: row.isAnonymized,
        queries: [],
        totalClicks: 0,
        totalClicksDelta7d: 0,
        totalImpressions: 0,
        totalImpressionsDelta7d: 0,
      });
    }

    const group = pageMap.get(key)!;
    group.queries.push({
      query: row.query,
      clicks: row.clicks,
      clicksDelta7d: row.clicksDelta7d,
      impressions: row.impressions,
      impressionsDelta7d: row.impressionsDelta7d,
    });
    group.totalClicks += row.clicks;
    group.totalClicksDelta7d += row.clicksDelta7d;
    group.totalImpressions += row.impressions;
    group.totalImpressionsDelta7d += row.impressionsDelta7d;
  }

  return Array.from(pageMap.values());
});
</script>

<template>
  <div class="flex flex-col">
    <div class="flex items-center gap-4 border-b border-border px-6 py-4">
      <NuxtLink
        :to="backPath"
        class="flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon name="lucide:arrow-left" class="size-4" aria-hidden="true" />
        Zurück
      </NuxtLink>
      <div>
        <h1 class="text-sm font-semibold">Daily Details</h1>
        <p class="text-xs text-muted-foreground">{{ formattedDate }}</p>
      </div>
    </div>

    <div class="flex-1 overflow-auto px-6 py-4">
      <div v-if="pending" class="text-sm text-muted-foreground">
        Daily Details werden geladen...
      </div>
      <div v-else-if="errorText" class="text-sm text-destructive">
        {{ errorText }}
      </div>
      <template v-else-if="details">
        <div
          class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-4"
        >
          <div class="bg-card px-3 py-2.5">
            <div class="text-xl font-semibold">
              {{ formatInt(details.summary.clicks) }}
            </div>
            <div class="text-xs text-muted-foreground">Klicks</div>
            <div
              :class="[
                'mt-1 text-xs font-medium',
                deltaClass(details.summary.clicksDelta7d),
              ]"
            >
              {{ formatSignedNumber(details.summary.clicksDelta7d) }} vs 7T
            </div>
          </div>
          <div class="bg-card px-3 py-2.5">
            <div class="text-xl font-semibold">
              {{ formatInt(details.summary.impressions) }}
            </div>
            <div class="text-xs text-muted-foreground">Impressionen</div>
            <div
              :class="[
                'mt-1 text-xs font-medium',
                deltaClass(details.summary.impressionsDelta7d),
              ]"
            >
              {{ formatSignedNumber(details.summary.impressionsDelta7d) }} vs 7T
            </div>
          </div>
          <div class="bg-card px-3 py-2.5">
            <div class="text-xl font-semibold">
              {{ formatCtr(details.summary.ctr) }}
            </div>
            <div class="text-xs text-muted-foreground">CTR</div>
          </div>
          <div class="bg-card px-3 py-2.5">
            <div class="text-xl font-semibold">
              {{ formatOptionalPosition(details.summary.position) }}
            </div>
            <div class="text-xs text-muted-foreground">Position</div>
          </div>
        </div>

        <div class="mt-6">
          <div class="mb-2 flex items-center justify-between gap-3">
            <h2 class="text-sm font-semibold">Treiber an diesem Tag</h2>
            <div class="flex items-center gap-1 rounded-md border border-border p-0.5">
              <button
                type="button"
                :class="[
                  'rounded px-2 py-1 text-xs font-medium transition-colors',
                  viewMode === 'split'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-secondary',
                ]"
                @click="viewMode = 'split'"
              >
                Getrennt
              </button>
              <button
                type="button"
                :class="[
                  'rounded px-2 py-1 text-xs font-medium transition-colors',
                  viewMode === 'grouped'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-secondary',
                ]"
                @click="viewMode = 'grouped'"
              >
                Gruppiert
              </button>
            </div>
          </div>

          <div v-if="viewMode === 'split'" class="overflow-hidden rounded-md border border-border">
            <table class="w-full text-sm">
              <colgroup>
                <col class="min-w-0" />
                <col class="w-20" />
                <col class="w-24" />
                <col class="w-20" />
                <col class="w-24" />
              </colgroup>
              <thead>
                <tr
                  class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
                >
                  <th class="px-3 py-2 text-left font-medium">Query / Seite</th>
                  <th class="px-2 py-2 text-right font-medium">Klicks</th>
                  <th class="px-2 py-2 text-right font-medium">Klicks Δ 7T</th>
                  <th class="px-2 py-2 text-right font-medium">Impr.</th>
                  <th class="px-2 py-2 text-right font-medium">Impr. Δ 7T</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in details.rows"
                  :key="`${row.query}-${row.pageUrl ?? 'anonymous'}`"
                  class="border-b border-border last:border-0"
                >
                  <td class="min-w-0 px-3 py-2">
                    <div class="truncate text-[13px] font-medium">
                      {{ row.query }}
                    </div>
                    <div
                      v-if="row.pageUrl"
                      class="truncate text-xs text-muted-foreground"
                    >
                      {{ displayUrl(row.pageUrl) }}
                    </div>
                    <div v-else class="text-xs text-muted-foreground">
                      {{
                        row.isAnonymized
                          ? "keine Query von Google"
                          : "alle Seiten"
                      }}
                    </div>
                  </td>
                  <td
                    class="px-2 py-2 text-right font-mono text-[13px] font-semibold"
                  >
                    {{ formatInt(row.clicks) }}
                  </td>
                  <td
                    :class="[
                      'px-2 py-2 text-right font-mono text-[13px] font-semibold',
                      deltaClass(row.clicksDelta7d),
                    ]"
                  >
                    {{ formatSignedNumber(row.clicksDelta7d) }}
                  </td>
                  <td
                    class="px-2 py-2 text-right font-mono text-[13px] font-semibold"
                  >
                    {{ formatInt(row.impressions) }}
                  </td>
                  <td
                    :class="[
                      'px-2 py-2 text-right font-mono text-[13px] font-semibold',
                      deltaClass(row.impressionsDelta7d),
                    ]"
                  >
                    {{ formatSignedNumber(row.impressionsDelta7d) }}
                  </td>
                </tr>
                <tr v-if="details.rows.length === 0">
                  <td
                    colspan="5"
                    class="px-3 py-6 text-center text-sm text-muted-foreground"
                  >
                    Keine Treiber für diesen Tag gefunden.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-else class="overflow-hidden rounded-md border border-border">
            <table class="w-full text-sm">
              <colgroup>
                <col class="min-w-0" />
                <col class="w-20" />
                <col class="w-24" />
                <col class="w-20" />
                <col class="w-24" />
              </colgroup>
              <thead>
                <tr
                  class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
                >
                  <th class="px-3 py-2 text-left font-medium">Seite</th>
                  <th class="px-2 py-2 text-right font-medium">Klicks</th>
                  <th class="px-2 py-2 text-right font-medium">Klicks Δ 7T</th>
                  <th class="px-2 py-2 text-right font-medium">Impr.</th>
                  <th class="px-2 py-2 text-right font-medium">Impr. Δ 7T</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="(group, idx) in groupedRows" :key="`group-${group.pageUrl ?? 'anonymous'}-${idx}`">
                  <tr
                    class="cursor-pointer bg-secondary/50 hover:bg-secondary/70"
                    @click="toggleGroup(`${group.pageUrl ?? 'anonymous'}-${idx}`)"
                  >
                    <td class="min-w-0 px-3 py-2">
                      <div class="flex items-center gap-2">
                        <Icon
                          :name="collapsedGroups.has(`${group.pageUrl ?? 'anonymous'}-${idx}`) ? 'lucide:chevron-right' : 'lucide:chevron-down'"
                          class="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <div
                          v-if="group.pageUrl"
                          class="truncate text-[13px] font-semibold"
                        >
                          {{ displayUrl(group.pageUrl) }}
                        </div>
                        <div
                          v-else
                          class="truncate text-[13px] font-semibold text-muted-foreground"
                        >
                          {{ group.isAnonymized ? "keine Query von Google" : "alle Seiten" }}
                        </div>
                      </div>
                    </td>
                    <td class="px-2 py-2 text-right font-mono text-[13px] font-semibold">
                      {{ formatInt(group.totalClicks) }}
                    </td>
                    <td
                      :class="[
                        'px-2 py-2 text-right font-mono text-[13px] font-semibold',
                        deltaClass(group.totalClicksDelta7d),
                      ]"
                    >
                      {{ formatSignedNumber(group.totalClicksDelta7d) }}
                    </td>
                    <td class="px-2 py-2 text-right font-mono text-[13px] font-semibold">
                      {{ formatInt(group.totalImpressions) }}
                    </td>
                    <td
                      :class="[
                        'px-2 py-2 text-right font-mono text-[13px] font-semibold',
                        deltaClass(group.totalImpressionsDelta7d),
                      ]"
                    >
                      {{ formatSignedNumber(group.totalImpressionsDelta7d) }}
                    </td>
                  </tr>
                  <tr
                    v-for="q in group.queries"
                    v-show="!collapsedGroups.has(`${group.pageUrl ?? 'anonymous'}-${idx}`)"
                    :key="q.query"
                    class="border-b border-border last:border-0"
                  >
                    <td class="min-w-0 px-8 py-1.5">
                      <span class="text-[13px]">{{ q.query }}</span>
                    </td>
                    <td
                      class="px-2 py-1.5 text-right font-mono text-[13px] font-medium"
                    >
                      {{ formatInt(q.clicks) }}
                    </td>
                    <td
                      :class="[
                        'px-2 py-1.5 text-right font-mono text-[13px] font-medium',
                        deltaClass(q.clicksDelta7d),
                      ]"
                    >
                      {{ formatSignedNumber(q.clicksDelta7d) }}
                    </td>
                    <td
                      class="px-2 py-1.5 text-right font-mono text-[13px] font-medium"
                    >
                      {{ formatInt(q.impressions) }}
                    </td>
                    <td
                      :class="[
                        'px-2 py-1.5 text-right font-mono text-[13px] font-medium',
                        deltaClass(q.impressionsDelta7d),
                      ]"
                    >
                      {{ formatSignedNumber(q.impressionsDelta7d) }}
                    </td>
                  </tr>
                </template>
                <tr v-if="groupedRows.length === 0">
                  <td
                    colspan="5"
                    class="px-3 py-6 text-center text-sm text-muted-foreground"
                  >
                    Keine Treiber für diesen Tag gefunden.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
