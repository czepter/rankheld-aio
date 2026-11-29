<script setup lang="ts">
import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import type { MoverRow } from "~~/shared/types/movers";
import type { ProjectOverviewData } from "~/composables/useProjectData";
import { toIsoDay } from "~/utils/iso-day";
import { displayDomain } from "~/utils/prototype-format";
import {
  onpageBaselineDate,
  onpageKpis,
  searchConsoleKpis,
  serpBasis,
  serpTrackingKpis,
  type OnpageOverview,
} from "~/utils/overview-kpis";
import { presentMover, splitMovers } from "~/utils/overview-movers";
import {
  latestNotes,
  noteMarks,
  type OverviewNote,
} from "~/utils/overview-notes";
import { overviewWindows, windowQuery } from "~/utils/overview-windows";
import { formatShortDay } from "~/utils/rh-chart";

definePageMeta({
  middleware: "auth",
  layout: "app",
});

const route = useRoute();
const localePath = useLocalePath();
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
  throw createError({ statusCode: 404, message: "Project not found" });
}

useHead({
  title: () => project.value?.name ?? project.value?.domain ?? "Projekt",
});

const domainName = computed(() => displayDomain(project.value?.domain ?? ""));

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

const [searchConsole, onpage, movers, board, notes] = await Promise.all([
  useOverviewData<ProjectOverviewData | null>(
    "overview",
    windowQuery(windows.gsc),
    null,
  ),
  useOverviewData<OnpageOverview>("onpage-trend", windowQuery(windows.onpage), {
    trend: [],
    summary: null,
    deltas: {},
    measuredOn: null,
  }),
  useOverviewData<{ movers: MoverRow[] }>(
    "movers",
    windowQuery(windows.movers),
    { movers: [] },
  ),
  useOverviewData<CompetitorBoard | null>(
    "competitors/board",
    windowQuery(windows.board),
    null,
  ),
  useOverviewData<{ annotations: OverviewNote[] }>("annotations", "", {
    annotations: [],
  }),
]);
const { data: serpTrend } = useSerpTrend(projectId, () => windows.serp);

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

const LOAD_ERROR = "Die Zahlen konnten nicht geladen werden.";

const searchConsoleCard = computed(() => {
  if (!freshness.value.gscConnected) {
    return { kpis: [], empty: "Search Console nicht verbunden." };
  }
  const data = searchConsole.data.value;
  if (!data) return { kpis: [], empty: LOAD_ERROR };
  if (data.trend.length === 0) {
    return {
      kpis: [],
      empty: "Noch keine Search-Console-Daten in diesem Zeitraum.",
    };
  }
  return { kpis: searchConsoleKpis(data), empty: null };
});

const serpCard = computed(() => {
  const basis = serpBasis(serpTrend.value.trend);
  return basis
    ? {
        subtitle: `${basis.keywords.toLocaleString("de-DE")} Keywords am ${formatShortDay(basis.asOf)}, gegenüber letzter Woche`,
        kpis: serpTrackingKpis(serpTrend.value.trend),
      }
    : { subtitle: "Gegenüber letzter Woche", kpis: [] };
});

const onpageCard = computed(() => {
  const data = onpage.data.value;
  const kpis = onpageKpis(data);
  const baseline = onpageBaselineDate(data);
  const measured =
    kpis.length > 0 && data.measuredOn
      ? `Stand ${formatShortDay(data.measuredOn)}`
      : "Noch kein Stand";

  return {
    subtitle:
      kpis.length > 0 && baseline
        ? `${measured} gegenüber ${formatShortDay(baseline)}`
        : measured,
    kpis,
    empty: onpage.error.value
      ? LOAD_ERROR
      : "Noch keine Seiten für diese Property erfasst.",
  };
});

/* ── Charts and notes ──────────────────────────────────────────────────── */

/* One numbering for both charts and the list below them. */
const marks = computed(() =>
  noteMarks(notes.data.value.annotations, [windows.gsc, windows.board]),
);

const noteRows = computed(() =>
  latestNotes(notes.data.value.annotations, marks.value, windows.gsc),
);

/* ── Winners and losers ────────────────────────────────────────────────── */

const moverLists = computed(() => {
  const split = splitMovers(movers.data.value.movers);
  const present = (rows: MoverRow[]) =>
    rows.map((row) => presentMover(row, project.value?.domain));

  return [
    {
      key: "winners",
      title: "Top-Gewinner",
      rows: present(split.winners),
    },
    {
      key: "losers",
      title: "Top-Verlierer",
      rows: present(split.losers),
    },
  ];
});

