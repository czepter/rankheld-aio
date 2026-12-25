<script setup lang="ts">
import { computed, ref, watch } from "vue";

import AppPaidActionConfirm from "~/components/app/PaidActionConfirm.vue";
import { usePaidAction } from "~/composables/usePaidAction";
import { useProjectEvents } from "~/composables/useProjectEvents";
import {
  CPC_RANGES,
  DIFFICULTY_RANGES,
  VOLUME_RANGES,
  formatFigure,
  parseRange,
} from "~/utils/research-keywords";
import { formatCpc } from "~/utils/research-ui";
import {
  emptyListState,
  filterQuery,
  isFiltered,
  listQuery,
  readListState,
  type SavedListState,
} from "~/utils/saved-keywords-list";
import type {
  KeywordTagUsageDto,
  RefreshEstimate,
  RefreshRunDto,
  SavedKeywordDto,
  SavedKeywordList,
  SavedKeywordSortKey,
  StartRefreshResult,
  TagInput,
} from "~~/shared/types/saved-keywords";
import type { ShownAmounts } from "~~/shared/utils/cost-estimate";
import {
  MAX_SAVED_KEYWORDS_PER_REQUEST,
  SAVED_KEYWORD_PAGE_SIZES,
} from "~~/shared/utils/saved-keywords";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.research.savedKeywords",
});

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const names = useMarketNames();

/* ---------- the list, driven by the URL ---------- */

const state = computed(() => readListState(route.query));
function patch(next: Partial<SavedListState>) {
  return router.replace({
    query: listQuery({
      ...state.value,
      /* Every other change starts at the first page. */
      page: 1,
      ...next,
    }),
  });
}

const {
  data: list,
  status,
  refresh: reload,
} = await useAsyncData(
  `saved-keywords:${projectId}`,
  () =>
    $fetch<SavedKeywordList>(`${base}/saved-keywords`, {
      query: listQuery(state.value),
      headers,
    }),
  { watch: [() => JSON.stringify(listQuery(state.value))] },
);
const { data: tagData, refresh: reloadTags } = await useAsyncData(
  `keyword-tags:${projectId}`,
  () => $fetch<KeywordTagUsageDto[]>(`${base}/keyword-tags`, { headers }),
  { default: () => [] as KeywordTagUsageDto[] },
);
const { data: defaults } = await useAsyncData(
  `serp-defaults:${projectId}`,
  () =>
    $fetch<{
      defaultSerpLocationCode: number | null;
      defaultSerpLanguageCode: string | null;
    }>(`${base}/serp-defaults`, { headers }),
);

const tags = computed(() => tagData.value ?? []);
const items = computed(() => list.value?.items ?? []);
const count = (value: number) => formatFigure(value, locale.value);
const pages = computed(() =>
  list.value
    ? Math.max(1, Math.ceil(list.value.total / list.value.pageSize))
    : 1,
);
const reloadAll = () => Promise.all([reload(), reloadTags()]);

/* ---------- search fields, written to the URL after a pause ---------- */

const texts = ref({ q: "", include: "", exclude: "" });
watch(
  state,
  (now) => {
    for (const key of ["q", "include", "exclude"] as const) {
      if (texts.value[key].trim() !== now[key]) texts.value[key] = now[key];
    }
  },
  { immediate: true },
);
let typing: ReturnType<typeof setTimeout> | undefined;
function type(key: "q" | "include" | "exclude", value: string) {
  texts.value[key] = value;
  clearTimeout(typing);
  typing = setTimeout(() => void patch({ ...texts.value }), 300);
}

