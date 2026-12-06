<script setup lang="ts">
import { statusTone } from "~/utils/audit-model";
import {
  nextSort,
  pagesSearch,
  type PageSort,
  type PagesView,
} from "~/utils/audit-results";
import { formatCount } from "~/utils/detail-format";
import { projectPagePath } from "~/utils/project-page-paths";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import type {
  AuditPageDto,
  AuditPageList,
  AuditRunDto,
} from "~~/shared/types/audit";

/*
 * The pages of an ended run. Filtered and sorted by the server over all of
 * them, fifty at a time.
 */
const props = defineProps<{
  projectId: string;
  run: AuditRunDto;
  view: PagesView;
}>();
const emit = defineEmits<{
  view: [query: Record<string, string | undefined>];
  /** How many pages the filters match. */
  total: [total: number];
}>();
const selected = defineModel<number[]>("selected", { required: true });

const localePath = useLocalePath();

const base = `/api/projects/${encodeURIComponent(props.projectId)}/audit/runs/${encodeURIComponent(props.run.cuid)}/pages`;

const pages = ref<AuditPageDto[]>([]);
const cursor = ref<number | null>(null);
const total = ref(0);
const state = ref<"loading" | "ready" | "failed">("loading");
let generation = 0;

async function load(reset: boolean) {
  const mine = reset ? (generation += 1) : generation;
  state.value = "loading";
  try {
    const answer = await $fetch<AuditPageList>(
      `${base}?${pagesSearch(props.view, reset ? null : cursor.value)}`,
    );
    // A filter changed while this was on the way.
    if (mine !== generation) return;
    pages.value = reset ? answer.pages : [...pages.value, ...answer.pages];
    cursor.value = answer.nextCursor;
    total.value = answer.total;
    emit("total", answer.total);
    state.value = "ready";
  } catch {
    if (mine === generation) state.value = "failed";
  }
}

const viewKey = computed(() => pagesSearch(props.view, null));
onMounted(() => load(true));
watch(viewKey, () => {
  selected.value = [];
  load(true);
});

/* The search is sent once the typing pauses. */
const search = ref(props.view.filters.q ?? "");
let typing: ReturnType<typeof setTimeout> | null = null;
watch(search, (value) => {
  if (typing) clearTimeout(typing);
  typing = setTimeout(() => emit("view", { q: value || undefined }), 300);
});
onBeforeUnmount(() => {
  if (typing) clearTimeout(typing);
});

const select = (key: string, event: Event) =>
  emit("view", {
    [key]: (event.target as HTMLSelectElement).value || undefined,
  });
const toggleFilter = (key: "missingAlt" | "slow") =>
  emit("view", {
    [key]: props.view.filters[key] ? undefined : "true",
  });

const columns: Array<{ key: PageSort; label: string; right?: boolean }> = [
  { key: "url", label: "audit.pages.url" },
  { key: "status", label: "audit.pages.status" },
  { key: "title", label: "audit.pages.title" },
  { key: "h1", label: "audit.panel.h1", right: true },
  { key: "words", label: "audit.pages.words", right: true },
  { key: "images", label: "audit.pages.images", right: true },
  { key: "responseTime", label: "audit.pages.responseTime", right: true },
  { key: "clicks", label: "audit.pages.clicks", right: true },
];
const sort = (key: PageSort) => emit("view", nextSort(props.view, key));
const ariaSort = (key: PageSort) =>
  props.view.sort !== key
    ? undefined
    : props.view.direction === "asc"
      ? "ascending"
      : "descending";

const allSelected = computed(
  () =>
    pages.value.length > 0 &&
    pages.value.every((page) => selected.value.includes(page.id)),
);
const toggleAll = () => {
  selected.value = allSelected.value ? [] : pages.value.map((page) => page.id);
};

const panelPage = ref<AuditPageDto | null>(null);
const panel = ref(false);

const pageLink = (page: AuditPageDto) =>
  localePath(
    projectPagePath(props.projectId, { id: page.pageCuid!, url: page.url }),
  );

function showPanel(page: AuditPageDto) {
  panelPage.value = page;
  panel.value = true;
}

