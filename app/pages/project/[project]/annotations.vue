<script setup lang="ts">
import {
  formatTrendChange,
  formatInt,
  formatOptionalPosition,
} from "~/utils/prototype-format";

definePageMeta({
  middleware: "auth",
  layout: "app",
});

type AnnotationStatus = "rankt" | "teilweise" | "kein Ranking";

type TimelineTarget = {
  clicksDeltaPercent: number | null;
  position: number | null;
  positionDelta: number | null;
  status: AnnotationStatus;
  value: string;
};

type TimelineAnnotation = {
  id: string;
  date: string;
  note: string;
  keywords: string[];
  pages: string[];
  targetSummary: {
    keywordCount: number;
    label: string;
    pageCount: number;
  };
  summary: {
    averagePosition: number | null;
    isPartial: boolean;
    positionDelta: number | null;
    status: AnnotationStatus;
  };
  keywordDetails: TimelineTarget[];
  pageDetails: TimelineTarget[];
};

type TimelineResponse = {
  annotations: TimelineAnnotation[];
  summary: {
    hasMore: boolean;
    limit: number;
    positive: number;
    returned: number;
    total: number;
    withoutRanking: number;
  };
};

type SaveAnnotationPayload = {
  date: string;
  id: string;
  keywords: string[];
  note: string;
  pages: string[];
};

const route = useRoute();
const projectId = route.params.project as string;
const searchQuery = ref("");
const searchInput = ref<{
  $el?: HTMLElement;
  focus?: () => void;
} | null>(null);
const activeFocus = ref("impact");
const expandedAnnotationId = ref<string | null>(null);
const modalOpen = ref(false);
const selectedAnnotationId = ref<string | null>(null);
const modalAnnotations = ref<TimelineAnnotation[]>([]);
const savePending = ref(false);
const saveError = ref("");
/* "?new=1" is how the overview's "+ Notiz" and the setup checklist open the
   dialog for a new note. */
const createOpen = ref(false);

const focusOptions = [
  { key: "impact", label: "Wirkung seit Notiz" },
  { key: "status", label: "Aktueller Ranking-Status" },
  { key: "new", label: "Nur neue Keywords/Pages" },
];

const timelinePath = computed(
  () => `/api/projects/${encodeURIComponent(projectId)}/annotations/timeline`,
);

/* Without the cookie the server render gets a 401 and shows an empty list. */
const timelineHeaders = import.meta.server
  ? useRequestHeaders(["cookie"])
  : undefined;

const {
  data: timeline,
  pending,
  error: timelineError,
  refresh: refreshTimeline,
} = await useAsyncData<TimelineResponse>(
  `project:${projectId}:annotations-timeline`,
  () =>
    $fetch<TimelineResponse>(timelinePath.value, { headers: timelineHeaders }),
  {
    default: () => ({
      annotations: [],
      summary: {
        total: 0,
        returned: 0,
        limit: 100,
        hasMore: false,
        positive: 0,
        withoutRanking: 0,
      },
    }),
  },
);

useHead({
  title: "Notizen",
});

const router = useRouter();

onMounted(() => {
  if (route.query.new !== "1") return;
  createOpen.value = true;
  /* Reloading the page must not open the dialog again. */
  void router.replace({ query: { ...route.query, new: undefined } });
});

const filteredAnnotations = computed(() => {
  const needle = searchQuery.value.trim().toLowerCase();
  const annotations = timeline.value?.annotations ?? [];

  return annotations.filter((annotation) => {
    if (
      activeFocus.value === "new" &&
      annotation.targetSummary.keywordCount === 0 &&
      annotation.targetSummary.pageCount === 0
    ) {
      return false;
    }

    if (!needle) return true;

    return [
      annotation.note,
      annotation.date,
      annotation.targetSummary.label,
      ...annotation.keywords,
      ...annotation.pages,
    ]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  });
});

/* A failed request leaves zeros in the default; show no count instead. */
const summaryCount = (count: number | undefined) =>
  timelineError?.value ? "—" : formatInt(count ?? 0);

function formatDelta(value: number | null) {
  if (value === null) return "—";
  return `${formatTrendChange(value)} Pos.`;
}

function formatClickDelta(value: number | null) {
  if (value === null) return "—";
  return `${formatTrendChange(value)} % Klicks`;
}

