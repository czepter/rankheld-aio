<script setup lang="ts">
import { Switch } from "~/components/ui/switch";
import { shortDay } from "~/utils/audit-results";
import { formatCount, timestampIsoDay } from "~~/shared/utils/detail-format";
import { downloadFile } from "~/utils/download-file";
import {
  GOOGLE_STATUS_TONE,
  inspectionProblem,
  type GoogleStatus,
  type InspectionLine,
} from "~/utils/google-index";
import {
  crawlDay,
  googleState,
  isProblemPage,
  ownCheck,
  pageListExportColumns,
  type GoogleFilter,
  type OwnCheck,
  type PageListRow,
} from "~/utils/onpage-pages-list";
import { statusCodeTone } from "~/utils/page-detail-model";
import { projectPagePath } from "~/utils/project-page-paths";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { problemFilter } from "~/utils/onpage-section";
import { emptyRowsText, readyCount } from "~/utils/rh-list";
import { sectionState } from "~/utils/section-state";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { exportFileName, serializeCsv } from "~~/shared/utils/table-export";

type CwvStatus = "good" | "needs-improvement" | "poor";
type LifecycleState = "existing" | "pending" | "redirected" | "virtual";
type HttpStatusBucket = "2xx" | "3xx" | "4xx" | "5xx" | "unknown";

