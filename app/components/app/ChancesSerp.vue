<script setup lang="ts">
/* The "SERP-Keywords" tab: tracked keywords on position 4 to 20. */
import { formatInt } from "~/utils/prototype-format";
import {
  CHANGE_CLASS,
  serpKeywordParts,
  serpPositionChange,
} from "~/utils/search-chances";
import { sectionState } from "~/utils/section-state";
import type {
  SerpOpportunitiesResponse,
  SerpOpportunityRow,
} from "~~/shared/types/serp-opportunities";
import type { StrikingDistanceSerpDevice } from "~~/shared/types/striking-distance";
import {
  SERP_KEYWORD_LIMIT,
  SERP_KEYWORD_SORTS,
} from "~~/shared/utils/serp-keyword-score";

const PAGE_SIZE = 50;

const props = defineProps<{ projectId: string; domain: string }>();
const emit = defineEmits<{ measured: [lastMeasuredAt: string | null] }>();

/* In the page, because the export button in the header needs them. */
const search = defineModel<string>("search", { required: true });
const device = defineModel<string>("device", { required: true });
const location = defineModel<string>("location", { required: true });
const group = defineModel<string>("group", { required: true });
const sort = defineModel<string>("sort", { required: true });

const { t, locale } = useI18n();

const listQuery = computed(() => {
  const params = new URLSearchParams({ sort: sort.value });
  if (device.value) params.set("device", device.value);
  if (location.value) params.set("location", location.value);
  if (group.value) params.set("group", group.value);
  return params.toString();
});

const { data, status, refresh } =
  await useSectionResource<SerpOpportunitiesResponse>(
    props.projectId,
    "search-console/opportunities/serp-keywords",
    computed(() => `${listQuery.value}&limit=${PAGE_SIZE}&offset=0`),
  );
const state = computed(() => sectionState(status.value, data.value));

const more = ref<SerpOpportunityRow[]>([]);
const loadingMore = ref(false);
const moreFailed = ref(false);
watch(data, () => {
  more.value = [];
  moreFailed.value = false;
});

const rows = computed(() => [...(data.value?.rows ?? []), ...more.value]);
const total = computed(() =>
  Math.min(data.value?.totalMatches ?? 0, SERP_KEYWORD_LIMIT),
);
const hasMore = computed(() => rows.value.length < total.value);

async function loadMore() {
  if (loadingMore.value || !hasMore.value) return;
  loadingMore.value = true;
  moreFailed.value = false;
  const query = listQuery.value;
  try {
    const next = await $fetch<SerpOpportunitiesResponse>(
      `/api/projects/${encodeURIComponent(props.projectId)}/search-console/opportunities/serp-keywords?${query}&limit=${PAGE_SIZE}&offset=${rows.value.length}`,
    );
    if (query === listQuery.value) more.value.push(...next.rows);
  } catch {
    moreFailed.value = true;
  } finally {
    loadingMore.value = false;
  }
}

watch([search, () => rows.value.length, loadingMore], () => {
  if (search.value.trim() && hasMore.value && !moreFailed.value) {
    void loadMore();
  }
});

const shown = computed(() => {
  const needle = search.value.trim().toLowerCase();
  if (!needle) return rows.value;
  return rows.value.filter((row) => row.keyword.toLowerCase().includes(needle));
});

/* ── Selection ───────────────────────────────────────────────────────── */

const picked = ref<string | null>(null);
const detailOpen = ref(false);
const selected = computed(
  () =>
    shown.value.find((row) => row.key === picked.value) ??
    shown.value[0] ??
    null,
);
const top = ref<HTMLElement | null>(null);
const panel = ref<{ focusHeading: () => void } | null>(null);

async function open(row: SerpOpportunityRow) {
  picked.value = row.key;
  detailOpen.value = true;
  await nextTick();
  if (window.matchMedia("(max-width: 1279px)").matches) {
    top.value?.scrollIntoView({ block: "start" });
    panel.value?.focusHeading();
  }
}

/* ── Filters ─────────────────────────────────────────────────────────── */