function statusTone(status: AnnotationStatus) {
  if (status === "rankt") return "text-success";
  if (status === "teilweise") return "text-warning";
  return "text-muted-foreground";
}

function deltaTone(value: number | null) {
  if (value === null || value === 0) return "text-muted-foreground";
  return value > 0 ? "text-success" : "text-destructive";
}

function toggleExpanded(annotationId: string) {
  expandedAnnotationId.value =
    expandedAnnotationId.value === annotationId ? null : annotationId;
}

function focusSearchInput() {
  if (typeof searchInput.value?.focus === "function") {
    searchInput.value.focus();
    return;
  }

  searchInput.value?.$el?.querySelector<HTMLInputElement>("input")?.focus();
}

function openAnnotation(annotation: TimelineAnnotation) {
  modalAnnotations.value = [annotation];
  selectedAnnotationId.value = annotation.id;
  saveError.value = "";
  modalOpen.value = true;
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
    await refreshTimeline();
  } catch (error) {
    console.error("Failed to save annotation", error);
    saveError.value = "Notiz konnte nicht gespeichert werden.";
  } finally {
    savePending.value = false;
  }
}
</script>

<template>
  <main class="flex-1 overflow-auto bg-background">
    <div class="border-b border-border bg-background px-6 py-5">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p class="text-xs text-muted-foreground">Projekt / Notizen</p>
          <h1 class="text-xl font-semibold tracking-normal">Timeline</h1>
        </div>
        <div class="flex items-center gap-2">
          <Input
            ref="searchInput"
            v-model="searchQuery"
            class="h-9 w-44"
            placeholder="Suchen"
          />
          <Button type="button" variant="outline" @click="focusSearchInput">
            <Icon name="lucide:filter" class="mr-2 size-4" aria-hidden="true" />
            Filter
          </Button>
          <Button type="button" @click="createOpen = true">
            <Icon name="lucide:plus" class="mr-2 size-4" aria-hidden="true" />
            Neu
          </Button>
        </div>
      </div>
    </div>

    <div class="grid lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside class="border-b border-border p-4 lg:border-b-0 lg:border-r">
        <p class="mb-3 text-[11px] text-muted-foreground">KPI Fokus</p>
        <div class="grid gap-2">
          <button
            v-for="option in focusOptions"
            :key="option.key"
            type="button"
            :class="[
              'rounded-md px-3 py-2 text-left text-sm font-medium transition-colors',
              activeFocus === option.key
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-foreground hover:bg-secondary/80',
            ]"
            @click="activeFocus = option.key"
          >
            {{ option.label }}
          </button>
        </div>

        <div class="my-4 border-t border-border" />

        <p class="mb-3 text-[11px] text-muted-foreground">Zusammenfassung</p>
        <div class="grid gap-2">
          <div class="rounded-md border border-border p-3">
            <p class="text-xs text-muted-foreground">Notizen</p>
            <p class="text-2xl font-semibold">
              {{ summaryCount(timeline?.summary.total) }}
            </p>
            <p
              v-if="timeline?.summary.hasMore"
              class="mt-1 text-[11px] text-muted-foreground"
            >
              Neueste {{ formatInt(timeline.summary.returned) }} angezeigt
            </p>
          </div>
          <div class="rounded-md border border-border p-3">
            <p class="text-xs text-muted-foreground">
              Positive Wirkung
              <span v-if="timeline?.summary.hasMore">(angezeigt)</span>
            </p>
            <p class="text-2xl font-semibold text-success">
              {{ summaryCount(timeline?.summary.positive) }}
            </p>
          </div>
          <div class="rounded-md border border-border p-3">
            <p class="text-xs text-muted-foreground">
              Noch ohne Ranking
              <span v-if="timeline?.summary.hasMore">(angezeigt)</span>
            </p>
            <p class="text-2xl font-semibold">
              {{ summaryCount(timeline?.summary.withoutRanking) }}
            </p>
          </div>
        </div>
      </aside>

      <section class="p-4">
        <p
          v-if="pending"
          class="py-10 text-center text-sm text-muted-foreground"
        >
          Notizen werden geladen
        </p>
        <p
          v-else-if="timelineError"
          class="rounded-md border border-border py-10 text-center text-sm text-destructive"
          role="alert"
        >
          Die Notizen konnten nicht geladen werden.
        </p>
        <div
          v-else-if="filteredAnnotations.length === 0"
          class="rounded-md border border-border py-10 text-center text-sm text-muted-foreground"
        >
          Keine Notizen gefunden.
        </div>
        <div v-else class="grid gap-3">
          <article
            v-for="annotation in filteredAnnotations"
            :key="annotation.id"
            class="grid gap-3 md:grid-cols-[92px_minmax(0,1fr)]"
          >
            <div class="pt-4 text-xs text-muted-foreground">
              {{ annotation.date }}
            </div>
            <div
              class="rounded-md border border-border bg-card p-4 transition-colors"
              :class="
                expandedAnnotationId === annotation.id
                  ? 'border-primary bg-primary/10'
                  : ''
              "
            >
              <div class="flex flex-wrap items-start justify-between gap-3">
                <button
                  type="button"
                  class="min-w-0 text-left"
                  @click="openAnnotation(annotation)"
                >
                  <h2 class="text-base font-semibold">
                    {{ annotation.note }}
                  </h2>
                  <p class="mt-1 text-xs text-muted-foreground">
                    {{ annotation.targetSummary.label }}
                  </p>
                </button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  @click="toggleExpanded(annotation.id)"
                >
                  Details
                </Button>
              </div>

              <div class="mt-3 grid gap-2 sm:grid-cols-3">
                <div class="rounded-md border border-border bg-background p-3">
                  <p class="text-[11px] text-muted-foreground">Status</p>
                  <p
                    class="mt-1 text-sm font-semibold"
                    :class="statusTone(annotation.summary.status)"
                  >
                    {{ annotation.summary.status }}
                  </p>
                </div>
                <div class="rounded-md border border-border bg-background p-3">
                  <p class="text-[11px] text-muted-foreground">Ø Position</p>
                  <p class="mt-1 text-sm font-semibold">
                    {{
                      formatOptionalPosition(annotation.summary.averagePosition)
                    }}
                  </p>
                </div>
                <div class="rounded-md border border-border bg-background p-3">
                  <p class="text-[11px] text-muted-foreground">Wirkung</p>
                  <p
                    class="mt-1 text-sm font-semibold"
                    :class="deltaTone(annotation.summary.positionDelta)"
                  >
                    {{ formatDelta(annotation.summary.positionDelta) }}
                  </p>
                </div>
              </div>

              <div
                v-if="expandedAnnotationId === annotation.id"
                class="mt-3 grid gap-4 border-t border-border pt-3 sm:grid-cols-2"
              >
                <div>
                  <p class="mb-2 text-xs font-semibold">Keywords</p>
                  <div class="grid gap-1.5">
                    <div
                      v-for="keyword in annotation.keywordDetails"
                      :key="keyword.value"
                      class="flex items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 text-xs"
                    >
                      <span class="truncate">{{ keyword.value }}</span>
                      <span
                        class="shrink-0"
                        :class="deltaTone(keyword.positionDelta)"
                      >
                        <template v-if="keyword.position !== null">
                          Pos.
                          {{ formatPosition(keyword.position) }}
                          · {{ formatDelta(keyword.positionDelta) }}
                        </template>
                        <template v-else>kein Ranking</template>
                      </span>
                    </div>
                  </div>
                </div>
                <div>
                  <p class="mb-2 text-xs font-semibold">Pages</p>
                  <div class="grid gap-1.5">
                    <div
                      v-for="page in annotation.pageDetails"
                      :key="page.value"
                      class="flex items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 text-xs"
                    >
                      <span class="truncate text-primary">{{
                        page.value
                      }}</span>
                      <span
                        class="shrink-0"
                        :class="deltaTone(page.clicksDeltaPercent)"
                      >
                        {{ formatClickDelta(page.clicksDeltaPercent) }}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </article>
        </div>
      </section>
    </div>

    <AppNoteCreateDialog
      v-model:open="createOpen"
      :project-id="projectId"
      @created="refreshTimeline()"
    />

    <AppAnnotationDetailModal
      v-model:open="modalOpen"
      v-model:selected-annotation-id="selectedAnnotationId"
      :annotations="modalAnnotations"
      :pending="savePending"
      :error-text="saveError"
      @save="saveAnnotation"
    />
  </main>
</template>
