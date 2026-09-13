<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { projectPagePath } from "~/utils/project-page-paths";
import { displayUrl, formatInt } from "~/utils/prototype-format";

type CwvStatus = "good" | "needs-improvement" | "poor";
type LifecycleState = "existing" | "pending" | "virtual";
type HttpStatusBucket = "2xx" | "3xx" | "4xx" | "5xx" | "unknown";

type TechnicalPageRow = {
  id: string;
  url: string;
  title: string | null;
  statusCode: number | null;
  lifecycleState: LifecycleState;
  cwvStatus: CwvStatus | null;
  inSitemap: boolean;
};

type TechnicalOverview = {
  pages: TechnicalPageRow[];
  summary: {
    existing: number;
    pending: number;
    virtual: number;
    httpStatusDistribution: Record<HttpStatusBucket, number>;
  };
};

definePageMeta({ middleware: "auth", layout: "app", title: "Seiten" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const emptyOverview = (): TechnicalOverview => ({
  pages: [],
  summary: {
    existing: 0,
    pending: 0,
    virtual: 0,
    httpStatusDistribution: {
      "2xx": 0,
      "3xx": 0,
      "4xx": 0,
      "5xx": 0,
      unknown: 0,
    },
  },
});

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data: overview } = await useAsyncData(
  `project-pages-technical:${projectId}`,
  () =>
    $fetch<TechnicalOverview>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/technical`,
      fetchOptions,
    ),
  { default: emptyOverview },
);

const search = ref("");
const activeHttpStatusFilter = ref<HttpStatusBucket | null>(null);
const activeLifecycleFilter = ref<LifecycleState | null>(null);

const statusBucket = (statusCode: number | null): HttpStatusBucket => {
  if (statusCode === null) return "unknown";
  if (statusCode >= 200 && statusCode < 300) return "2xx";
  if (statusCode >= 300 && statusCode < 400) return "3xx";
  if (statusCode >= 400 && statusCode < 500) return "4xx";
  if (statusCode >= 500 && statusCode < 600) return "5xx";
  return "unknown";
};

const filtered = computed(() => {
  const normalizedSearch = search.value.trim().toLowerCase();

  return overview.value.pages.filter((p) => {
    const matchesSearch =
      normalizedSearch.length === 0 ||
      `${p.title ?? ""} ${p.url}`.toLowerCase().includes(normalizedSearch);
    const matchesHttpStatus =
      !activeHttpStatusFilter.value ||
      statusBucket(p.statusCode) === activeHttpStatusFilter.value;
    const matchesLifecycle =
      !activeLifecycleFilter.value ||
      p.lifecycleState === activeLifecycleFilter.value;

    return matchesSearch && matchesHttpStatus && matchesLifecycle;
  });
});

const pagePath = (page: TechnicalPageRow) =>
  localePath(projectPagePath(projectId, { id: page.id, url: page.url }));

const pageTitle = (url: string, title: string | null) =>
  title ?? displayUrl(url);

const lifecycleLabel = (state: LifecycleState) =>
  state === "existing"
    ? "Live"
    : state === "pending"
      ? "Ausstehend"
      : "Nicht erreichbar";

const lifecycleTone = (state: LifecycleState) =>
  state === "existing"
    ? "success"
    : state === "pending"
      ? "neutral"
      : "warning";

const pageRows = computed(() =>
  filtered.value.map((p) => ({
    page: pageTitle(p.url, p.title),
    url: displayUrl(p.url),
    statusCode: p.statusCode ?? "—",
    lifecycleState: p.lifecycleState,
    cwvStatus: p.cwvStatus,
    inSitemap: p.inSitemap ? "Ja" : "Nein",
    to: pagePath(p),
  })),
);

const pageColumns = [
  { key: "page", label: "Seite" },
  { key: "url", label: "URL" },
  { key: "statusCode", label: "HTTP", align: "right" as const },
  { key: "lifecycleState", label: "Status", align: "center" as const },
  { key: "cwvStatus", label: "Core Web Vitals", align: "center" as const },
  { key: "inSitemap", label: "Sitemap", align: "center" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Seiten" },
]);

const toggleHttpStatusFilter = (value: HttpStatusBucket) => {
  activeHttpStatusFilter.value =
    activeHttpStatusFilter.value === value ? null : value;
};

const toggleLifecycleFilter = (value: LifecycleState) => {
  activeLifecycleFilter.value =
    activeLifecycleFilter.value === value ? null : value;
};

const cardClass = (active: boolean) => [
  "block text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
  active ? "[&>div]:bg-primary/10" : "hover:[&>div]:bg-secondary/40",
];
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Seiten" :crumbs="crumbs" />
    <section class="prototype-content space-y-4">
      <div
        class="grid grid-cols-3 gap-px overflow-hidden rounded-md border border-border bg-border"
      >
        <button
          type="button"
          :class="cardClass(activeLifecycleFilter === 'existing')"
          :aria-pressed="activeLifecycleFilter === 'existing'"
          @click="toggleLifecycleFilter('existing')"
        >
          <AppMetricCard
            label="Live"
            :value="formatInt(overview.summary.existing)"
            tone="success"
          />
        </button>
        <button
          type="button"
          :class="cardClass(activeLifecycleFilter === 'pending')"
          :aria-pressed="activeLifecycleFilter === 'pending'"
          @click="toggleLifecycleFilter('pending')"
        >
          <AppMetricCard
            label="Ausstehend"
            :value="formatInt(overview.summary.pending)"
          />
        </button>
        <button
          type="button"
          :class="cardClass(activeLifecycleFilter === 'virtual')"
          :aria-pressed="activeLifecycleFilter === 'virtual'"
          @click="toggleLifecycleFilter('virtual')"
        >
          <AppMetricCard
            label="Nicht erreichbar"
            :value="formatInt(overview.summary.virtual)"
            tone="warning"
          />
        </button>
      </div>

      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-5"
      >
        <button
          type="button"
          :class="cardClass(activeHttpStatusFilter === '2xx')"
          :aria-pressed="activeHttpStatusFilter === '2xx'"
          @click="toggleHttpStatusFilter('2xx')"
        >
          <AppMetricCard
            label="HTTP 2xx"
            :value="formatInt(overview.summary.httpStatusDistribution['2xx'])"
            tone="success"
          />
        </button>
        <button
          type="button"
          :class="cardClass(activeHttpStatusFilter === '3xx')"
          :aria-pressed="activeHttpStatusFilter === '3xx'"
          @click="toggleHttpStatusFilter('3xx')"
        >
          <AppMetricCard
            label="HTTP 3xx"
            :value="formatInt(overview.summary.httpStatusDistribution['3xx'])"
            tone="warning"
          />
        </button>
        <button
          type="button"
          :class="cardClass(activeHttpStatusFilter === '4xx')"
          :aria-pressed="activeHttpStatusFilter === '4xx'"
          @click="toggleHttpStatusFilter('4xx')"
        >
          <AppMetricCard
            label="HTTP 4xx"
            :value="formatInt(overview.summary.httpStatusDistribution['4xx'])"
            tone="danger"
          />
        </button>
        <button
          type="button"
          :class="cardClass(activeHttpStatusFilter === '5xx')"
          :aria-pressed="activeHttpStatusFilter === '5xx'"
          @click="toggleHttpStatusFilter('5xx')"
        >
          <AppMetricCard
            label="HTTP 5xx"
            :value="formatInt(overview.summary.httpStatusDistribution['5xx'])"
            tone="danger"
          />
        </button>
        <button
          type="button"
          :class="cardClass(activeHttpStatusFilter === 'unknown')"
          :aria-pressed="activeHttpStatusFilter === 'unknown'"
          @click="toggleHttpStatusFilter('unknown')"
        >
          <AppMetricCard
            label="Unbekannt"
            :value="formatInt(overview.summary.httpStatusDistribution.unknown)"
            tone="warning"
          />
        </button>
      </div>

      <AppPrototypeToolbar>
        <template #filters>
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
          <Button
            as="a"
            variant="outline"
            :href="localePath(`/project/${projectId}/onpage/pages/groups`)"
          >
            Seitengruppen
          </Button>
        </template>
      </AppPrototypeToolbar>

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="pageColumns"
          :rows="pageRows"
          :row-to="rowDestination"
          empty-text="Keine Seiten gefunden."
        >
          <template #cell-lifecycleState="{ row }">
            <span
              class="inline-flex rounded-sm border px-2 py-0.5 text-xs font-medium"
              :class="{
                'border-success/40 bg-success/10 text-success':
                  lifecycleTone(row.lifecycleState as LifecycleState) ===
                  'success',
                'border-warning/40 bg-warning/10 text-warning':
                  lifecycleTone(row.lifecycleState as LifecycleState) ===
                  'warning',
                'border-border text-muted-foreground':
                  lifecycleTone(row.lifecycleState as LifecycleState) ===
                  'neutral',
              }"
            >
              {{ lifecycleLabel(row.lifecycleState as LifecycleState) }}
            </span>
          </template>
          <template #cell-cwvStatus="{ row }">
            <AppCwvBadge
              v-if="row.cwvStatus"
              :status="row.cwvStatus as CwvStatus"
            />
            <span v-else class="text-xs text-muted-foreground">—</span>
          </template>
        </AppPrototypeDataTable>
      </div>
    </section>
  </div>
</template>