type TechnicalPageRow = PageListRow & {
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

const googleFilter = ref("");
const onlyProblems = ref(false);

/* A check answers before the list is read again, so its rows show it. */
const checked = ref<
  Record<string, Pick<PageListRow, "googleVerdict" | "googleInspectedAt">>
>({});
const pages = computed(() =>
  overview.value.pages.map((page) => ({ ...page, ...checked.value[page.id] })),
);

const filtered = computed(() => {
  const normalizedSearch = search.value.trim().toLowerCase();

  return pages.value.filter((p) => {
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
      (!activeProblem.value || activeProblem.value.matches(p)) &&
      (!onlyProblems.value || isProblemPage(p));
    const matchesGoogle =
      !googleFilter.value || googleState(p) === googleFilter.value;

    return (
      matchesSearch &&
      matchesHttpStatus &&
      matchesLifecycle &&
      matchesProblem &&
      matchesGoogle
    );
  });
});

const pagePath = (page: TechnicalPageRow) =>
  localePath(projectPagePath(projectId, { id: page.id, url: page.url }));

/* ── Checking with Google ─────────────────────────────────────────────── */

const MAX_CHECK = 10;
const { connection, quota, inspect } = useUrlInspection(projectId);
const settingsPath = computed(() =>
  localePath(`/project/${projectId}/settings/search-console`),
);
const property = computed(() =>
  "propertyUrl" in connection.value ? connection.value.propertyUrl : "",
);

const selected = ref<string[]>([]);
const lines = ref<Record<string, InspectionLine>>({});
const running = ref(0);

const done = computed(() => {
  const all = Object.values(lines.value);
  if (running.value > 0 || all.length === 0) return null;
  return {
    ok: all.filter((line) => line.kind === "answer").length,
    total: all.length,
  };
});

const closeResult = () => {
  lines.value = {};
};
const clearSelection = () => {
  selected.value = [];
  closeResult();
};
const toggleSelected = (id: string) => {
  closeResult();
  selected.value = selected.value.includes(id)
    ? selected.value.filter((other) => other !== id)
    : [...selected.value, id];
};

async function check(ids: string[]) {
  const targets = pages.value.filter((page) => ids.includes(page.id));
  if (targets.length === 0 || running.value > 0) return;
  running.value = targets.length;
  for (const page of targets) lines.value[page.id] = { kind: "loading" };
  const answers = await inspect(targets);
  for (const [index, page] of targets.entries()) {
    const answer =
      answers.find((result) => result.pageId === page.id) ?? answers[index];
    if (!answer) continue;
    const { inspection } = answer;
    if (answer.status === "ok" && inspection) {
      lines.value[page.id] = {
        kind: "answer",
        verdict: inspection.verdict,
        coverageState: inspection.coverageState,
        previousDate: page.googleInspectedAt
          ? shortDay(page.googleInspectedAt)
          : null,
        changed: inspection.changedFields.length > 0,
      };
      checked.value[page.id] = {
        googleVerdict: inspection.verdict,
        googleInspectedAt: inspection.inspectedAt,
      };
    } else {
      lines.value[page.id] = {
        kind: "problem",
        problem: inspectionProblem(answer) ?? "rejected",
      };
    }
  }
  running.value = 0;
}

/* ── Table ────────────────────────────────────────────────────────────── */

/* Pages of another host, such as a subdomain, keep theirs. */
const host = computed(() => {
  const first = overview.value.pages[0]?.url;
  try {
    return first ? new URL(first).hostname : null;
  } catch {
    return null;
  }
});
const shortUrl = (url: string) => displayProjectRelativeUrl(url, host.value);

const pageRows = computed(() =>
  filtered.value.map((p) => ({
    id: p.id,
    select: selected.value.includes(p.id) ? 1 : 0,
    page: shortUrl(p.url),
    statusCode: p.statusCode,
    ownCheck: ownCheck(p),
    google: googleState(p),
    googleVerdict: p.googleVerdict,
    googleDate: p.googleInspectedAt ? shortDay(p.googleInspectedAt) : null,
    clicks: p.clicks,
    to: pagePath(p),
  })),
);

/* Selecting pages only leads to the Google check, which writes. */
const { can } = useProjectCapabilities(projectId);
const pageColumns = computed(() => [
  ...(can("project.write")
    ? [
        {
          key: "select",
          label: "",
          ariaLabel: t("pagesList.columns.page"),
          sortable: false,
        },
      ]
    : []),
  { key: "page", label: t("pagesList.columns.page"), clip: true },
  { key: "statusCode", label: t("pagesList.columns.status") },
  { key: "ownCheck", label: t("pagesList.columns.ownCheck") },
  { key: "google", label: t("pagesList.columns.google") },
  {
    key: "clicks",
    label: t("pagesList.columns.clicks"),
    align: "right" as const,
  },
]);

const rowHref = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;
const hasLine = (row: Record<string, TableCellValue>) =>
  Boolean(lines.value[String(row.id)]);

const OWN_CHECK = {
  index: { tone: "ok", key: "indexable" },
  noindex: { tone: "warn", key: "noindex" },
  unknown: { tone: "neutral", key: "unknown" },
} as const;

const googleWord = (state: GoogleFilter) =>
  state === "notChecked"
    ? t("googleIndex.chips.notChecked")
    : t(`googleIndex.status.${state}`);

const googleOptions = computed(() =>
  (["indexed", "notIndexed", "error", "unknown", "notChecked"] as const).map(
    (value) => ({ value, label: googleWord(value) }),
  ),
);

const description = computed(() => {
  if (overviewState.value !== "ready") return "";
  const count = overview.value.pages.length;
  const date = crawlDay(overview.value.pages);
  return [
    t("pagesList.description", { count: formatCount(count) }, count),
    date ? t("pagesList.crawled", { date }) : null,
  ]
    .filter(Boolean)
    .join(", ");
});

const table = ref<{
  sortedRows: () => Array<Record<string, TableCellValue>>;
}>();

/* Every filtered row in the order on screen. */
function exportCsv() {
  const byId = new Map(filtered.value.map((page) => [page.id, page]));
  const rows = (table.value?.sortedRows() ?? []).flatMap(
    (row) => byId.get(String(row.id)) ?? [],
  );
  const columns = pageListExportColumns({
    ownCheck: (check: OwnCheck) => t(`pagesList.${OWN_CHECK[check].key}`),
    google: googleWord,
  });
  const csv = serializeCsv(columns, rows, (key) => t(`pagesList.csv.${key}`));
  downloadFile(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
    exportFileName(
      host.value ?? "",
      "seiten",
      timestampIsoDay(new Date().toISOString()),
      null,
      "csv",
    ),
  );
}

const emptyText = computed(() =>
  emptyRowsText({
    loaded: overview.value.pages.length,
    noData: "Keine Seiten.",
  }),
);

const resetKey = computed(
  () =>
    `${search.value}|${activeHttpStatusFilter.value ?? ""}|${activeLifecycleFilter.value ?? ""}|${activeProblem.value?.label ?? ""}|${googleFilter.value}|${onlyProblems.value}`,
);

const toggleHttpStatusFilter = (value: HttpStatusBucket) => {
  activeHttpStatusFilter.value =
    activeHttpStatusFilter.value === value ? null : value;
};

const toggleLifecycleFilter = (value: LifecycleState) => {
  activeLifecycleFilter.value =
    activeLifecycleFilter.value === value ? null : value;
};

const lifecycleLabel = (state: LifecycleState) =>
  state === "existing"
    ? "Live"
    : state === "pending"
      ? "Ausstehend"
      : state === "redirected"
        ? "Weitergeleitet"
        : "Nicht erreichbar";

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

/* The strip and the select set the same filter. */
const statusSelect = computed({
  get: () => activeHttpStatusFilter.value ?? "",
  set: (value: string) => {
    activeHttpStatusFilter.value = (value || null) as HttpStatusBucket | null;
  },
});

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
    <nav
      aria-label="Brotkrumen"
      class="mb-3 flex items-center gap-1.5 text-[13.5px] text-fg-2"
    >
      <NuxtLink
        :to="localePath(`/project/${projectId}/onpage`)"
        class="rh-link"
      >
        {{ $t("pagesList.crumb") }}
      </NuxtLink>
      <Icon name="lucide:chevron-right" class="size-3" aria-hidden="true" />
      <span aria-current="page">Seiten</span>
    </nav>

    <RhPageHeader title="Seiten" :description="description">
      <template #actions>
        <RhButton
          variant="secondary"
          :disabled="overviewState !== 'ready' || filtered.length === 0"
          @click="exportCsv"
        >
          {{ $t("pagesList.export") }}
        </RhButton>
      </template>
    </RhPageHeader>

    <RhFilterStrip
      class="mt-[26px]"
      label="Seiten nach Erreichbarkeit und HTTP-Status filtern"
      :items="stripItems"
      @toggle="toggleStripFilter"
    />

    <RhListTable
      ref="table"
      class="mt-[22px]"
      :columns="pageColumns"
      :rows="pageRows"
      :state="overviewState"
      :reset-key="resetKey"
      :row-href="rowHref"
      link-column-key="page"
      :initial-sort="{ columnKey: 'clicks', direction: 'desc' }"
      :has-row-detail="hasLine"
      :empty-text="emptyText"
    >
      <template #top>
        <AppCapabilityGate capability="project.write">
          <AppPagesInspectBar
            :selected="selected.length"
            :running="running"
            :done="done"
            :max="MAX_CHECK"
            :connection="connection"
            :quota="quota"
            :settings-path="settingsPath"
            @check="check(selected)"
            @clear="clearSelection"
            @close="closeResult"
          />
        </AppCapabilityGate>
        <RhFilterBar class="border-b border-line-soft px-3.5 py-3">
          <RhSearchField v-model="search" :label="$t('pagesList.search')" />
          <AppFilterSelect
            v-model="statusSelect"
            :label="$t('pagesList.status')"
            :all-label="$t('pagesList.all')"
            :options="
              HTTP_BUCKETS.map(({ key, label }) => ({
                value: key,
                label,
              }))
            "
          />
          <AppFilterSelect
            v-model="googleFilter"
            :label="$t('pagesList.google')"
            :all-label="$t('pagesList.all')"
            :options="googleOptions"
          />
          <label class="flex cursor-pointer items-center gap-2 text-[13.5px]">
            <Switch v-model="onlyProblems" />
            {{ $t("pagesList.onlyProblems") }}
          </label>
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
        </RhFilterBar>
      </template>

      <template #cell-select="{ row }">
        <AppCapabilityGate capability="project.write">
          <input
            type="checkbox"
            class="size-4 cursor-pointer align-middle accent-(--blue)"
            :checked="selected.includes(String(row.id))"
            :disabled="running > 0"
            :aria-label="t('pagesList.select', { page: row.page })"
            @change="toggleSelected(String(row.id))"
          />
        </AppCapabilityGate>
      </template>
      <template #cell-page="{ row }">
        <span class="rh-clip rh-clip-min font-mono text-[13px] text-blue-ink">
          {{ row.page }}
        </span>
      </template>
      <template #cell-statusCode="{ row }">
        <RhChip :tone="statusCodeTone(row.statusCode as number | null)">
          {{ row.statusCode ?? $t("pagesList.unknown") }}
        </RhChip>
      </template>
      <template #cell-ownCheck="{ row }">
        <RhChip :tone="OWN_CHECK[row.ownCheck as OwnCheck].tone">
          {{ $t(`pagesList.${OWN_CHECK[row.ownCheck as OwnCheck].key}`) }}
        </RhChip>
      </template>
      <template #cell-google="{ row }">
        <span v-if="row.google === 'notChecked'" class="text-fg-3">–</span>
        <span v-else class="inline-flex items-center gap-2">
          <RhChip :tone="GOOGLE_STATUS_TONE[row.google as GoogleStatus]">
            {{ $t(`googleIndex.status.${row.google}`) }}
          </RhChip>
          <span class="text-[13px] text-fg-2 tabular-nums">
            {{ row.googleDate }}
          </span>
        </span>
      </template>
      <template #cell-clicks="{ row }">
        {{ formatCount(row.clicks as number) }}
      </template>
      <template #row-detail="{ row }">
        <AppInspectionResultLine
          :line="lines[String(row.id)]!"
          :property="property"
          :settings-path="settingsPath"
          class="pl-[30px]"
          @retry="check([String(row.id)])"
        />
      </template>
    </RhListTable>
  </div>
</template>
