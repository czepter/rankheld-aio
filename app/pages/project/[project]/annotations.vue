<script setup lang="ts">
import type { ProjectOverviewData } from "~/composables/useProjectData";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
} from "~/utils/project-performance-filters";
import {
  clicksAfter,
  clicksCards,
  clicksChart,
  formatNoteDay,
  groupByMonth,
  keywordTargetText,
  linkedLabel,
  pageTargetText,
  positionAfter,
  rankingStatus,
  searchNotes,
  type NoteTimeline,
  type TimelineNote,
} from "~/utils/notes-timeline";
import {
  ALL_NOTE_KINDS,
  filterNotesByKind,
  noteKindLabel,
  noteKindOptions,
} from "~/utils/note-kind";
import {
  noteMarks,
  noteTitle,
  type OverviewNote,
} from "~/utils/overview-notes";
import { formatAxisDay, formatShortDay } from "~/utils/rh-chart";
import { DELTA_TONE_CLASS, type DeltaTone } from "~~/shared/utils/rh-delta";
import { readyCount } from "~/utils/rh-list";
import { clicksPerDay } from "~/utils/search-console-section";
import { sectionState, stateText } from "~/utils/section-state";

definePageMeta({
  middleware: "auth",
  layout: "app",
});

const { t } = useI18n();

useHead({
  title: () => t("notesPage.title"),
});

type SaveAnnotationPayload = {
  date: string;
  id: string;
  keywords: string[];
  note: string;
  pages: string[];
};

const route = useRoute();
const router = useRouter();
const projectId = route.params.project as string;

/* The period belongs to the chart alone: the list always shows the loaded
   notes. Nothing is compared and no country is filtered. */
const filters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const range = computed(() => ({
  startDate: filters.value.startDate,
  endDate: filters.value.endDate,
}));

const timelineRequest = useSectionResource<NoteTimeline>(
  projectId,
  "annotations/timeline",
);
const notesRequest = useSectionResource<{ annotations: OverviewNote[] }>(
  projectId,
  "annotations",
);
const overviewRequest = useSectionResource<ProjectOverviewData>(
  projectId,
  "overview",
  () => new URLSearchParams(range.value).toString(),
);
await Promise.all([timelineRequest, notesRequest, overviewRequest]);

const updateFilters = async (next: Partial<ProjectPerformanceFilters>) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      startDate: next.startDate ?? range.value.startDate,
      endDate: next.endDate ?? range.value.endDate,
    },
  });
};

/* The shared neutral tone is the faintest text colour; these lines have to
   be read. */
const toneClass = (tone: DeltaTone) =>
  tone === "neutral" ? "text-fg-2" : DELTA_TONE_CLASS[tone];

/* ── Chart ─────────────────────────────────────────────────────────────── */

const overviewState = computed(() =>
  sectionState(overviewRequest.status.value, overviewRequest.data.value),
);
const trend = computed(() =>
  overviewState.value === "ready" ? overviewRequest.data.value!.trend : [],
);
const chartShown = computed(() => trend.value.length > 0);
/* One entry per day of the window; a day without data is null, not 0. */
const clickPoints = computed(() => clicksPerDay(trend.value, range.value));
const clickRows = computed(() =>
  [...trend.value].sort((a, b) => b.date.localeCompare(a.date)),
);

const marksState = computed(() =>
  sectionState(notesRequest.status.value, notesRequest.data.value),
);
const marks = computed(() =>
  marksState.value === "ready"
    ? noteMarks(notesRequest.data.value!.annotations, [range.value])
    : [],
);
/* A number only means something while the chart draws its mark. */
const markNumbers = computed(
  () =>
    new Map(
      chartShown.value
        ? marks.value.map((mark) => [mark.date, mark.number])
        : [],
    ),
);

/* ── List ──────────────────────────────────────────────────────────────── */

