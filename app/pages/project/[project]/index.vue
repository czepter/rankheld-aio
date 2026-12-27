<script setup lang="ts">
import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import type { MoverRow } from "~~/shared/types/movers";
import type { ProjectOverviewData } from "~/composables/useProjectData";
import { formatDayRange } from "~/utils/rh-chart";
import { shiftIsoDay, toIsoDay } from "~/utils/iso-day";
import {
  onpageCardState,
  comparedPeriods,
  OVERVIEW_LOAD_ERROR,
  serpCardState,
  type OnpageOverview,
} from "~/utils/overview-kpis";
import {
  cardAnswer,
  cardSource,
  performanceCardKpis,
} from "~/utils/search-performance-overview";
import {
  presentMover,
  serpMoversAsOf,
  splitMovers,
} from "~/utils/overview-movers";
import { asOfLine } from "~/utils/as-of-line";
import { formatLongDay } from "~/utils/ai-visibility";
import { noteKindLabel } from "~/utils/note-kind";
import { clicksAfter, type NoteTimeline } from "~/utils/notes-timeline";
import {
  latestNotes,
  noteMarks,
  type OverviewNote,
} from "~/utils/overview-notes";
import {
  moverDetailWindow,
  overviewWindows,
  windowQuery,
} from "~/utils/overview-windows";

definePageMeta({
  middleware: "auth",
  layout: "app",
});

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
/* The helpers' signature: named values and, for a plural, the count. */
const translate = (
  key: string,
  named: Record<string, unknown> = {},
  plural?: number,
) =>
  plural === undefined
    ? t(key, named as Record<string, string>)
    : t(key, named as Record<string, string>, plural);
const projectId = route.params.project as string;
const projectBase = `/project/${projectId}`;
const gscStatus = computed(() =>
  typeof route.query.gsc === "string" ? route.query.gsc : "",
);

/* Without an id this loads the project list only, which the sidebar shares. */
const { projects } = await useProjectData();
const project = computed(
  () => projects.value.find((item) => item.id === projectId) ?? null,
);

if (!project.value) {
  throw createError({
    statusCode: 404,
    message: t("overview.projectNotFound"),
  });
}

useHead({
  title: () =>
    project.value?.name ??
    project.value?.domain ??
    t("overview.projectFallback"),
});

/* ── Data ──────────────────────────────────────────────────────────────── */

const { data: freshness } = await useProjectDataFreshness(projectId);
const windows = overviewWindows(
  toIsoDay(new Date()),
  freshness.value.gscDataThrough,
);

const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

/* A failed request leaves the default in place and is reported on its card,
   so it never reads as "there is nothing". */
function useOverviewData<T>(resource: string, query: string, fallback: T) {
  return useAsyncData(
    `overview-page:${projectId}:${resource}:${query}`,
    () =>
      $fetch<T>(
        `/api/projects/${encodeURIComponent(projectId)}/${resource}${query ? `?${query}` : ""}`,
        { headers },
      ) as Promise<T>,
    { default: () => fallback },
  );
}

const [searchConsole, onpage, movers, board, notes, timeline] =
  await Promise.all([
    useOverviewData<ProjectOverviewData | null>(
      "overview",
      windowQuery(windows.gsc),
      null,
    ),
    useOverviewData<OnpageOverview>(
      "onpage-trend",
      windowQuery(windows.onpage),
      {
        trend: [],
        summary: null,
        deltas: {},
        measuredOn: null,
      },
    ),
    useOverviewData<{ movers: MoverRow[] }>(
      "movers",
      windowQuery(windows.movers),
      { movers: [] },
    ),
    useOverviewData<CompetitorBoard | null>(
      "competitors/board",
      `${windowQuery(windows.board)}&matrix=0`,
      null,
    ),
    useOverviewData<{ annotations: OverviewNote[] }>("annotations", "", {
      annotations: [],
    }),
    useOverviewData<NoteTimeline | null>("annotations/timeline", "", null),
  ]);
/* Not awaited, so it can still be running when the page shows. */
const { data: serpTrend, status: serpStatus } = useSerpTrend(
  projectId,
  () => windows.serp,
);

/* ── Links ─────────────────────────────────────────────────────────────── */