/* The three sources compare different periods, so the page says which. */
const MOVERS_BASIS =
  "Search Console: 7 Tage gegenüber den 7 davor · SERP: seit letzter Messung · OnPage: letzte zwei Messungen";
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader
      title="Übersicht"
      :description="`Wie sich ${domainName} in der Suche entwickelt und was sich zuletzt auf der Website geändert hat.`"
    >
      <template #actions>
        <RhButton variant="secondary" :to="newNotePath">
          <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
          Notiz
        </RhButton>
      </template>
    </RhPageHeader>

    <div class="mt-[30px] space-y-[22px]">
      <RhCard v-if="gscStatus" class="text-sm text-fg-2">
        <span v-if="gscStatus === 'missing-refresh-token'">
          Google hat keinen Refresh Token geliefert. Bitte starte die Verbindung
          erneut.
        </span>
        <span v-else-if="gscStatus === 'connected'">
          GSC-Property verbunden. Der Sync läuft im Hintergrund.
        </span>
        <span v-else> GSC-Status: {{ gscStatus }} </span>
      </RhCard>

      <AppProjectSetupChecklist
        :project-id="projectId"
        @add-annotation="navigateTo(newNotePath)"
      />

      <div class="grid grid-cols-1 gap-[22px] xl:grid-cols-3">
        <RhCard
          title="Search Console"
          subtitle="28 Tage gegenüber den 28 davor"
        >
          <template #actions>
            <NuxtLink
              :to="performancePath('/search-console')"
              class="rh-link text-[13.5px]"
            >
              Öffnen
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
            />
          </RhKpiGrid>
          <p v-else class="mt-5 text-sm text-fg-2">
            {{ searchConsoleCard.empty }}
            <NuxtLink
              v-if="!freshness.gscConnected"
              :to="localePath(`${projectBase}/settings/syncs`)"
              class="rh-link"
            >
              Verbinden
            </NuxtLink>
          </p>
        </RhCard>

        <RhCard title="SERP Tracking" :subtitle="serpCard.subtitle">
          <template #actions>
            <NuxtLink
              :to="performancePath('/serp-tracking', windows.serp)"
              class="rh-link text-[13.5px]"
            >
              Öffnen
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
            />
          </RhKpiGrid>
          <p v-else class="mt-5 text-sm text-fg-2">
            Noch keine vergleichbaren Messungen in den letzten drei Wochen.
            <NuxtLink
              :to="localePath(`${projectBase}/serp-tracking/keywords`)"
              class="rh-link"
            >
              Keywords öffnen
            </NuxtLink>
          </p>
        </RhCard>

        <RhCard title="OnPage" :subtitle="onpageCard.subtitle">
          <template #actions>
            <NuxtLink
              :to="performancePath('/onpage', windows.onpage)"
              class="rh-link text-[13.5px]"
            >
              Öffnen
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
            />
          </RhKpiGrid>
          <p v-else class="mt-5 text-sm text-fg-2">{{ onpageCard.empty }}</p>
        </RhCard>
      </div>
    </div>

    <h2 class="mt-10 mb-4 text-[17px] font-medium text-fg-2">
      Aufschlüsselung
    </h2>
    <div class="grid grid-cols-1 gap-[22px] xl:grid-cols-2">
      <AppOverviewClicksCard
        :trend="searchConsole.data.value?.trend ?? []"
        :window="windows.gsc"
        :marks="marks"
        :failed="Boolean(searchConsole.error.value)"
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
        <RhRowList :title="list.title" :subtitle="MOVERS_BASIS">
          <RhRow
            v-for="row in list.rows"
            :key="row.key"
            :to="row.path ? performancePath(row.path) : undefined"
            :primary="row.label"
            :mono="row.mono"
            :secondary="row.secondary"
            :value="row.value"
            :tone="row.tone"
          />
          <p v-if="list.rows.length === 0" class="py-3.5 text-sm text-fg-2">
            {{
              movers.error.value
                ? "Die Bewegungen konnten nicht geladen werden."
                : "Keine nennenswerten Bewegungen."
            }}
          </p>
        </RhRowList>
      </div>
    </div>

    <RhRowList
      class="mt-10"
      title="Letzte Notizen"
      :link-to="notesPath"
      link-label="Notizen öffnen"
    >
      <RhRow
        v-for="row in noteRows"
        :key="row.id"
        :to="notesPath"
        :primary="row.primary"
        :secondary="row.secondary"
      />
      <p v-if="noteRows.length === 0" class="py-3.5 text-sm text-fg-2">
        <template v-if="notes.error.value">
          Die Notizen konnten nicht geladen werden.
        </template>
        <template v-else>
          Noch keine Notizen.
          <NuxtLink :to="newNotePath" class="rh-link">Notiz anlegen</NuxtLink>
        </template>
      </p>
    </RhRowList>
  </div>
</template>