const deviceOptions = computed(() => [
  { value: "desktop", label: t("chances.serp.desktop") },
  { value: "mobile", label: t("chances.serp.mobile") },
]);
const locationOptions = computed(() =>
  (data.value?.locations ?? []).map((entry) => ({
    value: String(entry.code),
    label: entry.name?.split(",")[0] ?? String(entry.code),
  })),
);
const groupOptions = computed(() =>
  (data.value?.groups ?? []).map((entry) => ({
    value: entry.id,
    label: entry.name,
  })),
);
const sortOptions = computed(() =>
  SERP_KEYWORD_SORTS.map((value) => ({
    value,
    label: t(`chances.serp.sort.${value}`),
  })),
);

const filtered = computed(
  () => !!(device.value || location.value || group.value),
);
const nothingTracked = computed(
  () => !!data.value && data.value.trackedTotal === 0,
);
/* The page shows the date of the newest measurement in its header. */
watch(
  () => data.value?.lastMeasuredAt ?? null,
  (value) => emit("measured", value),
  { immediate: true },
);

const path = (url: string | null) => {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || "/";
  } catch {
    return url;
  }
};
const changeOf = (value: StrikingDistanceSerpDevice | null) =>
  value ? serpPositionChange(value.change) : null;
const positionOf = (value: StrikingDistanceSerpDevice | null) =>
  value?.position ?? null;
</script>