/* A click anywhere in the row, unless it was meant for a control in it. */
function openRow(page: AuditPageDto, event: MouseEvent) {
  if ((event.target as HTMLElement).closest("a, button, input")) return;
  if (page.pageCuid) navigateTo(pageLink(page));
  else showPanel(page);
}

const path = (url: string) =>
  displayProjectRelativeUrl(url, props.run.startUrl);
const count = (value: number | null) =>
  value === null ? "—" : formatCount(value);
const images = (page: AuditPageDto) =>
  page.imageCount === null
    ? "—"
    : `${formatCount(page.imageCount)} (${formatCount(page.imagesMissingAlt ?? 0)})`;

const head = "px-3 py-2.5 font-medium whitespace-nowrap";
const cell = "px-3 py-2.5 whitespace-nowrap";
const filterClass =
  "inline-flex h-[34px] items-center gap-2 rounded-md bg-raised pr-1 pl-3 text-[13.5px] text-fg-3";
const selectClass = "h-7 cursor-pointer rounded-[6px] bg-raised text-fg";
const chipClass = (on: boolean | undefined) => [
  "h-[34px] cursor-pointer rounded-md border px-3 text-[13.5px]",
  on
    ? "border-fg bg-seg-on text-fg"
    : "border-transparent bg-raised text-fg-2 hover:text-fg",
];
</script>