const rangeLabel = (value: string, unit: (amount: number) => string) => {
  const { min, max } = parseRange(value);
  if (min !== undefined && max !== undefined) {
    return t("research.keywords.filters.between", {
      min: unit(min),
      max: unit(max),
    });
  }
  return min !== undefined
    ? t("research.keywords.filters.from", { value: unit(min) })
    : t("research.keywords.filters.upTo", { value: unit(max!) });
};
const rangeFilters = computed(() =>
  (
    [
      ["volume", VOLUME_RANGES, count],
      ["cpc", CPC_RANGES, (amount: number) => formatCpc(amount, locale.value)],
      ["difficulty", DIFFICULTY_RANGES, count],
    ] as const
  ).map(([key, values, unit]) => ({
    key,
    label: t(`research.keywords.columns.${key}`),
    options: values.map((value) => ({
      value,
      label: rangeLabel(value, unit),
    })),
  })),
);
const marketOptions = computed(() =>
  (list.value?.locations ?? []).map((code) => ({
    value: String(code),
    label: names.place(code),
  })),
);

const columns: { key: string; sort?: SavedKeywordSortKey; right?: boolean }[] =
  [
    { key: "keyword", sort: "keyword" },
    { key: "volume", sort: "volume", right: true },
    { key: "cpc", sort: "cpc", right: true },
    { key: "competition", sort: "competition", right: true },
    { key: "difficulty", sort: "difficulty", right: true },
    { key: "intent" },
    { key: "tags" },
    { key: "updated", sort: "updated" },
  ];
function sortBy(key: SavedKeywordSortKey) {
  const same = state.value.sort === key;
  const first = key === "keyword" || key === "difficulty" ? "asc" : "desc";
  const other = state.value.dir === "asc" ? "desc" : "asc";
  void patch({ sort: key, dir: same ? other : first });
}
const ariaSort = (key?: SavedKeywordSortKey) =>
  key && state.value.sort === key
    ? state.value.dir === "asc"
      ? "ascending"
      : "descending"
    : undefined;

const shortDay = (iso: string) =>
  new Intl.DateTimeFormat(locale.value, {
    day: "2-digit",
    month: "2-digit",
  }).format(new Date(iso));
const marketChip = (row: SavedKeywordDto) =>
  row.locationCode === defaults.value?.defaultSerpLocationCode
    ? null
    : names.place(row.locationCode);

/* ---------- selection, kept across pages ---------- */

const picked = ref(new Map<number, SavedKeywordDto>());
const selected = computed(() => [...picked.value.values()]);
const ids = computed(() => [...picked.value.keys()]);
const note = ref<string | null>(null);
const actionError = ref<string | null>(null);

function toggle(row: SavedKeywordDto) {
  const next = new Map(picked.value);
  if (!next.delete(row.id)) next.set(row.id, row);
  picked.value = next;
}
const pageSelected = computed(
  () =>
    items.value.length > 0 &&
    items.value.every((row) => picked.value.has(row.id)),
);
function togglePage() {
  const next = new Map(picked.value);
  const all = pageSelected.value;
  for (const row of items.value) {
    if (all) next.delete(row.id);
    else next.set(row.id, row);
  }
  picked.value = next;
}
const clearSelection = () => {
  picked.value = new Map();
  note.value = null;
  actionError.value = null;
};
/* Rows the filters no longer show would be changed unseen. */
watch(() => JSON.stringify(filterQuery(state.value)), clearSelection);
/* A reload brings new tags and markers to the picked rows. */
watch(items, (rows) => {
  if (!rows.some((row) => picked.value.has(row.id))) return;
  const next = new Map(picked.value);
  for (const row of rows) if (next.has(row.id)) next.set(row.id, row);
  picked.value = next;
});

/* ---------- tags of the selection ---------- */

const carried = computed(() =>
  tags.value.map((tag) => ({
    id: tag.id,
    with: selected.value.filter((row) =>
      row.tags.some((entry) => entry.id === tag.id),
    ).length,
  })),
);
const checkedTags = computed(() =>
  carried.value
    .filter((tag) => tag.with > 0 && tag.with === selected.value.length)
    .map((tag) => tag.id),
);
const partialTags = computed(() =>
  carried.value
    .filter((tag) => tag.with > 0 && tag.with < selected.value.length)
    .map((tag) => tag.id),
);

