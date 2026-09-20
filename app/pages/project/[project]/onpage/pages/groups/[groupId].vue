<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { computed, ref } from "vue";

import { projectPagePath } from "~/utils/project-page-paths";
import {
  displayUrl,
  formatInt,
  formatOptionalPosition,
  formatPct,
  metricChangeTone,
} from "~/utils/prototype-format";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";
import {
  getPerformanceMetricDefinition,
  togglePerformanceMetric,
  type PerformanceChartMetric,
} from "~/utils/project-performance-chart";
import type {
  PageGroupDetailResponse,
  PageGroupRuleDto,
  PageGroupRuleInput,
  PageGroupRuleNodeDto,
} from "~~/shared/types/page-groups";
import type {
  PageGroupRuleField,
  PageGroupRuleMode,
  PageGroupRuleTreeOperator,
} from "~~/shared/utils/page-group-match";

definePageMeta({ middleware: "auth", layout: "app", title: "Seitengruppe" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const groupId = route.params.groupId as string;

const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const normalizedFilterQuery = computed(() =>
  projectPerformanceFiltersToQuery(performanceFilters.value),
);
const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const emptyDetail = (): PageGroupDetailResponse => ({
  group: null,
  pages: [],
  capped: false,
  bestPage: null,
  trend: [],
  deltas: { clicks: null, impressions: null, ctr: 0, position: 0 },
  coverage: {
    pageCount: 0,
    pageCountDelta: 0,
    bestPosition: null,
    bestPositionDelta: 0,
    top3Count: 0,
    top3CountDelta: 0,
    top10Count: 0,
    top10CountDelta: 0,
  },
  lastDate: null,
});

const detailKey = computed(
  () => `project-page-group:${projectId}:${groupId}:${filterQueryString.value}`,
);
const { data: detail, refresh: refreshDetail } = await useAsyncData(
  detailKey,
  () =>
    $fetch<PageGroupDetailResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/page-groups/${encodeURIComponent(groupId)}?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: emptyDetail, watch: [filterQueryString] },
);

const { pages: projectPages } = await useProjectData(
  projectId,
  normalizedFilterQuery,
);

const group = computed(() => detail.value.group);
const title = computed(() => group.value?.name ?? "Seitengruppe");

useHead({ title });

const crumbs = computed(() => [
  {
    label: "Performance",
    to: localePath(`/project/${projectId}?${filterQueryString.value}`),
  },
  {
    label: "Seiten",
    to: localePath(
      `/project/${projectId}/onpage/pages?${filterQueryString.value}`,
    ),
  },
  {
    label: "Seitengruppen",
    to: localePath(
      `/project/${projectId}/onpage/pages/groups?${filterQueryString.value}`,
    ),
  },
  { label: title.value },
]);

const backPath = computed(() =>
  localePath(
    `/project/${projectId}/onpage/pages/groups?${filterQueryString.value}`,
  ),
);

const updatePerformanceFilters = async (
  nextFilters: Partial<ProjectPerformanceFilters>,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      period: undefined,
      ...projectPerformanceFiltersToQuery({
        ...performanceFilters.value,
        ...nextFilters,
      }),
    },
  });
};

const signedDeltaFormatter = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const formatSignedDelta = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value)
    ? `${value >= 0 ? "+" : ""}${signedDeltaFormatter.format(value)}`
    : undefined;
const formatSignedPercentDelta = (value: number | null | undefined) => {
  const formatted = formatSignedDelta(value);
  return formatted ? `${formatted} %` : undefined;
};
const formatSignedPointDelta = (value: number | null | undefined) => {
  const formatted = formatSignedDelta(value);
  return formatted ? `${formatted} pp` : undefined;
};
const nullableDelta = (value: number | null | undefined) =>
  value === null ? undefined : value;

