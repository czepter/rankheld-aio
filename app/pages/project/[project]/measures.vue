<script setup lang="ts">
import type { MeasurePatch } from "~/composables/useMeasureActions";
import { measureListKey } from "~/composables/useMeasureCount";
import { toIsoDay } from "~/utils/iso-day";
import {
  aggregateEffect,
  groupMeasures,
  keywordOptions,
  matchesMeasure,
  measureQuery,
  measurePageLabel,
  pageOptions,
  parseMeasureQuery,
  tileCounts,
  visibleMeasures,
  type MeasureFilters,
} from "~/utils/measures";
import { displayDomain } from "~/utils/prototype-format";
import { sectionState } from "~/utils/section-state";
import type {
  MeasureDto,
  MeasuresResponse,
  MeasureStatus,
} from "~~/shared/types/measures";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.recommendations.mine",
});

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const { $toast } = useNuxtApp();
const projectId = route.params.project as string;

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
const domain = computed(() => displayDomain(project.value?.domain ?? ""));

useHead({ title: () => t("measures.list.title") });

const today = toIsoDay(new Date());

/* ── Data ────────────────────────────────────────────────────────────── */

const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const { data, status, refresh } = await useAsyncData(
  measureListKey(projectId),
  () =>
    $fetch<MeasuresResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/measures`,
      { headers },
    ),
  { default: () => null },
);
const state = computed(() => sectionState(status.value, data.value));

/* Stored changes land here at once; the next load replaces all of it. */
const items = ref<MeasureDto[]>(data.value?.measures ?? []);
watch(data, (next) => {
  items.value = next?.measures ?? [];
  held.value = {};
});

function upsert(measure: MeasureDto) {
  items.value = items.value.some((item) => item.id === measure.id)
    ? items.value.map((item) => (item.id === measure.id ? measure : item))
    : [measure, ...items.value];
}

/* ── Filters, all in the URL except the search ───────────────────────── */

const parsed = computed(() => parseMeasureQuery(route.query));
const search = ref("");
const filters = computed<MeasureFilters>(() => ({
  ...parsed.value.filters,
  search: search.value,
}));

/* A measure ticked off just now stays in its former group until the filter
   changes or the list is loaded again. */
const held = ref<Record<string, MeasureStatus>>({});
const picked = ref<string | null>(null);

/* Searching the bar changes what the list holds like any filter does. Done
   where the user types, not in a watcher: a measure that was just created
   clears the search itself and must stay the one in the detail. */
function onSearch(value: string) {
  search.value = value;
  held.value = {};
  picked.value = null;
  if (parsed.value.measure) go(parsed.value.filters, null);
}

function setFilters(next: Omit<MeasureFilters, "search">) {
  held.value = {};
  picked.value = null;
  go(next, null);
}
const change = (patch: Partial<MeasureFilters>) => {
  const { search: nextSearch, ...rest } = patch;
  if (nextSearch !== undefined) search.value = nextSearch;
  setFilters({ ...parsed.value.filters, ...rest });
};
function resetFilters() {
  search.value = "";
  setFilters(parseMeasureQuery({}).filters);
}

const visible = computed(() =>
  visibleMeasures(items.value, filters.value, held.value),
);
const groups = computed(() => groupMeasures(visible.value, held.value));
const counts = computed(() => tileCounts(items.value, today));
const effect = computed(() => aggregateEffect(items.value, today));
const hasDone = computed(() =>
  items.value.some((item) => item.status === "done"),
);

const keywords = computed(() =>
  keywordOptions(items.value, parsed.value.filters.keyword),
);
const pages = computed(() =>
  pageOptions(
    items.value,
    (url) => measurePageLabel(url, domain.value),
    parsed.value.filters.page,
  ),
);

/* ── Selection: beside the list on wide screens, instead of it else ──── */

const detailOpen = ref(false);
const doneOpen = ref(false);
/* With nothing done any more there is no panel and no tile to close it. */
watch(hasDone, (any) => {
  if (!any) doneOpen.value = false;
});
/* Without a pick the first row shown is the one in the detail. */
const selected = computed(
  () =>
    items.value.find((item) => item.id === picked.value) ??
    groups.value[0]?.items[0] ??
    null,
);

/* The measure of an address that arrived from outside while the list did not
   hold it yet; it is selected once the list does. */
const awaiting = ref<string | null>(null);

/* Every address the page writes itself, as the measure it names, oldest first.
   A navigation resolves later, and an older one may land after a newer one
   was started: what is on this list is the page's own doing, anything else
   came from outside (a link, the back button). An entry whose address never
   changes the measure stays until the next change of it clears the list. */
const written: (string | null)[] = [];

/* The one way the page writes the address. */
function go(filters: Omit<MeasureFilters, "search">, id: string | null) {
  written.push(id);
  awaiting.value = null;
  void router.replace({ query: measureQuery(filters, id) });
}

/* The address names the measure in the detail, so a reload or a copied link
   opens the same one. */
function writeMeasure(id: string | null) {
  go(parsed.value.filters, id);
}

/* A change must not move the detail to whatever the sort puts first then. */
function pin(id: string) {
  if (selected.value?.id === id) picked.value = id;
}

function closeDetail() {
  detailOpen.value = false;
  if (parsed.value.measure) writeMeasure(null);
}
const top = ref<HTMLElement | null>(null);
const detail = ref<HTMLElement | null>(null);
const panel = ref<{ focusHeading: () => void } | null>(null);

async function open(id: string) {
  picked.value = id;
  detailOpen.value = true;
  writeMeasure(id);
  await nextTick();
  /* Only where the panel takes the list's place. */
  if (window.matchMedia("(max-width: 1279px)").matches) {
    top.value?.scrollIntoView({ block: "start" });
    panel.value?.focusHeading();
  }
}

/* The panel of the "Erledigt" tile sits above the list: bring the detail
   into view when a row of it is picked. */
async function openFromDone(id: string) {
  await open(id);
  detail.value?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

/* A measure the filters hide is shown anyway: first by widening the status,
   and if something else hides it, by clearing every filter. */
function reveal(id: string) {
  const measure = items.value.find((item) => item.id === id);
  if (!measure) return;
  picked.value = id;
  const current = filters.value;
  if (matchesMeasure(measure, current)) {
    if (parsed.value.measure !== id) writeMeasure(id);
    return;
  }
  const widened = { ...parsed.value.filters, status: "all" as const };
  const stillHidden = !matchesMeasure(measure, {
    ...widened,
    search: search.value,
  });
  if (stillHidden) search.value = "";
  go(
    stillHidden ? { ...parseMeasureQuery({}).filters, status: "all" } : widened,
    id,
  );
}

/* `?measure=<id>` selects that measure, on a phone with its detail open. The
   address is only rewritten in the browser. */
function arrive(id: string) {
  if (!items.value.some((item) => item.id === id)) {
    awaiting.value = id;
    return;
  }
  awaiting.value = null;
  picked.value = id;
  detailOpen.value = true;
  if (import.meta.client) reveal(id);
}

/* Only a change of the address itself counts, never a change of the list. */
watch(
  () => parsed.value.measure ?? null,
  (id, former) => {
    const own = written.indexOf(id);
    if (own >= 0) {
      written.splice(0, own + 1);
      return;
    }
    written.length = 0;
    if (id) {
      arrive(id);
      return;
    }
    awaiting.value = null;
    /* The measure left the address from outside, a link to the bare list: the
       list starts over, on a phone back at the list. */
    if (former) {
      detailOpen.value = false;
      picked.value = null;
      held.value = {};
      search.value = "";
    }
  },
  { immediate: true },
);

/* An address that came before its measure is in the list. */
watch(
  () => items.value.length,
  () => {
    if (awaiting.value) arrive(awaiting.value);
  },
);

/* ── Changes: stored first, shown after; a failure shows the old value ── */

const actions = useMeasureActions(projectId);
const failures = ref(0);

/* Changes of one measure run one after the other, those of different measures
   side by side. */
const saving = ref<string[]>([]);
const chains = new Map<string, Promise<void>>();
const isSaving = (id: string) => saving.value.includes(id);

function enqueue(id: string, job: () => Promise<void>) {
  saving.value = [...saving.value, id];
  const next = (chains.get(id) ?? Promise.resolve()).then(job).finally(() => {
    const index = saving.value.indexOf(id);
    saving.value = saving.value.filter((_, at) => at !== index);
    if (chains.get(id) === next) chains.delete(id);
  });
  chains.set(id, next);
  return next;
}

function applied(next: MeasureDto, former: MeasureStatus) {
  upsert(next);
  if (next.status === "done" && former !== "done") {
    held.value = { ...held.value, [next.id]: former };
  } else if (next.status !== "done") {
    const { [next.id]: _gone, ...rest } = held.value;
    held.value = rest;
  }
}

const statusOf = (measure: MeasureDto) =>
  items.value.find((item) => item.id === measure.id)?.status ?? measure.status;

async function store(measure: MeasureDto, body: MeasurePatch) {
  try {
    applied(await actions.patch(measure.id, body), statusOf(measure));
  } catch (error) {
    console.error("Failed to save measure", error);
    failures.value += 1;
    $toast.error(t("measures.common.saveFailed"));
  }
}

function save(measure: MeasureDto, body: MeasurePatch) {
  pin(measure.id);
  return enqueue(measure.id, () => store(measure, body));
}

/* A second tick of the same measure while it saves would send it twice. */
function tick(measure: MeasureDto) {
  if (isSaving(measure.id)) return;
  pin(measure.id);
  return enqueue(measure.id, async () => {
    if (measure.status === "done") {
      await store(measure, { status: "planned" });
      return;
    }
    await actions.complete(measure, (next) => applied(next, statusOf(measure)));
  });
}

/* ── The drawer ──────────────────────────────────────────────────────── */

const drawerOpen = ref(false);
const editing = ref<MeasureDto | null>(null);

function openDrawer(measure: MeasureDto | null) {
  if (measure) pin(measure.id);
  editing.value = measure;
  drawerOpen.value = true;
}

/* A new measure is shown; an edited one stays where it was, whatever the
   filters are. */
function saved({ measure }: { measure: MeasureDto }) {
  const former = items.value.find((item) => item.id === measure.id)?.status;
  if (former === undefined) {
    upsert(measure);
    reveal(measure.id);
    return;
  }
  applied(measure, former);
  pin(measure.id);
}

/* ── Header and footer ───────────────────────────────────────────────── */

const listEmpty = computed(
  () => state.value === "ready" && items.value.length === 0,
);
const summary = computed(() =>
  items.value.length === 0
    ? undefined
    : t("measures.list.summary", {
        active: counts.value.active,
        done: counts.value.done,
      }),
);
const footer = computed(() => {
  const justDone = visible.value.filter(
    (item) => item.id in held.value && item.status === "done",
  ).length;
  return justDone > 0
    ? t("measures.list.held", { active: counts.value.active, done: justDone })
    : t(
        "measures.list.count",
        { count: visible.value.length },
        visible.value.length,
      );
});
</script>

<template>
  <div ref="top" class="scroll-mt-4 px-4 pt-6 pb-14 md:px-[34px] md:pt-[30px]">
    <button
      v-if="detailOpen && selected"
      type="button"
      class="mb-3 flex cursor-pointer items-center gap-1 text-sm text-fg-2 hover:text-fg xl:hidden"
      @click="closeDetail"
    >
      <Icon name="lucide:chevron-left" class="size-4" aria-hidden="true" />
      {{ $t("measures.list.back") }}
    </button>

    <div :class="detailOpen ? 'hidden xl:block' : ''">
      <RhPageHeader :title="t('measures.list.title')" :description="summary">
        <template v-if="!listEmpty" #actions>
          <AppCapabilityGate
            capability="project.write"
            :label="$t('measures.list.create')"
          >
            <RhButton @click="openDrawer(null)">
              <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
              {{ $t("measures.list.create") }}
            </RhButton>
          </AppCapabilityGate>
        </template>
      </RhPageHeader>

      <div v-if="state === 'ready'" class="mt-6">
        <AppMeasureTiles
          v-model:open="doneOpen"
          :counts="counts"
          :effect="effect"
          :can-open="hasDone"
        >
          <AppMeasureDone
            :project-id="projectId"
            :measures="items"
            :selected-id="selected?.id ?? null"
            :today="today"
            :domain="domain"
            @select="openFromDone"
          />
        </AppMeasureTiles>
      </div>

      <div v-if="state === 'ready' && items.length > 0" class="mt-6">
        <AppMeasureFilters
          :search="search"
          :filters="filters"
          :keywords="keywords"
          :pages="pages"
          @update:search="onSearch"
          @change="change"
        />
      </div>
    </div>

    <div class="mt-3.5">
      <div
        v-if="state === 'loading'"
        class="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_520px]"
        role="status"
      >
        <span class="sr-only">{{ $t("measures.list.loading") }}</span>
        <div class="rounded-xl bg-card shadow-card" aria-hidden="true">
          <div
            v-for="index in 6"
            :key="index"
            class="flex items-center gap-4 border-b border-line-soft px-5 py-4 last:border-b-0"
          >
            <span class="h-3.5 flex-1 animate-pulse rounded bg-raised" />
            <span class="h-3.5 w-20 animate-pulse rounded bg-raised" />
          </div>
        </div>
        <div
          class="hidden h-80 animate-pulse rounded-xl bg-card shadow-card xl:block"
          aria-hidden="true"
        />
      </div>
      <AppChanceState
        v-else-if="state === 'failed'"
        :title="$t('measures.list.failed')"
      >
        <RhButton variant="secondary" @click="refresh()">
          {{ $t("measures.list.retry") }}
        </RhButton>
      </AppChanceState>
      <AppChanceState
        v-else-if="items.length === 0"
        :title="$t('measures.list.empty.title')"
      >
        <AppCapabilityGate
          capability="project.write"
          :label="$t('measures.list.create')"
        >
          <RhButton @click="openDrawer(null)">
            <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
            {{ $t("measures.list.create") }}
          </RhButton>
        </AppCapabilityGate>
        <RhButton
          variant="secondary"
          :to="localePath(`/project/${projectId}/serp-tracking/keywords`)"
        >
          {{ $t("measures.list.empty.keywords") }}
        </RhButton>
      </AppChanceState>
      <AppChanceState
        v-else-if="visible.length === 0 && !selected"
        :title="$t('measures.list.filters.noHit')"
      >
        <RhButton variant="secondary" @click="resetFilters">
          {{ $t("measures.list.filters.reset") }}
        </RhButton>
      </AppChanceState>
      <div
        v-else
        class="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_520px]"
      >
        <div :class="detailOpen ? 'hidden xl:block' : ''">
          <AppChanceState
            v-if="visible.length === 0"
            :title="$t('measures.list.filters.noHit')"
          >
            <RhButton variant="secondary" @click="resetFilters">
              {{ $t("measures.list.filters.reset") }}
            </RhButton>
          </AppChanceState>
          <AppMeasureList
            v-else
            :groups="groups"
            :selected-id="selected?.id ?? null"
            :domain="domain"
            :busy-ids="saving"
            :footer="footer"
            @select="open"
            @tick="tick"
          />
        </div>
        <div
          v-if="selected"
          ref="detail"
          class="min-w-0"
          :class="detailOpen ? '' : 'hidden xl:block'"
        >
          <AppMeasurePanel
            ref="panel"
            :key="selected.id"
            :measure="selected"
            :project-id="projectId"
            :domain="domain"
            :today="today"
            :saving="isSaving(selected.id)"
            :failures="failures"
            @status="save(selected, { status: $event })"
            @priority="save(selected, { priority: $event })"
            @done-on="save(selected, { doneOn: $event })"
            @edit="openDrawer(selected)"
          />
        </div>
      </div>
    </div>

    <AppCapabilityGate capability="project.write">
      <AppMeasureDrawer
        v-model:open="drawerOpen"
        :project-id="projectId"
        :measure="editing"
        :domain="domain"
        @saved="saved"
      />
    </AppCapabilityGate>
  </div>
</template>