const busy = ref(false);
async function changeTags(change: { add?: TagInput[]; remove?: TagInput[] }) {
  busy.value = true;
  actionError.value = null;
  try {
    await $fetch(`${base}/saved-keywords/bulk-tags`, {
      method: "POST",
      body: { ids: ids.value, ...change },
    });
    await reloadAll();
    /* Rows of other pages are not reloaded: keep their chips right. */
    const fresh = new Map(items.value.map((row) => [row.id, row]));
    const next = new Map<number, SavedKeywordDto>();
    for (const [id, row] of picked.value) {
      const known = fresh.get(id);
      if (known) {
        next.set(id, known);
        continue;
      }
      const removed = change.remove ?? [];
      const added = tags.value.filter((tag) =>
        (change.add ?? []).some(
          (input) => input === tag.id || input === tag.name,
        ),
      );
      next.set(id, {
        ...row,
        tags: [
          ...row.tags.filter(
            (tag) =>
              !removed.includes(tag.id) &&
              !added.some((entry) => entry.id === tag.id),
          ),
          ...added,
        ],
      });
    }
    picked.value = next;
  } catch {
    actionError.value = t("research.saved.tags.failed");
  } finally {
    busy.value = false;
  }
}

/* ---------- copy, delete ---------- */

async function copy() {
  actionError.value = null;
  try {
    await navigator.clipboard.writeText(
      selected.value.map((row) => row.keyword).join("\n"),
    );
    const amount = selected.value.length;
    note.value = t("research.saved.copied", { count: amount }, amount);
  } catch {
    actionError.value = t("research.saved.copyFailed");
  }
}

const deleteOpen = ref(false);
async function remove() {
  busy.value = true;
  actionError.value = null;
  try {
    await $fetch(`${base}/saved-keywords/bulk-delete`, {
      method: "POST",
      body: { ids: ids.value },
    });
    deleteOpen.value = false;
    clearSelection();
    await reloadAll();
    /* The last page may be gone. */
    if (state.value.page > pages.value) await patch({ page: pages.value });
  } catch {
    deleteOpen.value = false;
    actionError.value = t("research.saved.delete.failed");
  } finally {
    busy.value = false;
  }
}

/* ---------- track ---------- */

const trackOpen = ref(false);
const trackRows = ref<SavedKeywordDto[]>([]);
const mixedMarkets = computed(
  () =>
    new Set(
      selected.value.map((row) => `${row.locationCode}|${row.languageCode}`),
    ).size > 1,
);
function openTracking() {
  note.value = null;
  if (mixedMarkets.value) {
    actionError.value = t("research.saved.mixedMarkets");
    return;
  }
  actionError.value = null;
  trackRows.value = selected.value;
  trackOpen.value = true;
}
async function tracked(keywords: string[]) {
  note.value = t(
    "research.keywords.track.done",
    { count: keywords.length },
    keywords.length,
  );
  await reload();
}

/* ---------- metric refresh ---------- */

const run = ref<RefreshRunDto | null>(null);
const running = computed(
  () => run.value?.status === "queued" || run.value?.status === "running",
);
async function readRun() {
  try {
    const answer = await $fetch<{ run: RefreshRunDto | null }>(
      `${base}/keyword-metrics/refresh`,
    );
    const was = running.value;
    run.value = answer.run?.target === "saved" ? answer.run : null;
    if (was && !running.value) await reload();
  } catch {
    /* The list stands; the next event asks again. */
  }
}
if (!import.meta.server) void readRun();
const { events } = useProjectEvents(projectId);
watch(
  () => events.value.filter((e) => e.type === "keyword-metrics-refresh").at(-1),
  (event) => {
    if (event) void readRun();
  },
);

const refreshQuote = ref<ShownAmounts<RefreshEstimate> | null>(null);
const refreshInput = () =>
  ids.value.length
    ? {
        target: "saved" as const,
        scope: "selection" as const,
        ids: ids.value,
      }
    : { target: "saved" as const, scope: "all" as const };