const groupMetricCards = computed(() => [
  {
    key: "clicks",
    label: "Klicks",
    value: formatInt(group.value?.clicks ?? 0),
    change: formatSignedPercentDelta(detail.value.deltas.clicks),
    tone: metricChangeTone(nullableDelta(detail.value.deltas.clicks)),
  },
  {
    key: "impressions",
    label: "Impressionen",
    value: formatInt(group.value?.impressions ?? 0),
    change: formatSignedPercentDelta(detail.value.deltas.impressions),
    tone: metricChangeTone(nullableDelta(detail.value.deltas.impressions)),
  },
  {
    key: "ctr",
    label: "CTR",
    value: formatPct(group.value?.ctr ?? 0),
    change: formatSignedPointDelta(detail.value.deltas.ctr),
    tone: metricChangeTone(detail.value.deltas.ctr),
  },
  {
    key: "position",
    label: "Ø Position",
    value: formatOptionalPosition(group.value?.position),
    change: formatSignedDelta(detail.value.deltas.position),
    tone: metricChangeTone(detail.value.deltas.position, {
      lowerIsBetter: true,
    }),
  },
]);

const coverageMetricCards = computed(() => [
  {
    key: "pages",
    label: "Seiten",
    value: formatInt(detail.value.coverage.pageCount),
    change: detail.value.coverage.pageCountDelta,
    tone: metricChangeTone(detail.value.coverage.pageCountDelta),
  },
  {
    key: "bestPosition",
    label: "Beste Pos.",
    value:
      detail.value.coverage.bestPosition === null
        ? "—"
        : formatOptionalPosition(detail.value.coverage.bestPosition),
    change: formatSignedDelta(detail.value.coverage.bestPositionDelta),
    tone: metricChangeTone(detail.value.coverage.bestPositionDelta, {
      lowerIsBetter: true,
    }),
  },
  {
    key: "top3",
    label: "Top 3 Seiten",
    value: formatInt(detail.value.coverage.top3Count),
    change: detail.value.coverage.top3CountDelta,
    tone: metricChangeTone(detail.value.coverage.top3CountDelta),
  },
  {
    key: "top10",
    label: "Top 10 Seiten",
    value: formatInt(detail.value.coverage.top10Count),
    change: detail.value.coverage.top10CountDelta,
    tone: metricChangeTone(detail.value.coverage.top10CountDelta),
  },
]);

const selectedMetrics = ref<PerformanceChartMetric[]>([
  "clicks",
  "impressions",
]);
const isMetricSelected = (metric: string) =>
  selectedMetrics.value.includes(metric as PerformanceChartMetric);
const toggleMetric = (metric: string) => {
  selectedMetrics.value = togglePerformanceMetric(
    selectedMetrics.value,
    metric as PerformanceChartMetric,
  );
};
const metricColor = (metric: string) =>
  getPerformanceMetricDefinition(metric as PerformanceChartMetric).color;

const chartTrend = computed(() =>
  detail.value.trend.map((point) => ({
    ...point,
    ctr:
      point.impressions && point.impressions > 0
        ? point.clicks / point.impressions
        : undefined,
  })),
);

const pageRows = computed(() =>
  detail.value.pages.map((page) => ({
    page: page.title ?? displayUrl(page.url),
    clicks: formatInt(page.clicks),
    impressions: formatInt(page.impressions),
    ctr: formatPct(page.ctr),
    position: formatOptionalPosition(page.position),
    trend: page.change ?? null,
    to: localePath(
      `${projectPagePath(projectId, page)}?${filterQueryString.value}`,
    ),
  })),
);