<template>
  <div>
    <RhFilterBar class="mb-4">
      <RhSearchField v-model="search" :label="$t('audit.filter.search')" />
      <label :class="filterClass">
        {{ $t("audit.pages.status") }}
        <select
          :class="selectClass"
          :value="view.filters.status ?? ''"
          @change="select('status', $event)"
        >
          <option value="">{{ $t("audit.filter.all") }}</option>
          <option v-for="status in [2, 3, 4, 5]" :key="status" :value="status">
            {{ status }}xx
          </option>
        </select>
      </label>
      <label :class="filterClass">
        {{ $t("audit.pages.result") }}
        <select
          :class="selectClass"
          :value="view.filters.result ?? ''"
          @change="select('result', $event)"
        >
          <option value="">{{ $t("audit.filter.all") }}</option>
          <option
            v-for="result in [
              'fetched',
              'redirected',
              'error_http',
              'error_network',
              'blocked',
              'rate_limited',
              'non_html',
            ]"
            :key="result"
            :value="result"
          >
            {{ $t(`audit.result.${result}`) }}
          </option>
        </select>
      </label>
      <label :class="filterClass">
        {{ $t("audit.pages.words") }}
        <select
          :class="selectClass"
          :value="view.filters.words ?? ''"
          @change="select('words', $event)"
        >
          <option value="">{{ $t("audit.filter.all") }}</option>
          <option value="thin">{{ $t("audit.filter.thin") }}</option>
          <option value="medium">{{ $t("audit.filter.medium") }}</option>
          <option value="long">{{ $t("audit.filter.long") }}</option>
        </select>
      </label>
      <button
        type="button"
        :class="chipClass(view.filters.missingAlt)"
        :aria-pressed="!!view.filters.missingAlt"
        @click="toggleFilter('missingAlt')"
      >
        {{ $t("audit.filter.missingAlt") }}
      </button>
      <button
        type="button"
        :class="chipClass(view.filters.slow)"
        :aria-pressed="!!view.filters.slow"
        @click="toggleFilter('slow')"
      >
        {{ $t("audit.filter.slow") }}
      </button>
    </RhFilterBar>

    <div class="overflow-hidden rounded-xl bg-card shadow-card">
      <div v-if="pages.length" class="relative overflow-x-auto">
        <table class="w-full text-sm text-fg">
          <thead>
            <tr class="border-b border-line text-left text-[13px] text-fg-2">
              <th :class="[head, 'w-8']">
                <input
                  type="checkbox"
                  class="size-4 cursor-pointer align-middle accent-[var(--fg)]"
                  :checked="allSelected"
                  :aria-label="$t('audit.pages.selectAll')"
                  @change="toggleAll"
                />
              </th>
              <th
                v-for="column in columns"
                :key="column.key"
                :class="[head, column.right ? 'text-right' : '']"
                :aria-sort="ariaSort(column.key)"
              >
                <button
                  type="button"
                  class="cursor-pointer hover:text-fg"
                  :class="view.sort === column.key ? 'text-fg' : ''"
                  @click="sort(column.key)"
                >
                  {{ $t(column.label) }}
                  <span v-if="view.sort === column.key" aria-hidden="true">
                    {{ view.direction === "asc" ? "↑" : "↓" }}
                  </span>
                </button>
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-soft">
            <tr
              v-for="page in pages"
              :key="page.id"
              class="cursor-pointer hover:bg-btn-hover/40"
              @click="openRow(page, $event)"
            >
              <td :class="cell">
                <input
                  v-model="selected"
                  type="checkbox"
                  class="size-4 cursor-pointer align-middle accent-[var(--fg)]"
                  :value="page.id"
                  :aria-label="
                    $t('audit.pages.select', { url: path(page.url) })
                  "
                />
              </td>
              <td :class="cell">
                <NuxtLink
                  v-if="page.pageCuid"
                  :to="pageLink(page)"
                  class="block max-w-[260px] truncate font-mono text-[13px] hover:underline"
                  :title="page.url"
                >
                  {{ path(page.url) }}
                </NuxtLink>
                <button
                  v-else
                  type="button"
                  class="block max-w-[260px] cursor-pointer truncate text-left font-mono text-[13px] hover:underline"
                  :title="page.url"
                  @click="showPanel(page)"
                >
                  {{ path(page.url) }}
                </button>
              </td>
              <td :class="cell">
                <RhChip
                  v-if="page.statusCode !== null"
                  :tone="statusTone(page.statusCode)"
                >
                  {{ page.statusCode }}
                </RhChip>
                <span v-else class="text-fg-3">
                  {{ $t(`audit.result.${page.crawlResult}`) }}
                </span>
              </td>
              <td :class="cell">
                <span
                  class="block max-w-[230px] truncate"
                  :title="page.title ?? undefined"
                >
                  {{ page.title || "—" }}
                </span>
              </td>
              <td :class="[cell, 'text-right tabular-nums']">
                {{ count(page.h1Count) }}
              </td>
              <td :class="[cell, 'text-right tabular-nums']">
                {{ count(page.wordCount) }}
              </td>
              <td :class="[cell, 'text-right tabular-nums']">
                {{ images(page) }}
              </td>
              <td :class="[cell, 'text-right tabular-nums']">
                {{
                  page.responseTimeMs === null
                    ? "—"
                    : `${formatCount(page.responseTimeMs)} ms`
                }}
              </td>
              <td :class="[cell, 'text-right tabular-nums']">
                {{
                  page.clicks28d === null ? "–" : formatCount(page.clicks28d)
                }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div
        class="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-[13px] text-fg-2"
        :class="pages.length ? 'border-t border-line' : ''"
      >
        <span v-if="state === 'failed'" role="alert">
          {{ $t("list.failed") }}
        </span>
        <span v-else-if="state === 'loading'" role="status">
          {{ $t("list.loading") }}
        </span>
        <span v-else-if="!pages.length">{{ $t("audit.pages.none") }}</span>
        <span v-else>
          {{
            $t("audit.pages.shown", {
              shown: formatCount(pages.length),
              total: formatCount(total),
            })
          }}
        </span>
        <RhButton
          v-if="state === 'failed'"
          variant="secondary"
          @click="load(pages.length === 0)"
        >
          {{ $t("detail.common.retry") }}
        </RhButton>
        <RhButton
          v-else-if="cursor"
          variant="secondary"
          :disabled="state === 'loading'"
          @click="load(false)"
        >
          {{ $t("audit.pages.more") }}
        </RhButton>
      </div>
    </div>
    <p class="mt-3.5 text-[13px] text-fg-2">{{ $t("audit.pages.footnote") }}</p>

    <AppAuditPagePanel
      v-model:open="panel"
      :page="panelPage"
      :start-url="run.startUrl"
    />
  </div>
</template>