<template>
  <div ref="top" class="scroll-mt-4">
    <AppChanceSkeleton v-if="state === 'loading'" />
    <AppChanceState
      v-else-if="state === 'failed' || !data"
      :title="$t('chances.failed')"
      :text="$t('chances.pagesUnreachable')"
    >
      <RhButton variant="secondary" @click="refresh()">
        {{ $t("chances.reload") }}
      </RhButton>
    </AppChanceState>
    <AppChanceSerpEmpty
      v-else-if="nothingTracked"
      :project-id="projectId"
      @tracked="refresh()"
    />

    <template v-else>
      <div :class="detailOpen ? 'hidden xl:block' : ''">
        <div class="flex flex-wrap items-center gap-2">
          <RhSearchField
            v-model="search"
            :label="$t('chances.serp.filterKeywords')"
          />
          <AppFilterSelect
            v-model="device"
            :label="$t('chances.serp.device.label')"
            :all-label="$t('chances.serp.device.all')"
            :options="deviceOptions"
          />
          <AppFilterSelect
            v-if="locationOptions.length > 1 || location"
            v-model="location"
            :label="$t('chances.serp.location.label')"
            :all-label="$t('chances.serp.location.all')"
            :options="locationOptions"
          />
          <AppFilterSelect
            v-if="groupOptions.length || group"
            v-model="group"
            :label="$t('chances.serp.group.label')"
            :all-label="$t('chances.serp.group.all')"
            :options="groupOptions"
          />
          <AppFilterSelect
            v-model="sort"
            class="md:ml-auto"
            :label="$t('chances.sort.label')"
            :options="sortOptions"
          />
        </div>
      </div>

      <AppChanceState
        v-if="total === 0"
        class="mt-4"
        :title="filtered ? $t('chances.noHit') : $t('chances.serp.none')"
      />

      <div
        v-else
        class="mt-4 grid items-start gap-7 xl:grid-cols-[minmax(0,1fr)_600px]"
      >
        <div
          class="min-w-0 overflow-hidden rounded-xl bg-card shadow-card"
          :class="detailOpen ? 'hidden xl:block' : ''"
        >
          <div
            class="hidden grid-cols-[minmax(0,1fr)_88px_72px_72px_80px_130px] gap-x-4 border-b border-line px-5 py-2.5 text-[13px] text-fg-2 md:grid"
          >
            <span>{{ $t("chances.serp.columns.keyword") }}</span>
            <span class="text-right">{{
              $t("chances.serp.columns.volume")
            }}</span>
            <span class="text-right">{{
              $t("chances.serp.columns.desktop")
            }}</span>
            <span class="text-right">{{
              $t("chances.serp.columns.mobile")
            }}</span>
            <span>{{ $t("chances.serp.columns.trend") }}</span>
            <span>{{ $t("chances.score") }}</span>
          </div>
          <ul>
            <li
              v-for="row in shown"
              :key="row.key"
              class="border-b border-line-soft"
            >
              <button
                type="button"
                class="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 px-5 py-3 text-left transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:grid-cols-[minmax(0,1fr)_88px_72px_72px_80px_130px]"
                :class="selected?.key === row.key ? 'xl:bg-hover' : ''"
                :aria-current="selected?.key === row.key ? 'true' : undefined"
                @click="open(row)"
              >
                <span class="min-w-0">
                  <span class="block text-sm break-words text-fg">{{
                    row.keyword
                  }}</span>
                  <span
                    v-if="row.rankingUrl"
                    class="block truncate font-mono text-[12.5px] text-fg-2"
                    >{{ path(row.rankingUrl) }}</span
                  >
                  <span class="block text-[12.5px] text-fg-2 md:hidden">
                    <template v-if="positionOf(row.desktop) !== null">
                      {{ $t("chances.serp.desktop") }}
                      {{ positionOf(row.desktop) }}
                    </template>
                    <template v-if="positionOf(row.mobile) !== null">
                      <span
                        v-if="positionOf(row.desktop) !== null"
                        aria-hidden="true"
                      >
                        ·
                      </span>
                      {{ $t("chances.serp.mobile") }}
                      {{ positionOf(row.mobile) }}
                    </template>
                  </span>
                </span>
                <span class="hidden text-right text-sm tabular-nums md:block">
                  <template v-if="row.searchVolume !== null">{{
                    formatInt(row.searchVolume, locale)
                  }}</template>
                  <span v-else class="text-fg-3">–</span>
                </span>
                <span
                  v-for="entry in [
                    { key: 'desktop', value: row.desktop },
                    { key: 'mobile', value: row.mobile },
                  ]"
                  :key="entry.key"
                  class="hidden text-right text-sm tabular-nums md:block"
                >
                  <template v-if="entry.value">
                    <span class="block">{{
                      positionOf(entry.value) ?? $t("chances.serp.pending")
                    }}</span>
                    <span
                      v-if="changeOf(entry.value)"
                      class="block text-[12.5px]"
                      :class="CHANGE_CLASS[changeOf(entry.value)!.tone]"
                      >{{ changeOf(entry.value)!.text }}</span
                    >
                  </template>
                  <span v-else class="text-fg-3">–</span>
                </span>
                <span class="hidden md:block">
                  <RhSparkline :values="row.trend" inverted compact />
                </span>
                <span class="contents md:flex md:items-center md:gap-4">
                  <AppScoreStack
                    class="w-[76px] md:w-20"
                    :parts="serpKeywordParts(t, row, locale)"
                  />
                  <span class="w-8 text-right text-xl tabular-nums">
                    <span class="sr-only">{{ $t("chances.score") }} </span
                    >{{ row.score }}
                  </span>
                </span>
              </button>
            </li>
          </ul>
          <p v-if="!shown.length && !loadingMore" class="px-5 py-6 text-sm">
            {{ $t("chances.noHit") }}
          </p>
          <div
            class="flex flex-wrap items-center gap-3 px-5 py-3.5 text-[13px] text-fg-3"
          >
            <span>{{
              $t("chances.serp.shown", {
                shown: formatInt(shown.length, locale),
                tracked: formatInt(data.trackedTotal, locale),
              })
            }}</span>
            <RhButton
              v-if="hasMore"
              variant="secondary"
              :disabled="loadingMore"
              @click="loadMore"
            >
              {{ $t("chances.loadMore") }}
            </RhButton>
            <span v-if="moreFailed" class="text-red" role="status">{{
              $t("chances.failed")
            }}</span>
          </div>
        </div>

        <div
          v-if="selected"
          class="min-w-0"
          :class="detailOpen ? '' : 'hidden xl:block'"
        >
          <button
            type="button"
            class="mb-3 flex cursor-pointer items-center gap-1 text-sm text-fg-2 hover:text-fg xl:hidden"
            @click="detailOpen = false"
          >
            <Icon
              name="lucide:chevron-left"
              class="size-4"
              aria-hidden="true"
            />
            {{ $t("chances.tabs.serp") }}
          </button>
          <AppChanceSerpPanel
            ref="panel"
            :key="selected.key"
            :project-id="projectId"
            :row="selected"
            :domain="domain"
            @tracked="refresh()"
          />
        </div>
      </div>
    </template>
  </div>
</template>
