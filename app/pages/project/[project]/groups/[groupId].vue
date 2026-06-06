<script setup lang="ts">
import { computed, ref } from "vue";

import {
  formatInt,
  formatOptionalPosition,
  formatPct,
  metricChangeTone,
} from "~/utils/prototype-format";
import {
  projectKeywordQueryPath,
  type ProjectKeywordQueryPathRow,
} from "~~/shared/utils/project-keyword-query-paths";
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
import type { KeywordGroupRuleMode } from "~~/shared/utils/keyword-group-match";
import type {
  KeywordGroupDetailResponse,
  KeywordGroupRuleNodeDto,
  KeywordGroupRuleInput,
} from "~~/shared/types/keyword-groups";
import {
  getPerformanceMetricDefinition,
  togglePerformanceMetric,
  type PerformanceChartMetric,
} from "~/utils/project-performance-chart";

definePageMeta({ middleware: "auth", layout: "app" });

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

// Loaded for the edit form's live match preview.
const { queries } = await useProjectData(projectId, normalizedFilterQuery);

const MODE_LABELS: Record<KeywordGroupRuleMode, string> = {
  contains: "enthält",
  starts_with: "beginnt mit",
  ends_with: "endet mit",
  exact: "exakt",
};

const emptyDetail = (): KeywordGroupDetailResponse => ({
  group: null,
  members: [],
  capped: false,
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
  pages: [],
  bestPage: null,
  lastDate: null,
});

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const detailKey = computed(
  () => `project-group-detail:${projectId}:${groupId}:${filterQueryString.value}`,
);

const { data: detail, refresh: refreshDetail } = await useAsyncData(
  detailKey,
  () =>
    $fetch<KeywordGroupDetailResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/groups/${encodeURIComponent(groupId)}?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: emptyDetail, watch: [filterQueryString] },
);

const group = computed(() => detail.value.group);
const title = computed(() => group.value?.name ?? "Gruppe");

const crumbs = computed(() => [
  {
    label: "Performance",
    to: localePath(`/project/${projectId}?${filterQueryString.value}`),
  },
  {
    label: "Gruppen",
    to: localePath(`/project/${projectId}/groups?${filterQueryString.value}`),
  },
  { label: title.value },
]);

const backPath = computed(() =>
  localePath(`/project/${projectId}/groups?${filterQueryString.value}`),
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

// KPI selection for the trend chart: the top metric cards are clickable and
// drive which series the chart plots (local to this view).
const selectedMetrics = ref<PerformanceChartMetric[]>(["clicks", "impressions"]);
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

// The group trend carries clicks/impressions/position; derive ctr (ratio) so
// the CTR series can be plotted too. The chart multiplies ctr by 100.
const chartTrend = computed(() =>
  detail.value.trend.map((point) => ({
    ...point,
    ctr:
      point.impressions && point.impressions > 0
        ? point.clicks / point.impressions
        : undefined,
  })),
);

const formatTrend = (change: number | null) =>
  change === null ? "—" : `${change >= 0 ? "+" : ""}${change}`;

const keywordPath = (query: ProjectKeywordQueryPathRow) =>
  localePath(
    `${projectKeywordQueryPath(projectId, query)}?${filterQueryString.value}`,
  );

const memberRows = computed(() =>
  detail.value.members.map((member) => ({
    query: member.query,
    clicks: formatInt(member.clicks),
    impressions: formatInt(member.impressions),
    ctr: formatPct(member.ctr),
    position: formatOptionalPosition(member.position),
    trend: formatTrend(member.change),
    to: keywordPath({ id: member.id, query: member.query }),
  })),
);

const memberColumns = [
  { key: "query", label: "Suchanfrage" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "trend", label: "Trend", align: "right" as const },
];

type RuleDisplayLine = {
  id: string;
  text: string;
  depth: number;
};

const ruleLines = computed<RuleDisplayLine[]>(() => {
  if (!group.value) return [];

  const lines: RuleDisplayLine[] = [];
  const walk = (nodes: readonly KeywordGroupRuleNodeDto[], depth: number) => {
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index]!;
      if (node.kind === "group") {
        lines.push({
          id: `${index}-group-${depth}`,
          depth,
          text: `${node.not ? "Nicht " : ""}${node.operator.toUpperCase()}-Block`,
        });
        walk(node.rules, depth + 1);
        continue;
      }

      lines.push({
        id: `${index}-leaf-${depth}`,
        depth,
        text: `${node.not ? "Nicht " : ""}${MODE_LABELS[node.mode]} ${node.term}`,
      });
    }
  };

  if (group.value.ruleTree.length > 0) {
    walk(group.value.ruleTree, 0);
    return lines;
  }

  for (let index = 0; index < group.value.rules.length; index++) {
    const rule = group.value.rules[index]!;
    lines.push({
      id: `${index}-legacy`,
      depth: 0,
      text: `${rule.not ? "Nicht " : ""}${MODE_LABELS[rule.mode]} ${rule.term}`,
    });
  }

  return lines;
});