/** A project page, opened on the same period as the numbers that led there. */
const performancePath = (path: string, window = windows.gsc) =>
  localePath(`${projectBase}${path}?${windowQuery(window)}`);

const notesPath = localePath(`${projectBase}/annotations`);
const newNotePath = localePath(`${projectBase}/annotations?new=1`);

const openDay = (date: string) => {
  const query = new URLSearchParams(windowQuery(windows.gsc));
  query.set("drilldownDate", date);
  void navigateTo(
    localePath(`${projectBase}/daily-performance/${date}?${query}`),
  );
};

/* ── Source cards ──────────────────────────────────────────────────────── */

/* Bing joins the card in the browser, so the first paint never waits for it.
   A failed request leaves the Google figures. */
const { data: bingStatus } = useBingStatus(projectId);
const bingCardSource = computed(() =>
  cardSource({
    bing: bingStatus.value,
    gscConnected: freshness.value.gscConnected,
  }),
);
const { data: bingCard, error: bingCardError } = useSearchPerformanceOverview(
  projectId,
  bingCardSource,
  windowQuery(windows.gsc),
);
const cardData = computed(() =>
  cardAnswer({
    source: bingCardSource.value,
    answer: bingCard.value,
    failed: Boolean(bingCardError.value),
  }),
);

const searchConsoleCard = computed(() => {
  const mixed = cardData.value;
  if (mixed) {
    return mixed.trend.length === 0
      ? { kpis: [], empty: t("searchConsole.noData") }
      : {
          kpis: performanceCardKpis(t, mixed, windows.gsc),
          empty: null,
        };
  }
  if (!freshness.value.gscConnected) {
    return { kpis: [], empty: t("searchConsole.notConnected") };
  }
  const data = searchConsole.data.value;
  if (!data) return { kpis: [], empty: t(OVERVIEW_LOAD_ERROR) };
  if (data.trend.length === 0) {
    return {
      kpis: [],
      empty: t("searchConsole.noData"),
    };
  }
  return {
    kpis: performanceCardKpis(t, data, windows.gsc),
    empty: null,
  };
});

const serpCard = computed(() =>
  serpCardState(translate, serpStatus.value, serpTrend.value.trend),
);

const onpageCard = computed(() =>
  onpageCardState(t, onpage.data.value, Boolean(onpage.error.value)),
);

/* ── Charts and notes ──────────────────────────────────────────────────── */

/* One numbering for both charts and the list below them. */
const marks = computed(() =>
  noteMarks(notes.data.value.annotations, [windows.gsc, windows.board]),
);

/* The same 14-days-after figure as on the notes page. */
const effects = computed(
  () =>
    new Map(
      (timeline.data.value?.annotations ?? []).map((note) => {
        const { value, tone } = clicksAfter(note.clicksWindow, translate);
        return [note.id, { value, tone }] as const;
      }),
    ),
);

const noteRows = computed(() =>
  latestNotes(
    translate,
    notes.data.value.annotations,
    marks.value,
    windows.gsc,
    effects.value,
  ),
);

/* ── Winners and losers ────────────────────────────────────────────────── */

const moverLists = computed(() => {
  const split = splitMovers(movers.data.value.movers);
  const present = (rows: MoverRow[]) =>
    rows.map((row) => presentMover(row, translate, project.value?.domain));

  /* Only the SERP rows know their day; the line names it for them alone. */
  const serpAsOf = (rows: MoverRow[]) => {
    const asOf = asOfLine(
      (key, named) => t(key, named),
      serpMoversAsOf(rows),
      /* Written as the SERP overview writes its days (RANKH-146). */
      (day) => formatLongDay(day, "de-DE"),
    );
    return asOf ? t("serp.overview.movers.serpAsOf", { asOf }) : "";
  };

  return [
    {
      key: "winners",
      title: t("overview.movers.winners"),
      rows: present(split.winners),
      serpAsOf: serpAsOf(split.winners),
    },
    {
      key: "losers",
      title: t("overview.movers.losers"),
      rows: present(split.losers),
      serpAsOf: serpAsOf(split.losers),
    },
  ];
});

/* The movers compare the last 7 days with the 7 before, counted from today.
   The days keep their German format (RANKH-146). */