const pageColumns = [
  { key: "page", label: "Seite" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "trend", label: "Trend", align: "right" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const dateLabelFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
function formatDateRangeLabel(start: string, end: string) {
  const startDate = new Date(`${start}T00:00:00.000Z`);
  const endDate = new Date(`${end}T00:00:00.000Z`);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return "";
  }
  return `${dateLabelFormatter.format(startDate)} - ${dateLabelFormatter.format(endDate)}`;
}
const trendDateRangeLabel = computed(() => {
  const trend = detail.value.trend;
  if (trend.length > 0) {
    return formatDateRangeLabel(trend[0]!.date, trend[trend.length - 1]!.date);
  }
  return formatDateRangeLabel(
    performanceFilters.value.startDate,
    performanceFilters.value.endDate,
  );
});

const performanceDateRange = computed(() => ({
  start: performanceFilters.value.startDate,
  end: performanceFilters.value.endDate,
}));

type RuleTextExpression = {
  text: string;
  operator: PageGroupRuleTreeOperator | null;
  partCount: number;
};

const fieldLabel = (field: PageGroupRuleField) =>
  field === "title" ? "Titel" : "URL";

const formatLeafRule = (rule: {
  field: PageGroupRuleField;
  mode: PageGroupRuleMode;
  term: string;
  not?: boolean;
}) => {
  const term = rule.term.trim();
  if (!term) return null;
  const prefix = fieldLabel(rule.field);

  switch (rule.mode) {
    case "contains":
      return rule.not
        ? `${prefix} enthält nicht ${term}`
        : `${prefix} enthält ${term}`;
    case "starts_with":
      return rule.not
        ? `${prefix} beginnt nicht mit ${term}`
        : `${prefix} beginnt mit ${term}`;
    case "ends_with":
      return rule.not
        ? `${prefix} endet nicht mit ${term}`
        : `${prefix} endet mit ${term}`;
    case "exact":
      return rule.not
        ? `${prefix} ist nicht exakt ${term}`
        : `${prefix} ist exakt ${term}`;
  }
};

const joinerForOperator = (operator: PageGroupRuleTreeOperator) =>
  operator === "and" ? " und " : " oder ";

const shouldWrapChild = (
  child: RuleTextExpression,
  parentOperator: PageGroupRuleTreeOperator,
) =>
  child.partCount > 1 &&
  child.operator !== null &&
  child.operator !== parentOperator;

const formatRuleNode = (
  node: PageGroupRuleNodeDto,
): RuleTextExpression | null => {
  if (node.kind !== "group") {
    const text = formatLeafRule(node);
    return text ? { text, operator: null, partCount: 1 } : null;
  }

  const children = node.rules
    .map((child) => formatRuleNode(child))
    .filter((child): child is RuleTextExpression => child !== null);
  if (children.length === 0) return null;

  if (children.length === 1) {
    const child = children[0]!;
    return node.not
      ? {
          text: `nicht (${child.text})`,
          operator: child.operator,
          partCount: child.partCount,
        }
      : child;
  }

  const text = children
    .map((child) =>
      shouldWrapChild(child, node.operator) ? `(${child.text})` : child.text,
    )
    .join(joinerForOperator(node.operator));

  return {
    text: node.not ? `nicht (${text})` : text,
    operator: node.operator,
    partCount: children.length,
  };
};

const formatLegacyRule = (
  rule: PageGroupRuleDto,
): RuleTextExpression | null => {
  const text = formatLeafRule(rule);
  return text ? { text, operator: null, partCount: 1 } : null;
};

function joinTopLevel(expressions: RuleTextExpression[]) {
  if (expressions.length === 0) return null;
  if (expressions.length === 1) return expressions[0]!.text;

  return expressions
    .map((expression) =>
      shouldWrapChild(expression, "or")
        ? `(${expression.text})`
        : expression.text,
    )
    .join(joinerForOperator("or"));
}

const ruleText = computed(() => {
  if (!group.value) return null;

  const treeExpressions = group.value.ruleTree
    .map((node) => formatRuleNode(node))
    .filter((node): node is RuleTextExpression => node !== null);
  if (treeExpressions.length > 0) return joinTopLevel(treeExpressions);

  const legacyExpressions = group.value.rules
    .map((rule) => formatLegacyRule(rule))
    .filter((rule): rule is RuleTextExpression => rule !== null);
  return joinTopLevel(legacyExpressions);
});

const annotationPages = computed(() =>
  detail.value.pages.map((page) => page.url),
);
const bestPageLabel = computed(() =>
  detail.value.bestPage ? displayUrl(detail.value.bestPage.url) : null,
);

const formOpen = ref(false);
const submitting = ref(false);
const formError = ref<string | null>(null);
const confirmingDelete = ref(false);
const deleting = ref(false);

const openForm = () => {
  formError.value = null;
  formOpen.value = true;
};
const closeForm = () => {
  formOpen.value = false;
  formError.value = null;
};

const saveGroup = async (payload: {
  name: string;
  rules: PageGroupRuleInput[];
}) => {
  submitting.value = true;
  formError.value = null;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/page-groups/${encodeURIComponent(groupId)}`,
      { method: "PUT", body: payload },
    );
    closeForm();
    await refreshDetail();
  } catch (error) {
    formError.value = resolveGroupErrorMessage(error);
  } finally {
    submitting.value = false;
  }
};

const deleteGroup = async () => {
  deleting.value = true;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/page-groups/${encodeURIComponent(groupId)}`,
      { method: "DELETE" },
    );
    await navigateTo(backPath.value);
  } catch {
    deleting.value = false;
    confirmingDelete.value = false;
  }
};