const paid = usePaidAction({
  projectId,
  input: refreshInput,
  estimate: async (body) => {
    const answer = await $fetch<ShownAmounts<RefreshEstimate>>(
      `${base}/keyword-metrics/estimate`,
      { method: "POST", body },
    );
    refreshQuote.value = answer;
    return answer;
  },
  run: (body, consent) =>
    $fetch<StartRefreshResult>(`${base}/keyword-metrics/refresh`, {
      method: "POST",
      body: {
        ...body,
        ...consent,
      },
    }),
  onDone: (result) => {
    if (result.started) run.value = result.run;
    else note.value = t("research.saved.refresh.allFresh");
  },
  errorText: (error) =>
    (error as { statusCode?: number }).statusCode === 409
      ? t("research.saved.refresh.open")
      : undefined,
});

const money = useMoney();
const refreshSubtitle = computed(() => {
  const quote = refreshQuote.value;
  if (!quote) return undefined;
  const keywords = t(
    "research.saved.refresh.keywords",
    { count: count(quote.keywords) },
    quote.keywords,
  );
  const price =
    quote.expectedUsd === null
      ? money.units(quote.units)
      : t("research.saved.refresh.expected", {
          amount: money.usd(quote.expectedUsd),
        });
  return [keywords, price].filter(Boolean).join(" · ");
});

/* ---------- import, tag management, SERP preview ---------- */

const importOpen = ref(false);
const manageOpen = ref(false);
function imported() {
  void reloadAll();
  void readRun();
}

const serp = ref<SavedKeywordDto | null>(null);
const serpOpen = ref(false);
function openSerp(row: SavedKeywordDto) {
  serp.value = row;
  serpOpen.value = true;
}

const exportAll = () => ({ query: filterQuery(state.value) });
const exportSelection = () => ({ ids: ids.value });
const tooManyPicked = computed(
  () => ids.value.length > MAX_SAVED_KEYWORDS_PER_REQUEST,
);

const chipClass = (active: boolean) => [
  "inline-flex h-8 cursor-pointer items-center gap-2 rounded-full px-3 text-[13.5px] whitespace-nowrap",
  active ? "bg-fg text-on-fg" : "bg-raised text-fg hover:bg-btn-hover",
];
const FIELD =
  "h-[34px] min-w-0 rounded-md border border-line bg-field px-3 text-sm text-fg placeholder:text-fg-3 focus-visible:outline-2 focus-visible:outline-ring/50";
const NUMBER = "px-3 py-2.5 text-right tabular-nums whitespace-nowrap";
const empty = emptyListState;
</script>