const search = ref("");
const timelineState = computed(() =>
  sectionState(timelineRequest.status.value, timelineRequest.data.value),
);
const timeline = computed(() =>
  timelineState.value === "ready" ? timelineRequest.data.value : null,
);
const loadedNotes = computed(() => timeline.value?.annotations ?? []);
const kind = ref(ALL_NOTE_KINDS);
const kindOptions = computed(() => noteKindOptions(loadedNotes.value, t));
/* Only an answer can say that the chosen type is gone; while the list is
   reloading the choice stays. */
watch(timeline, (answer) => {
  if (!answer || kind.value === ALL_NOTE_KINDS) return;
  if (!answer.annotations.some((note) => note.kind === kind.value)) {
    kind.value = ALL_NOTE_KINDS;
  }
});
/* The chart keeps all its marks: both filters are about the list. */
const shownNotes = computed(() =>
  searchNotes(
    filterNotesByKind(loadedNotes.value, kind.value),
    search.value,
    t,
  ),
);
const months = computed(() =>
  groupByMonth(shownNotes.value).map((month) => ({
    ...month,
    rows: month.rows.map((note) => ({
      note,
      title: noteTitle(note.note),
      body: note.note.trim().split(/\r?\n/).slice(1).join(" ").trim(),
      after: clicksAfter(note.clicksWindow, t),
    })),
  })),
);

const listNotice = computed(() => {
  if (timelineState.value !== "ready") {
    return stateText(timelineState.value, t);
  }
  if (loadedNotes.value.length === 0) return t("notesPage.empty");
  return shownNotes.value.length === 0 ? t("common.noMatch") : null;
});

const description = computed(() => {
  const total = timeline.value?.summary.total ?? 0;
  return t(
    "notesPage.count",
    { n: readyCount(timelineState.value, total) },
    total,
  );
});

const refreshNotes = () =>
  Promise.all([timelineRequest.refresh(), notesRequest.refresh()]);

/* ── New note ──────────────────────────────────────────────────────────── */

/* "?new=1" is how the overview's "+ Notiz" and the setup checklist open the
   dialog for a new note. */
const createOpen = ref(false);

onMounted(() => {
  if (route.query.new !== "1") return;
  createOpen.value = true;
  /* Reloading the page must not open the dialog again. */
  void router.replace({ query: { ...route.query, new: undefined } });
});

/* ── Drawer and edit dialog ────────────────────────────────────────────── */

const drawerOpen = ref(false);
const drawerNote = ref<TimelineNote | null>(null);
const drawerChart = computed(() =>
  drawerNote.value ? clicksChart(drawerNote.value.clicksWindow) : null,
);
/* The note's number in the big chart, if it has one there. */
const drawerMarks = computed(() => {
  const note = drawerNote.value;
  if (!note) return [];
  const number = markNumbers.value.get(note.date);
  return [
    {
      date: note.date,
      number: number ?? 0,
      unnumbered: number === undefined,
      label: noteTitle(note.note),
    },
  ];
});
const editRequested = ref(false);
let opener: HTMLElement | null = null;

function openDrawer(note: TimelineNote, event: Event) {
  opener = event.currentTarget as HTMLElement | null;
  drawerNote.value = note;
  drawerOpen.value = true;
}

const modalOpen = ref(false);
const selectedAnnotationId = ref<string | null>(null);
const modalAnnotations = ref<TimelineNote[]>([]);
const savePending = ref(false);
const saveError = ref("");

function openEditor(note: TimelineNote) {
  modalAnnotations.value = [note];
  selectedAnnotationId.value = note.id;
  saveError.value = "";
  modalOpen.value = true;
}

/* Two stacked layers would trap the focus, so the drawer closes first and the
   dialog opens once it is gone. */
function editFromDrawer() {
  editRequested.value = true;
  drawerOpen.value = false;
}

/* The drawer has no trigger of its own, so the focus goes back by hand. */
function onDrawerClosed(event: Event) {
  event.preventDefault();
  opener?.focus();
  if (!editRequested.value) return;
  editRequested.value = false;
  if (drawerNote.value) openEditor(drawerNote.value);
}

