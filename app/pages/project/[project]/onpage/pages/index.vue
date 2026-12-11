<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { projectPagePath } from "~/utils/project-page-paths";
import { displayUrl } from "~/utils/prototype-format";
import { problemFilter } from "~/utils/onpage-section";
import { emptyRowsText, readyCount } from "~/utils/rh-list";
import { sectionState } from "~/utils/section-state";

type CwvStatus = "good" | "needs-improvement" | "poor";
type LifecycleState = "existing" | "pending" | "redirected" | "virtual";
type HttpStatusBucket = "2xx" | "3xx" | "4xx" | "5xx" | "unknown";

type TechnicalPageRow = {
  id: string;
  url: string;
  title: string | null;
  statusCode: number | null;
  lifecycleState: LifecycleState;
  cwvStatus: CwvStatus | null;
  inSitemap: boolean;
  sitemapState: "listed" | "redirect-target-listed" | "missing";
  noindexWithClicks?: boolean;
  canonicalElsewhereWithClicks?: boolean;
};

type TechnicalOverview = {
  pages: TechnicalPageRow[];
  summary: {
    existing: number;
    pending: number;
    redirected: number;
    virtual: number;
    httpStatusDistribution: Record<HttpStatusBucket, number>;
  };
};

definePageMeta({ middleware: "auth", layout: "app", title: "Seiten" });

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