<template>
  <div class="flex flex-col gap-4 px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader :title="t('research.saved.title')">
      <template #actions>
        <div class="flex flex-col items-end gap-2.5 max-sm:items-start">
          <div class="flex flex-wrap items-start justify-end gap-2">
            <AppCapabilityGate
              capability="project.spend"
              :label="$t('research.saved.add')"
              ><RhButton data-add @click="importOpen = true">
                {{ $t("research.saved.add") }}
              </RhButton></AppCapabilityGate
            >
            <AppCapabilityGate
              capability="project.spend"
              :label="$t('research.saved.refresh.button')"
              ><RhButton
                variant="secondary"
                :disabled="!list?.count || !!paid.blocked || running"
                data-refresh
                @click="paid.open()"
              >
                {{ $t("research.saved.refresh.button") }}
              </RhButton></AppCapabilityGate
            >
            <AppRouteExportMenu
              :project-id="projectId"
              path="saved-keywords/export"
              :body="exportAll"
              :disabled="!list?.total"
            />
          </div>
          <div v-if="list" class="flex items-center gap-2 text-[13.5px]">
            <b class="font-medium text-fg tabular-nums">{{
              count(list.count)
            }}</b>
            <span class="text-fg-2">{{
              $t("research.saved.ofLimit", { limit: count(list.limit) })
            }}</span>
            <span class="w-40 shrink-0">
              <RhMeter :pct="(list.count / list.limit) * 100" />
            </span>
          </div>
        </div>
      </template>
    </RhPageHeader>

    <div class="sm:ml-auto sm:w-full sm:max-w-[640px]">
      <AppPaidActionConfirm
        :action="paid"
        :title="$t('research.saved.refresh.button')"
        :subtitle="refreshSubtitle"
        :verb="$t('research.saved.refresh.verb')"
        block-note
        up-to
      />
    </div>
    <p v-if="paid.blocked" class="text-[13.5px] text-fg-2" data-locked>
      {{ $t("research.saved.locked") }}
    </p>
    <p
      v-if="running"
      class="flex items-center gap-2 text-[13.5px] text-fg-2"
      role="status"
    >
      <Icon
        name="lucide:loader-circle"
        class="size-4 animate-spin"
        aria-hidden="true"
      />
      {{
        $t("research.saved.refresh.progress", {
          done: count(run!.done),
          total: count(run!.total),
        })
      }}
    </p>
    <p
      v-else-if="run?.status === 'failed'"
      class="text-[13.5px] text-red"
      role="alert"
    >
      {{
        run.errorCode === "spend_limit_reached"
          ? $t("research.saved.refresh.stoppedLimit")
          : $t("research.saved.refresh.failed")
      }}
    </p>

    <div
      v-if="status === 'error'"
      class="rounded-xl bg-red-bg px-5 py-6 text-center"
      role="alert"
    >
      <p class="text-fg">{{ $t("research.saved.loadFailed") }}</p>
      <RhButton variant="secondary" class="mt-3" @click="reload()">
        {{ $t("cost.confirm.retry") }}
      </RhButton>
    </div>

    <div
      v-else-if="!list"
      class="h-64 animate-pulse rounded-xl bg-card shadow-card"
      role="status"
      :aria-label="$t('research.keywords.loading')"
    />

    <div
      v-else-if="list.count === 0"
      class="rounded-xl bg-card px-5 py-12 text-center shadow-card"
      data-empty
    >
      <p class="font-medium text-fg">{{ $t("research.saved.empty.title") }}</p>
      <p class="mt-1 text-[13.5px] text-fg-2">
        {{ $t("research.saved.empty.text") }}
      </p>
      <div class="mt-4 flex flex-wrap justify-center gap-2">
        <RhButton :to="localePath(`/project/${projectId}/research/keywords`)">
          {{ $t("research.saved.empty.research") }}
        </RhButton>
        <AppCapabilityGate
          capability="project.spend"
          :label="$t('research.saved.empty.import')"
          ><RhButton variant="secondary" @click="importOpen = true">
            {{ $t("research.saved.empty.import") }}
          </RhButton></AppCapabilityGate
        >
      </div>
    </div>

    <template v-else>
      <div class="flex flex-wrap items-center gap-2" data-tag-chips>
        <button
          type="button"
          :class="chipClass(state.tag === '')"
          :aria-pressed="state.tag === ''"
          @click="patch({ tag: '' })"
        >
          {{ $t("research.saved.all") }}
          <span class="opacity-60">{{ count(list.count) }}</span>
        </button>
        <button
          v-for="tag in tags"
          :key="tag.id"
          type="button"
          :class="chipClass(state.tag === String(tag.id))"
          :aria-pressed="state.tag === String(tag.id)"
          @click="patch({ tag: String(tag.id) })"
        >
          {{ tag.name }}
          <span class="opacity-60">{{ count(tag.savedCount) }}</span>
        </button>
        <button
          type="button"
          :class="chipClass(state.tag === 'none')"
          :aria-pressed="state.tag === 'none'"
          @click="patch({ tag: 'none' })"
        >
          {{ $t("research.saved.untagged") }}
          <span class="opacity-60">{{ count(list.untagged) }}</span>
        </button>
        <AppCapabilityGate capability="project.write"
          ><button
            type="button"
            class="ml-1 cursor-pointer text-[13.5px] text-blue-ink underline underline-offset-2"
            @click="manageOpen = true"
          >
            {{ $t("research.saved.tags.manage") }}
          </button></AppCapabilityGate
        >
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <input
          type="search"
          :value="texts.q"
          :class="[FIELD, 'w-full sm:w-48']"
          :placeholder="$t('research.saved.search')"
          :aria-label="$t('research.saved.search')"
          @input="type('q', ($event.target as HTMLInputElement).value)"
        />
        <input
          type="search"
          :value="texts.include"
          :class="[FIELD, 'flex-1 sm:w-44 sm:flex-none']"
          :placeholder="$t('research.saved.include')"
          :aria-label="$t('research.saved.include')"
          @input="type('include', ($event.target as HTMLInputElement).value)"
        />
        <input
          type="search"
          :value="texts.exclude"
          :class="[FIELD, 'flex-1 sm:w-44 sm:flex-none']"
          :placeholder="$t('research.keywords.filters.exclude')"
          :aria-label="$t('research.keywords.filters.exclude')"
          @input="type('exclude', ($event.target as HTMLInputElement).value)"
        />
        <AppFilterSelect
          v-for="filter in rangeFilters"
          :key="filter.key"
          :model-value="state[filter.key]"
          :label="filter.label"
          :all-label="$t('research.keywords.filters.all')"
          :options="filter.options"
          @update:model-value="
            (value: string) => patch({ [filter.key]: value })
          "
        />
        <AppFilterSelect
          v-if="marketOptions.length > 1"
          :model-value="state.location"
          :label="$t('research.keywords.market')"
          :all-label="$t('research.keywords.filters.all')"
          :options="marketOptions"
          @update:model-value="(value: string) => patch({ location: value })"
        />
      </div>

      <p v-if="note" class="text-[13.5px] text-fg-2" role="status">
        {{ note }}
      </p>
      <p v-if="actionError" class="text-[13.5px] text-red" role="alert">
        {{ actionError }}
      </p>

      <div class="overflow-hidden rounded-xl bg-card shadow-card">
        <div
          v-if="list.total === 0 && isFiltered(state)"
          class="px-4 py-10 text-center"
          data-no-match
        >
          <p class="font-medium text-fg">
            {{ $t("research.keywords.noMatch.title") }}
          </p>
          <p class="mt-1 text-[13.5px] text-fg-2">
            {{ $t("research.saved.noMatch", { total: count(list.count) }) }}
          </p>
          <RhButton
            variant="secondary"
            class="mt-3"
            @click="patch({ ...empty(), pageSize: state.pageSize })"
          >
            {{ $t("research.keywords.noMatch.reset") }}
          </RhButton>
        </div>

        <template v-else>
          <div class="overflow-x-auto px-1.5">
            <table class="w-full min-w-[940px] text-sm">
              <thead>
                <tr class="border-b border-line text-[13px] text-fg-2">
                  <th class="w-10 px-2 py-3">
                    <input
                      type="checkbox"
                      class="size-4 accent-fg"
                      :checked="pageSelected"
                      :aria-label="$t('research.keywords.selection.all')"
                      @change="togglePage"
                    />
                  </th>
                  <th
                    v-for="column in columns"
                    :key="column.key"
                    class="px-3 py-3 font-medium whitespace-nowrap"
                    :class="column.right ? 'text-right' : 'text-left'"
                    :aria-sort="ariaSort(column.sort)"
                  >
                    <button
                      v-if="column.sort"
                      type="button"
                      class="cursor-pointer font-medium hover:text-fg"
                      @click="sortBy(column.sort)"
                    >
                      {{ $t(`research.keywords.columns.${column.key}`) }}
                      <span
                        v-if="state.sort === column.sort"
                        aria-hidden="true"
                      >
                        {{ state.dir === "asc" ? "↑" : "↓" }}
                      </span>
                    </button>
                    <template v-else>{{
                      $t(`research.keywords.columns.${column.key}`)
                    }}</template>
                  </th>
                  <th class="px-3 py-3">
                    <span class="sr-only">{{
                      $t("research.keywords.viewSerp")
                    }}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in items"
                  :key="row.id"
                  class="border-b border-line-soft last:border-b-0"
                  :class="picked.has(row.id) ? 'bg-blue/8' : ''"
                  data-row
                >
                  <td class="px-2 py-2.5">
                    <input
                      type="checkbox"
                      class="size-4 accent-fg"
                      :checked="picked.has(row.id)"
                      :aria-label="row.keyword"
                      @change="toggle(row)"
                    />
                  </td>
                  <td class="px-3 py-2.5">
                    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span class="text-fg">{{ row.keyword }}</span>
                      <RhChip v-if="marketChip(row)">{{
                        marketChip(row)
                      }}</RhChip>
                      <RhChip v-if="row.isTracked" tone="blue">{{
                        $t("research.keywords.tracked")
                      }}</RhChip>
                    </div>
                  </td>
                  <td :class="NUMBER">
                    {{ formatFigure(row.volume, locale) }}
                  </td>
                  <td :class="NUMBER">{{ formatCpc(row.cpc, locale) }}</td>
                  <td :class="NUMBER">
                    {{ formatFigure(row.competition, locale, 2) }}
                  </td>
                  <td :class="NUMBER">
                    <span class="inline-flex items-center justify-end gap-2.5">
                      {{ formatFigure(row.difficulty, locale) }}
                      <span
                        v-if="row.difficulty !== null"
                        class="h-1.5 w-8 overflow-hidden rounded-full bg-track"
                        aria-hidden="true"
                      >
                        <span
                          class="block h-full rounded-full bg-blue"
                          :style="{ width: `${row.difficulty}%` }"
                        />
                      </span>
                    </span>
                  </td>
                  <td class="px-3 py-2.5">
                    <RhChip v-if="row.intent">{{
                      $t(`intent.${row.intent}`)
                    }}</RhChip>
                  </td>
                  <td class="px-3 py-2.5">
                    <div class="flex flex-wrap gap-1.5">
                      <AppTagChip
                        v-for="tag in row.tags"
                        :key="tag.id"
                        :name="tag.name"
                        :color="tag.color"
                      />
                    </div>
                  </td>
                  <td class="px-3 py-2.5 whitespace-nowrap">
                    <span v-if="row.metricsFetchedAt" class="tabular-nums">{{
                      shortDay(row.metricsFetchedAt)
                    }}</span>
                    <span v-else class="text-fg-3">{{
                      $t("research.saved.noMetrics")
                    }}</span>
                  </td>
                  <td class="px-3 py-2.5 text-right whitespace-nowrap">
                    <AppCapabilityGate capability="project.spend"
                      ><button
                        type="button"
                        class="cursor-pointer text-[13.5px] text-blue-ink underline underline-offset-2"
                        @click="openSerp(row)"
                      >
                        {{ $t("research.keywords.viewSerp") }}
                      </button></AppCapabilityGate
                    >
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <ResearchPager
            :page="list.page"
            :total="list.total"
            :page-size="list.pageSize"
            :page-sizes="SAVED_KEYWORD_PAGE_SIZES"
            @update:page="(value: number) => patch({ page: value })"
            @update:page-size="(value: number) => patch({ pageSize: value })"
          />
        </template>
      </div>

      <div
        v-if="selected.length"
        class="sticky bottom-3 z-20 mx-auto flex max-w-full flex-wrap items-center justify-center gap-2 rounded-2xl border border-line bg-card px-4 py-2 shadow-md sm:rounded-full"
        data-tray
      >
        <span class="mr-2 text-[13.5px] text-fg">{{
          $t("research.keywords.selection.count", {
            count: count(selected.length),
          })
        }}</span>
        <AppCapabilityGate capability="project.write">
          <Popover>
            <PopoverTrigger as-child>
              <RhButton variant="secondary" :disabled="tooManyPicked">
                {{ $t("research.saved.tags.button") }}
              </RhButton>
            </PopoverTrigger>
            <PopoverContent side="top" class="w-72">
              <AppTagPicker
                :title="
                  t(
                    'research.saved.tags.for',
                    { count: selected.length },
                    selected.length,
                  )
                "
                :tags="tags"
                :checked="checkedTags"
                :partial="partialTags"
                :disabled="busy"
                @toggle="
                  (id: number, on: boolean) =>
                    changeTags(on ? { add: [id] } : { remove: [id] })
                "
                @create="(name: string) => changeTags({ add: [name] })"
              />
            </PopoverContent>
          </Popover>
        </AppCapabilityGate>
        <RhButton variant="secondary" data-copy @click="copy">
          {{ $t("research.saved.copy") }}
        </RhButton>
        <AppRouteExportMenu
          :project-id="projectId"
          path="saved-keywords/export"
          :body="exportSelection"
        />
        <AppCapabilityGate capability="project.spend"
          ><RhButton
            :disabled="!!paid.blocked || tooManyPicked"
            data-track
            @click="openTracking"
          >
            {{ $t("research.keywords.track.button") }}
          </RhButton></AppCapabilityGate
        >
        <AppCapabilityGate capability="project.write"
          ><RhButton
            variant="secondary"
            :disabled="tooManyPicked"
            data-delete
            @click="deleteOpen = true"
          >
            {{ $t("research.saved.delete.confirm") }}
          </RhButton></AppCapabilityGate
        >
        <button
          type="button"
          class="grid size-8 cursor-pointer place-items-center rounded-md bg-raised text-fg"
          :aria-label="$t('research.keywords.selection.clear')"
          @click="clearSelection"
        >
          <Icon name="lucide:x" class="size-4" aria-hidden="true" />
        </button>
      </div>
    </template>

    <Dialog v-model:open="deleteOpen">
      <DialogContent class="max-w-sm">
        <DialogHeader>
          <DialogTitle class="font-serif text-[21px] font-normal">{{
            t(
              "research.saved.delete.title",
              { count: count(selected.length) },
              selected.length,
            )
          }}</DialogTitle>
          <DialogDescription>{{
            $t("research.saved.delete.text")
          }}</DialogDescription>
        </DialogHeader>
        <div class="flex gap-2 border-t border-line pt-3">
          <button
            type="button"
            class="inline-flex h-[34px] cursor-pointer items-center rounded-md bg-red px-3.5 text-sm font-medium text-on-fg disabled:opacity-50"
            :disabled="busy"
            data-confirm-delete
            @click="remove"
          >
            {{ $t("research.saved.delete.confirm") }}
          </button>
          <RhButton variant="secondary" @click="deleteOpen = false">
            {{ $t("cost.confirm.cancel") }}
          </RhButton>
        </div>
      </DialogContent>
    </Dialog>

    <AppKeywordImportDialog
      v-model:open="importOpen"
      :project-id="projectId"
      :location-code="defaults?.defaultSerpLocationCode ?? null"
      :language-code="defaults?.defaultSerpLanguageCode ?? null"
      :tags="tags"
      :run="run"
      @imported="imported"
    />
    <AppTagManageDialog
      v-model:open="manageOpen"
      :project-id="projectId"
      :tags="tags"
      @changed="reloadAll"
    />
    <AppResearchTrackDialog
      v-if="trackOpen && trackRows.length"
      v-model:open="trackOpen"
      :project-id="projectId"
      :keywords="trackRows.map((row) => row.keyword)"
      :location-code="trackRows[0]!.locationCode"
      :language-code="trackRows[0]!.languageCode"
      :subtitle="
        t(
          'research.saved.trackSubtitle',
          { count: trackRows.length },
          trackRows.length,
        )
      "
      @tracked="tracked"
    />
    <AppSerpPreviewPanel
      v-if="serp"
      v-model:open="serpOpen"
      :project-id="projectId"
      :keyword="serp.keyword"
      :location-code="serp.locationCode"
      :language-code="serp.languageCode"
      @saved="reload()"
      @tracked="reload()"
    />
  </div>
</template>