async function saveAnnotation(payload: SaveAnnotationPayload) {
  savePending.value = true;
  saveError.value = "";
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/annotations/${encodeURIComponent(payload.id)}`,
      {
        method: "PUT",
        body: {
          date: payload.date,
          note: payload.note,
          keywords: payload.keywords,
          pages: payload.pages,
        },
      },
    );
    modalOpen.value = false;
    await refreshNotes();
  } catch (error) {
    console.error("Failed to save annotation", error);
    saveError.value = t("detail.notes.saveError");
  } finally {
    savePending.value = false;
  }
}
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader :title="t('notesPage.title')" :description="description">
      <template #actions>
        <RhSearchField v-model="search" :label="t('notesPage.search')" />
        <AppPrototypeSelectFilter
          v-if="timeline"
          v-model="kind"
          :label="t('notesPage.type')"
          :options="kindOptions"
        />
        <AppCapabilityGate
          capability="project.write"
          :label="t('notesPage.add')"
        >
          <RhButton @click="createOpen = true">
            <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
            {{ t("notesPage.add") }}
          </RhButton>
        </AppCapabilityGate>
      </template>
    </RhPageHeader>

    <div class="mt-[26px] flex justify-end">
      <AppPrototypeDateRangeFilter
        :label="t('notesPage.chartPeriod')"
        hide-compare
        :compare="filters.compare"
        :date-range="{ start: range.startDate, end: range.endDate }"
        :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
        @update:filters="updateFilters"
      />
    </div>

    <RhChartCard
      class="mt-3.5"
      :title="t('overview.clicks.title')"
      :state="overviewState"
      :empty-text="chartShown ? null : t('notesPage.noDataSentence')"
    >
      <template #chart>
        <RhLineChart
          :start-date="range.startDate"
          :end-date="range.endDate"
          :series="[
            {
              key: 'clicks',
              name: t('overview.clicks.unit'),
              color: 'blue',
              points: clickPoints,
            },
          ]"
          :marks="marks"
          axis="count"
          :summary="
            t('searchConsole.clicksRange', {
              from: formatAxisDay(range.startDate),
              to: formatAxisDay(range.endDate),
            })
          "
        />
      </template>
      <template #table>
        <table class="rh-table">
          <thead>
            <tr>
              <th>{{ t("overview.clicks.day") }}</th>
              <th class="text-right">{{ t("overview.clicks.unit") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in clickRows" :key="row.date">
              <td>{{ formatShortDay(row.date) }}</td>
              <td class="text-right">
                {{ row.clicks.toLocaleString("de-DE") }}
              </td>
            </tr>
          </tbody>
        </table>
      </template>
      <template #footer>
        <p
          v-if="marksState === 'failed' && chartShown"
          class="mt-3 text-[13px] text-fg-2"
          role="alert"
        >
          {{ t("notesPage.marksFailed") }}
        </p>
      </template>
    </RhChartCard>

    <p v-if="timeline?.summary.hasMore" class="mt-6 text-[13px] text-fg-2">
      {{
        t("notesPage.newest", {
          shown: timeline.summary.returned.toLocaleString("de-DE"),
          total: timeline.summary.total.toLocaleString("de-DE"),
        })
      }}
    </p>

    <RhCard v-if="listNotice !== null" class="mt-3.5">
      <p
        class="text-sm text-fg-2"
        :role="timelineState === 'failed' ? 'alert' : undefined"
      >
        {{ listNotice }}
      </p>
    </RhCard>

    <template v-else>
      <p class="mt-6 text-right text-[13px] font-medium text-fg">
        {{ t("notesPage.clicksAfter") }}
      </p>

      <section v-for="month in months" :key="month.key" class="mt-4">
        <h2 class="mb-2 text-[15px] font-medium text-fg-2">
          {{ month.label }}
        </h2>
        <ul class="overflow-hidden rounded-xl bg-card shadow-card">
          <li
            v-for="row in month.rows"
            :key="row.note.id"
            class="border-b border-line-soft last:border-b-0"
          >
            <button
              type="button"
              class="grid w-full cursor-pointer grid-cols-[auto_24px_minmax(0,1fr)] items-start gap-x-3.5 gap-y-2 px-[18px] py-3.5 text-left transition-colors hover:bg-card-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:grid-cols-[84px_24px_minmax(0,1fr)_auto_200px]"
              @click="openDrawer(row.note, $event)"
            >
              <span class="text-[13px] leading-6 text-fg-2">
                {{ formatNoteDay(row.note.date) }}
              </span>
              <span class="flex h-6 items-center justify-center">
                <span
                  v-if="markNumbers.has(row.note.date)"
                  class="grid size-5 place-items-center rounded-full border border-chart-mark text-[11px] font-semibold text-fg"
                >
                  <span class="sr-only">{{ t("notesPage.mark") }} </span>
                  {{ markNumbers.get(row.note.date) }}
                </span>
              </span>
              <span class="min-w-0">
                <span class="block text-sm font-medium break-words text-fg">
                  {{ row.title }}
                </span>
                <span
                  v-if="row.body"
                  class="mt-0.5 line-clamp-2 text-[13px] break-words text-fg-2"
                >
                  {{ row.body }}
                </span>
                <span class="mt-1 block text-[13px] text-fg-2">
                  {{ linkedLabel(row.note, t) }}
                </span>
              </span>
              <RhChip
                class="col-start-3 max-w-full justify-self-start overflow-hidden md:col-start-4 md:max-w-[160px] md:self-center"
              >
                <span class="sr-only">{{ t("notesPage.type") }}: </span>
                <span class="truncate">{{
                  noteKindLabel(row.note.kind, t)
                }}</span>
              </RhChip>
              <span class="col-start-3 md:col-start-5 md:text-right">
                <span class="sr-only">{{ t("notesPage.clicksAfter") }}: </span>
                <span
                  class="block text-[15px] font-medium"
                  :class="toneClass(row.after.tone)"
                >
                  {{ row.after.value }}
                </span>
                <span
                  v-for="line in row.after.lines"
                  :key="line"
                  class="block text-[13px] text-fg-2"
                >
                  {{ line }}
                </span>
              </span>
            </button>
          </li>
        </ul>
      </section>
    </template>

    <Sheet v-model:open="drawerOpen">
      <SheetContent
        side="right"
        class="w-full gap-0 overflow-y-auto border-overlay-line bg-overlay p-6 sm:max-w-md"
        @close-auto-focus="onDrawerClosed"
      >
        <template v-if="drawerNote">
          <p class="pr-8">
            <RhChip class="max-w-full overflow-hidden">
              <span class="sr-only">{{ t("notesPage.type") }}: </span>
              <span class="truncate">{{
                noteKindLabel(drawerNote.kind, t)
              }}</span>
            </RhChip>
          </p>
          <SheetTitle
            class="mt-3 pr-8 font-serif text-[22px] font-normal text-fg"
          >
            {{ noteTitle(drawerNote.note) }}
          </SheetTitle>
          <SheetDescription class="mt-1 text-[13px] text-fg-2">
            {{ formatNoteDay(drawerNote.date) }}
          </SheetDescription>

          <p class="mt-4 text-sm break-words whitespace-pre-line text-fg">
            {{ drawerNote.note }}
          </p>

          <dl class="mt-5 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-sm">
            <dt class="text-fg-2">{{ t("notesPage.concerns") }}</dt>
            <dd class="text-fg">{{ linkedLabel(drawerNote, t) }}</dd>
            <template v-if="rankingStatus(drawerNote, t)">
              <dt class="text-fg-2">{{ t("notesPage.rankingStatus") }}</dt>
              <dd class="text-fg">{{ rankingStatus(drawerNote, t) }}</dd>
            </template>
          </dl>

          <h3 class="mt-6 text-[15px] font-medium text-fg">
            {{ t("notesPage.propertyClicks") }}
          </h3>
          <dl class="mt-2 grid grid-cols-2 gap-3">
            <div
              v-for="card in clicksCards(drawerNote.clicksWindow, t)"
              :key="card.key"
              class="min-w-0 rounded-xl bg-card px-4 py-3.5 shadow-card"
            >
              <dt class="text-[13px] text-fg-2">{{ card.label }}</dt>
              <dd class="mt-1.5 text-[22px] font-medium break-words text-fg">
                {{ card.value }}
                <span
                  v-if="card.change"
                  class="text-sm"
                  :class="toneClass(card.tone)"
                >
                  {{ card.change }}
                </span>
              </dd>
              <dd v-if="card.note" class="mt-0.5 text-[13px] text-fg-2">
                {{ card.note }}
              </dd>
            </div>
          </dl>
          <figure v-if="drawerChart" class="mt-4">
            <RhLineChart
              :start-date="drawerChart.startDate"
              :end-date="drawerChart.endDate"
              :series="[
                {
                  key: 'clicks',
                  name: t('overview.clicks.unit'),
                  color: 'blue',
                  points: drawerChart.points,
                },
              ]"
              :marks="drawerMarks"
              axis="count"
              :height="150"
              :summary="
                t('notesPage.drawerSummary', {
                  date: formatNoteDay(drawerNote.date),
                })
              "
            />
          </figure>

          <h3 class="mt-6 text-[15px] font-medium text-fg">
            {{ t("notesPage.positionAfter") }}
          </h3>
          <p class="mt-1 text-[13px] text-fg-2">
            {{ positionAfter(drawerNote, t).value }} ·
            {{ positionAfter(drawerNote, t).lines.join(" · ") }}
          </p>

          <template v-if="drawerNote.keywordDetails.length > 0">
            <h3 class="mt-6 text-[15px] font-medium text-fg">
              {{ t("notesPage.keywords") }}
            </h3>
            <ul class="mt-2">
              <li
                v-for="target in drawerNote.keywordDetails"
                :key="target.value"
                class="border-b border-line-soft py-2 text-sm last:border-b-0"
              >
                <span class="block break-words text-fg">{{
                  target.value
                }}</span>
                <span
                  class="block text-[13px]"
                  :class="toneClass(keywordTargetText(target, t).tone)"
                >
                  {{ keywordTargetText(target, t).text }}
                </span>
              </li>
            </ul>
          </template>

          <template v-if="drawerNote.pageDetails.length > 0">
            <h3 class="mt-6 text-[15px] font-medium text-fg">
              {{ t("notesPage.pages") }}
            </h3>
            <ul class="mt-2">
              <li
                v-for="target in drawerNote.pageDetails"
                :key="target.value"
                class="border-b border-line-soft py-2 text-sm last:border-b-0"
              >
                <span class="block break-all text-fg">{{ target.value }}</span>
                <span
                  class="block text-[13px]"
                  :class="
                    toneClass(
                      pageTargetText(target, drawerNote.summary.isPartial, t)
                        .tone,
                    )
                  "
                >
                  {{
                    pageTargetText(target, drawerNote.summary.isPartial, t).text
                  }}
                </span>
              </li>
            </ul>
          </template>

          <div class="mt-7">
            <AppCapabilityGate
              capability="project.write"
              :label="t('notesPage.edit')"
            >
              <RhButton variant="secondary" @click="editFromDrawer">
                {{ t("notesPage.edit") }}
              </RhButton>
            </AppCapabilityGate>
          </div>
        </template>
      </SheetContent>
    </Sheet>

    <AppNoteCreateDialog
      v-model:open="createOpen"
      :project-id="projectId"
      @created="refreshNotes()"
    />

    <AppAnnotationDetailModal
      v-model:open="modalOpen"
      v-model:selected-annotation-id="selectedAnnotationId"
      :annotations="modalAnnotations"
      :pending="savePending"
      :error-text="saveError"
      @save="saveAnnotation"
    />
  </div>
</template>