const emptyOverview = (): TechnicalOverview => ({
  pages: [],
  summary: {
    existing: 0,
    pending: 0,
    redirected: 0,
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

const { data: overview, status: overviewStatus } = await useAsyncData(
  `project-pages-technical:${projectId}`,
  () =>
    $fetch<TechnicalOverview>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/technical`,
      fetchOptions,
    ),
  { default: emptyOverview },
);

const overviewState = computed(() =>
  sectionState(overviewStatus.value, overview.value),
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

/* Set by the links of the overview; the URL stays the source of truth. */
const activeProblem = computed(() =>
  problemFilter(
    Array.isArray(route.query.problem)
      ? route.query.problem[0]
      : route.query.problem,
  ),
);

const problemLabel = computed(() => {
  const problem = activeProblem.value;
  if (!problem) return "";
  return "labelKey" in problem && problem.labelKey
    ? t(problem.labelKey)
    : problem.label;
});

const clearProblem = () => {
  const { problem: _problem, ...query } = route.query;
  return router.replace({ query });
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

    const matchesProblem =
      !activeProblem.value || activeProblem.value.matches(p);

    return (
      matchesSearch && matchesHttpStatus && matchesLifecycle && matchesProblem
    );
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
      : state === "redirected"
        ? "Weitergeleitet"
        : "Nicht erreichbar";

/* A redirect works as intended, so it reads as information, not as a warning. */
const lifecycleTone = (state: LifecycleState) =>
  state === "existing"
    ? "ok"
    : state === "pending"
      ? "neutral"
      : state === "redirected"
        ? "blue"
        : "warn";

const sitemapLabel = (state: TechnicalPageRow["sitemapState"]) =>
  state === "listed"
    ? "Ja"
    : state === "redirect-target-listed"
      ? "Ziel gelistet"
      : "Nein";

const pageRows = computed(() =>
  filtered.value.map((p) => ({
    page: pageTitle(p.url, p.title),
    url: displayUrl(p.url),
    statusCode: p.statusCode ?? "—",
    lifecycleState: p.lifecycleState,
    cwvStatus: p.cwvStatus,
    inSitemap: sitemapLabel(p.sitemapState),
    to: pagePath(p),
  })),
);

const pageColumns = [
  { key: "page", label: "Seite", clip: true },
  { key: "url", label: "URL", clip: true },
  { key: "statusCode", label: "HTTP", align: "right" as const },
  { key: "lifecycleState", label: "Status", align: "center" as const },
  { key: "cwvStatus", label: "Core Web Vitals", align: "center" as const },
  { key: "inSitemap", label: "Sitemap", align: "center" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const description = computed(
  () =>
    `${readyCount(overviewState.value, overview.value.pages.length)} Seiten.`,
);

const emptyText = computed(() =>
  emptyRowsText({
    loaded: overview.value.pages.length,
    noData: "Keine Seiten.",
  }),
);

const resetKey = computed(
  () =>
    `${search.value}|${activeHttpStatusFilter.value ?? ""}|${activeLifecycleFilter.value ?? ""}|${activeProblem.value?.label ?? ""}`,
);

const toggleHttpStatusFilter = (value: HttpStatusBucket) => {
  activeHttpStatusFilter.value =
    activeHttpStatusFilter.value === value ? null : value;
};

const toggleLifecycleFilter = (value: LifecycleState) => {
  activeLifecycleFilter.value =
    activeLifecycleFilter.value === value ? null : value;
};

const LIFECYCLE_STATES: LifecycleState[] = [
  "existing",
  "pending",
  "redirected",
  "virtual",
];

const HTTP_BUCKETS: Array<{ key: HttpStatusBucket; label: string }> = [
  { key: "2xx", label: "HTTP 2xx" },
  { key: "3xx", label: "HTTP 3xx" },
  { key: "4xx", label: "HTTP 4xx" },
  { key: "5xx", label: "HTTP 5xx" },
  { key: "unknown", label: "Unbekannt" },
];

/* One strip, two independent toggle sets that can be combined. */
const stripItems = computed(() => [
  ...LIFECYCLE_STATES.map((key) => ({
    key,
    label: lifecycleLabel(key),
    value: readyCount(overviewState.value, overview.value.summary[key]),
    pressed: activeLifecycleFilter.value === key,
  })),
  ...HTTP_BUCKETS.map(({ key, label }) => ({
    key,
    label,
    value: readyCount(
      overviewState.value,
      overview.value.summary.httpStatusDistribution[key],
    ),
    pressed: activeHttpStatusFilter.value === key,
  })),
]);

const toggleStripFilter = (key: string) => {
  if (LIFECYCLE_STATES.includes(key as LifecycleState)) {
    toggleLifecycleFilter(key as LifecycleState);
  } else {
    toggleHttpStatusFilter(key as HttpStatusBucket);
  }
};
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader title="Seiten" :description="description" />

    <RhFilterStrip
      class="mt-[26px]"
      label="Seiten nach Erreichbarkeit und HTTP-Status filtern"
      :items="stripItems"
      @toggle="toggleStripFilter"
    />

    <RhFilterBar class="mt-[22px]">
      <RhSearchField v-model="search" label="Seite filtern" />
      <RhButton
        v-if="activeProblem"
        variant="secondary"
        :aria-label="
          t('listPages.pages.removeFilter', { filter: problemLabel })
        "
        @click="clearProblem"
      >
        {{ problemLabel }} ✕
      </RhButton>
      <template #actions>
        <RhButton
          variant="secondary"
          :to="localePath(`/project/${projectId}/onpage/pages/groups`)"
        >
          Seitengruppen
        </RhButton>
      </template>
    </RhFilterBar>

    <RhListTable
      class="mt-3.5"
      :columns="pageColumns"
      :rows="pageRows"
      :state="overviewState"
      :reset-key="resetKey"
      :row-to="rowDestination"
      :empty-text="emptyText"
    >
      <template #cell-lifecycleState="{ row }">
        <RhChip :tone="lifecycleTone(row.lifecycleState as LifecycleState)">
          {{ lifecycleLabel(row.lifecycleState as LifecycleState) }}
        </RhChip>
      </template>
      <template #cell-cwvStatus="{ row }">
        <AppCwvBadge
          v-if="row.cwvStatus"
          :status="row.cwvStatus as CwvStatus"
        />
        <span v-else class="text-xs text-fg-2">—</span>
      </template>
    </RhListTable>
  </div>
</template>