const rowDestination = (row: Record<string, string | number>) =>
  typeof row.to === "string" ? row.to : undefined;

const memberQueries = computed(() =>
  detail.value.members.map((member) => member.query),
);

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

// Edit / delete state.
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
  rules: KeywordGroupRuleInput[];
}) => {
  submitting.value = true;
  formError.value = null;
  const groupApiPath: string = `/api/projects/${encodeURIComponent(projectId)}/groups/${encodeURIComponent(groupId)}`;
  try {
    await $fetch(groupApiPath, { method: "PUT", body: payload });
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
  const groupApiPath: string = `/api/projects/${encodeURIComponent(projectId)}/groups/${encodeURIComponent(groupId)}`;
  try {
    await $fetch(groupApiPath, { method: "DELETE" });
    await navigateTo(backPath.value);
  } catch {
    deleting.value = false;
    confirmingDelete.value = false;
  }
};

function resolveGroupErrorMessage(error: unknown): string {
  const data = (error as { data?: { statusMessage?: string; message?: string } })
    ?.data;
  const statusMessage =
    data?.statusMessage ??
    data?.message ??
    (error as { statusMessage?: string })?.statusMessage;
  if (statusMessage === "Gruppenname bereits vergeben") {
    return "Eine Gruppe mit diesem Namen existiert bereits.";
  }
  return "Die Gruppe konnte nicht gespeichert werden.";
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
          <AppKeywordGroupForm
            :queries="queries"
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
          Diese Gruppe trifft auf sehr viele Keywords zu. Es werden die ersten
          {{ formatInt(detail.members.length) }} Keywords ausgewertet.
        </div>

        <div
          class="grid gap-0 overflow-hidden rounded-md border border-border sm:grid-cols-2 xl:grid-cols-4"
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
              :date-range-label="trendDateRangeLabel"
              :annotation-endpoint="`/api/projects/${encodeURIComponent(projectId)}/annotations`"
              :annotation-context="{
                keywords: memberQueries,
                pages: [],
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
                Keine Verlaufsdaten für diese Gruppe verfügbar.
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Keywords in dieser Gruppe</h2>
                <span class="text-xs text-muted-foreground">
                  {{ formatInt(detail.members.length) }} Keywords
                </span>
              </div>
              <div class="overflow-x-auto">
                <AppPrototypeDataTable
                  :columns="memberColumns"
                  :rows="memberRows"
                  :row-to="rowDestination"
                  empty-text="Keine Suchanfragen passen aktuell auf die Regeln dieser Gruppe."
                />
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
                  <dt class="text-muted-foreground">Keywords</dt>
                  <dd class="font-mono">
                    {{
                      detail.capped
                        ? `≥ ${formatInt(group.matchedQueryCount)}`
                        : formatInt(group.matchedQueryCount)
                    }}
                  </dd>
                </div>
                <div class="py-3">
                  <dt class="mb-2 text-muted-foreground">Regeln</dt>
                  <dd class="space-y-1.5">
                    <div v-if="ruleLines.length === 0">
                      <span class="text-muted-foreground">Keine Regeln definiert.</span>
                    </div>
                    <template v-else>
                      <div
                        v-for="ruleLine in ruleLines"
                        :key="ruleLine.id"
                        class="truncate text-sm text-foreground"
                        :style="{
                          marginLeft: `${ruleLine.depth * 0.75}rem`,
                        }"
                      >
                        {{ ruleLine.text }}
                      </div>
                    </template>
                  </dd>
                </div>
              </dl>
              <div class="border-t border-border px-4 py-3">
                <div v-if="confirmingDelete" class="space-y-2">
                  <p class="text-xs text-muted-foreground">
                    Gruppe „{{ group.name }}“ wirklich löschen?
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
          <h2 class="text-base font-semibold">Gruppe nicht gefunden</h2>
          <p class="mt-2 text-sm text-muted-foreground">
            Diese Gruppe existiert nicht oder wurde gelöscht.
          </p>
          <NuxtLink
            :to="backPath"
            class="mt-4 inline-flex text-sm font-medium text-primary"
          >
            Zurück zu Gruppen
          </NuxtLink>
        </div>
      </div>
    </section>
  </div>
</template>