const MOVERS_BASIS = t("overview.movers.basis", {
  range: formatDayRange(
    shiftIsoDay(windows.movers.endDate, -6),
    windows.movers.endDate,
  ),
});
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader :title="t('overview.title')">
      <template #actions>
        <RhButton
          variant="secondary"
          :to="localePath(`${projectBase}/recommendations`)"
        >
          {{ t("recommendations.title") }}
        </RhButton>
        <AppCapabilityGate
          capability="project.write"
          :label="t('detail.notes.add')"
        >
          <RhButton variant="secondary" :to="newNotePath">
            <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
            {{ t("detail.notes.add") }}
          </RhButton>
        </AppCapabilityGate>
      </template>
    </RhPageHeader>

    <div class="mt-[30px] space-y-[22px]">
      <RhCard v-if="gscStatus" class="text-sm text-fg-2">
        <span v-if="gscStatus === 'missing-refresh-token'">
          {{ t("overview.gscStatus.missingRefreshToken") }}
        </span>
        <span v-else-if="gscStatus === 'connected'">
          {{ t("overview.gscStatus.connected") }}
        </span>
        <span v-else>
          {{ t("overview.gscStatus.other", { status: gscStatus }) }}
        </span>
      </RhCard>

      <AppProjectSetupChecklist
        :project-id="projectId"
        @add-annotation="navigateTo(newNotePath)"
      />

      <div class="grid grid-cols-1 gap-[22px] xl:grid-cols-3">
        <RhCard
          :title="t('nav.groups.searchConsole')"
          :subtitle="comparedPeriods(translate, windows.gsc)"
        >
          <template #actions>
            <NuxtLink
              :to="performancePath('/search-console')"
              class="rh-link text-[13.5px]"
            >
              {{ t("overview.open") }}
            </NuxtLink>
          </template>
          <RhKpiGrid v-if="searchConsoleCard.kpis.length > 0">
            <RhKpi
              v-for="kpi in searchConsoleCard.kpis"
              :key="kpi.key"
              :label="kpi.label"
              :value="kpi.value"
              :unit="kpi.unit"
              :change="kpi.change"
              :tone="kpi.tone"
            >
              <RhKpiChart
                :spark="kpi.spark"
                :spark-inverted="kpi.sparkInverted"
                :meter="kpi.meter"
              />
            </RhKpi>
          </RhKpiGrid>
          <p v-else class="mt-5 text-sm text-fg-2">
            {{ searchConsoleCard.empty }}
            <AppCapabilityGate
              v-if="!freshness.gscConnected"
              capability="google.connect"
            >
              <NuxtLink
                :to="localePath(`${projectBase}/settings/search-console`)"
                class="rh-link"
              >
                {{ t("searchConsole.connect") }}
              </NuxtLink>
            </AppCapabilityGate>
          </p>
        </RhCard>

        <RhCard
          :title="t('nav.groups.serpTracking')"
          :subtitle="serpCard.subtitle"
        >
          <template #actions>
            <NuxtLink
              :to="performancePath('/serp-tracking', windows.serp)"
              class="rh-link text-[13.5px]"
            >
              {{ t("overview.open") }}
            </NuxtLink>
          </template>
          <RhKpiGrid v-if="serpCard.kpis.length > 0">
            <RhKpi
              v-for="kpi in serpCard.kpis"
              :key="kpi.key"
              :label="kpi.label"
              :value="kpi.value"
              :change="kpi.change"
              :tone="kpi.tone"
            >
              <RhKpiChart
                :spark="kpi.spark"
                :spark-inverted="kpi.sparkInverted"
                :meter="kpi.meter"
              />
            </RhKpi>
          </RhKpiGrid>
          <p v-else class="mt-5 text-sm text-fg-2">
            {{ serpCard.notice }}
            <NuxtLink
              v-if="serpCard.offerKeywords"
              :to="localePath(`${projectBase}/serp-tracking/keywords`)"
              class="rh-link"
            >
              {{ t("serp.overview.movers.link") }}
            </NuxtLink>
          </p>
        </RhCard>

        <RhCard :title="t('nav.groups.onpage')" :subtitle="onpageCard.subtitle">
          <template #actions>
            <NuxtLink
              :to="performancePath('/onpage', windows.onpage)"
              class="rh-link text-[13.5px]"
            >
              {{ t("overview.open") }}
            </NuxtLink>
          </template>
          <RhKpiGrid v-if="onpageCard.kpis.length > 0">
            <RhKpi
              v-for="kpi in onpageCard.kpis"
              :key="kpi.key"
              :label="kpi.label"
              :value="kpi.value"
              :unit="kpi.unit"
              :change="kpi.change"
              :tone="kpi.tone"
            >
              <RhKpiChart
                :spark="kpi.spark"
                :spark-inverted="kpi.sparkInverted"
                :meter="kpi.meter"
              />
            </RhKpi>
          </RhKpiGrid>
          <p v-else class="mt-5 text-sm text-fg-2">{{ onpageCard.notice }}</p>
        </RhCard>
      </div>

      <AppOverviewAnalyticsCard :project-id="projectId" />
    </div>

    <h2 class="mt-10 mb-4 text-[17px] font-medium text-fg-2">
      {{ t("serp.overview.breakdown") }}
    </h2>
    <div class="grid grid-cols-1 gap-[22px] xl:grid-cols-2">
      <AppOverviewClicksCard
        :trend="searchConsole.data.value?.trend ?? []"
        :window="windows.gsc"
        :marks="marks"
        :failed="Boolean(searchConsole.error.value)"
        :connected="freshness.gscConnected"
        :queries-path="performancePath('/search-console/queries')"
        @select-day="openDay"
      />
      <AppOverviewPositionCard
        :board="board.data.value"
        :window="windows.board"
        :marks="marks"
        :competitors-path="
          performancePath('/serp-tracking/competitors', windows.board)
        "
        :keywords-path="localePath(`${projectBase}/serp-tracking/keywords`)"
      />
    </div>

    <div class="mt-10 grid grid-cols-1 gap-x-14 gap-y-10 xl:grid-cols-2">
      <div v-for="list in moverLists" :key="list.key" class="min-w-0">
        <RhRowList
          :title="list.title"
          :subtitle="
            list.serpAsOf ? `${MOVERS_BASIS} · ${list.serpAsOf}` : MOVERS_BASIS
          "
          :stacked="list.serpAsOf ? 'always' : 'narrow'"
        >
          <RhRow
            v-for="row in list.rows"
            :key="row.key"
            :to="
              row.path
                ? performancePath(
                    row.path,
                    moverDetailWindow(row.source, windows),
                  )
                : undefined
            "
            :primary="row.label"
            :mono="row.mono"
            :secondary="row.secondary"
            :value="row.value"
            :tone="row.tone"
            wrap-secondary
          />
          <p v-if="list.rows.length === 0" class="py-3.5 text-sm text-fg-2">
            {{
              movers.error.value
                ? t(OVERVIEW_LOAD_ERROR)
                : t("overview.movers.none")
            }}
          </p>
        </RhRowList>
      </div>
    </div>

    <RhRowList
      class="mt-10"
      :title="t('overview.notes.title')"
      :link-to="notesPath"
      :link-label="t('overview.notes.open')"
    >
      <RhRow
        v-for="row in noteRows"
        :key="row.id"
        :to="notesPath"
        :primary="row.primary"
        :secondary="row.secondary"
        :value="row.value"
        :tone="row.tone"
      >
        <template #chip>
          <RhChip class="max-w-[40%] shrink-0 overflow-hidden">
            <span class="sr-only">{{ t("overview.notes.kind") }}</span>
            <span class="truncate">{{ noteKindLabel(row.kind, t) }}</span>
          </RhChip>
        </template>
      </RhRow>
      <p v-if="noteRows.length === 0" class="py-3.5 text-sm text-fg-2">
        <template v-if="notes.error.value">
          {{ t(OVERVIEW_LOAD_ERROR) }}
        </template>
        <template v-else>
          {{ t("overview.notes.none") }}
          <AppCapabilityGate capability="project.write">
            <NuxtLink :to="newNotePath" class="rh-link">
              {{ t("overview.notes.create") }}
            </NuxtLink>
          </AppCapabilityGate>
        </template>
      </p>
    </RhRowList>
  </div>
</template>