function resolveGroupErrorMessage(error: unknown): string {
  const data = (
    error as { data?: { statusMessage?: string; message?: string } }
  )?.data;
  const statusMessage =
    data?.statusMessage ??
    data?.message ??
    (error as { statusMessage?: string })?.statusMessage;
  if (statusMessage === "Gruppenname bereits vergeben") {
    return "Eine Gruppe mit diesem Namen existiert bereits.";
  }
  return "Die Seitengruppe konnte nicht gespeichert werden.";
}
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="title" :crumbs="crumbs">
      <template #actions>
        <AppPrototypeDateRangeFilter
          label="Zeitraum"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updatePerformanceFilters"
        />
        <AppPrototypeSelectFilter
          label="Land"
          :model-value="performanceFilters.country"
          :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
          @update:model-value="updatePerformanceFilters({ country: $event })"
        />
      </template>
    </AppPrototypePageHeader>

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
          Zeitraum: {{ trendDateRangeLabel }}
        </span>
      </div>

      <template v-if="group">
        <div
          v-if="formOpen"
          class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
          @click.self="closeForm"
        >
          <AppPageGroupForm
            :pages="projectPages"
            :initial="group"
            :submitting="submitting"
            :error-message="formError"
            class="w-full max-w-3xl"
            @submit="saveGroup"
            @cancel="closeForm"
          />
        </div>

        <div
          v-if="detail.capped"
          class="rounded-md border border-[rgba(251,191,36,0.25)] bg-[rgba(251,191,36,0.1)] px-4 py-2.5 text-xs text-warning"
        >
          Diese Gruppe trifft auf sehr viele Seiten zu. Es werden die ersten
          {{ formatInt(detail.pages.length) }} Seiten ausgewertet.
        </div>

        <div
          class="grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2 xl:grid-cols-4"
        >
          <AppMetricCard
            v-for="card in groupMetricCards"
            :key="card.key"
            :label="card.label"
            :value="card.value"
            :change="card.change"
            :tone="card.tone"
            selectable
            :selected="isMetricSelected(card.key)"
            :accent-color="metricColor(card.key)"
            @toggle="toggleMetric(card.key)"
          />
          <AppMetricCard
            v-for="card in coverageMetricCards"
            :key="card.key"
            :label="card.label"
            :value="card.value"
            :change="card.change"
            :tone="card.tone"
          />
        </div>

        <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div class="space-y-4">
            <AppPrototypeTrendChart
              v-if="detail.trend.length > 0"
              :trend="chartTrend"
              :selected-metrics="selectedMetrics"
              :date-range="performanceDateRange"
              :date-range-label="trendDateRangeLabel"
              :annotation-endpoint="`/api/projects/${encodeURIComponent(projectId)}/annotations`"
              :annotation-context="{
                keywords: [],
                pages: annotationPages,
              }"
              :annotation-default-links="{
                pages: annotationPages,
              }"
            />

            <div v-else class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">
                  Klicks — {{ trendDateRangeLabel }}
                </h2>
                <span class="text-xs text-muted-foreground">Websuche</span>
              </div>
              <div class="p-6 text-sm text-muted-foreground">
                Keine Verlaufsdaten für diese Seitengruppe verfügbar.
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Seiten in dieser Gruppe</h2>
                <span class="text-xs text-muted-foreground">
                  {{ formatInt(detail.pages.length) }} Seiten
                </span>
              </div>
              <div class="overflow-x-auto">
                <AppPrototypeDataTable
                  :columns="pageColumns"
                  :rows="pageRows"
                  :row-to="rowDestination"
                  empty-text="Keine Seiten passen aktuell auf die Regeln dieser Gruppe."
                >
                  <template #cell-trend="{ row }">
                    <AppRankDeltaCell :change="row.trend as number" />
                  </template>
                </AppPrototypeDataTable>
              </div>
            </div>
          </div>

          <aside class="space-y-4">
            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Gruppen-Info</h2>
                <button
                  type="button"
                  class="text-xs font-medium text-primary transition-colors hover:underline"
                  @click="formOpen ? closeForm() : openForm()"
                >
                  {{ formOpen ? "Schließen" : "Bearbeiten" }}
                </button>
              </div>
              <dl class="divide-y divide-border px-4 text-xs">
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Seiten</dt>
                  <dd class="tabular-nums">
                    {{
                      detail.capped
                        ? `≥ ${formatInt(group.matchedPageCount)}`
                        : formatInt(group.matchedPageCount)
                    }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Beste Seite</dt>
                  <dd
                    class="max-w-[180px] truncate text-right font-medium"
                    :title="bestPageLabel ?? undefined"
                  >
                    {{ bestPageLabel ?? "—" }}
                  </dd>
                </div>
                <div class="py-3">
                  <dt class="mb-2 text-muted-foreground">Regeln</dt>
                  <dd>
                    <div v-if="!ruleText">
                      <span class="text-muted-foreground">
                        Keine Regeln definiert.
                      </span>
                    </div>
                    <p
                      v-else
                      class="break-words text-sm leading-6 text-foreground"
                    >
                      {{ ruleText }}
                    </p>
                  </dd>
                </div>
              </dl>
              <div class="border-t border-border px-4 py-3">
                <div v-if="confirmingDelete" class="space-y-2">
                  <p class="text-xs text-muted-foreground">
                    Seitengruppe „{{ group.name }}“ wirklich löschen?
                  </p>
                  <div class="flex items-center gap-2">
                    <Button
                      variant="destructive"
                      :disabled="deleting"
                      @click="deleteGroup"
                    >
                      Löschen
                    </Button>
                    <Button
                      variant="outline"
                      :disabled="deleting"
                      @click="confirmingDelete = false"
                    >
                      Abbrechen
                    </Button>
                  </div>
                </div>
                <button
                  v-else
                  type="button"
                  class="text-xs font-medium text-destructive transition-colors hover:underline"
                  @click="confirmingDelete = true"
                >
                  Gruppe löschen
                </button>
              </div>
            </div>
          </aside>
        </div>
      </template>

      <div v-else class="prototype-card p-6">
        <div class="max-w-xl">
          <h2 class="text-base font-semibold">Seitengruppe nicht gefunden</h2>
          <p class="mt-2 text-sm text-muted-foreground">
            Diese Seitengruppe existiert nicht oder wurde gelöscht.
          </p>
          <NuxtLink
            :to="backPath"
            class="mt-4 inline-flex text-sm font-medium text-primary"
          >
            Zurück zu Seitengruppen
          </NuxtLink>
        </div>
      </div>
    </section>
  </div>
</template>
