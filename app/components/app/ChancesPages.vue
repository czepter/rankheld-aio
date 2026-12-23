<script setup lang="ts">
/* The "Seiten" tab: the stored page ranking, list and calculation side by side. */
import { dayWithYear, stampText } from "~/utils/gsc-period";
import { displayProjectRelativeUrl, formatInt } from "~/utils/prototype-format";
import { pageParts } from "~/utils/search-chances";
import { sectionState } from "~/utils/section-state";
import type {
  SearchOpportunitiesResponse,
  SearchOpportunityRow,
} from "~~/shared/types/search-opportunities";

const PAGE_SIZE = 50;

const props = defineProps<{ projectId: string; domain: string }>();

/* In the page, because the export button in the header needs them. */
const search = defineModel<string>("search", { required: true });
/** "" for every page, "missing" for those without an analytics match. */
const mapping = defineModel<string>("mapping", { required: true });

const { t, locale } = useI18n();
const localePath = useLocalePath();

const listQuery = computed(() =>
  mapping.value === "missing" ? "valueMissing=true" : "valueMissing=false",
);

/* Not awaited: an async setup leaves a blank placeholder in the tab until the
   answer is in, the skeleton below is the loading state. */
const { data, status, refresh } =
  useSectionResource<SearchOpportunitiesResponse>(
    props.projectId,
    "search-console/page-opportunities",
    computed(() => `${listQuery.value}&limit=${PAGE_SIZE}&offset=0`),
  );
const state = computed(() => sectionState(status.value, data.value));

/* ── Rows ────────────────────────────────────────────────────────────── */

const more = ref<SearchOpportunityRow[]>([]);
const loadingMore = ref(false);
const moreFailed = ref(false);
watch(data, () => {
  more.value = [];
  moreFailed.value = false;
});

const rows = computed(() => [...(data.value?.rows ?? []), ...more.value]);
const total = computed(() => data.value?.total ?? 0);
const hasMore = computed(() => rows.value.length < total.value);

async function loadMore() {
  if (loadingMore.value || !hasMore.value) return;
  loadingMore.value = true;
  moreFailed.value = false;
  const query = listQuery.value;
  try {
    const next = await $fetch<SearchOpportunitiesResponse>(
      `/api/projects/${encodeURIComponent(props.projectId)}/search-console/page-opportunities?${query}&limit=${PAGE_SIZE}&offset=${rows.value.length}`,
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
  return rows.value.filter((row) =>
    [row.pageUrl, row.pageTitle].some((text) =>
      text?.toLowerCase().includes(needle),
    ),
  );
});

/* ── Selection ───────────────────────────────────────────────────────── */

const picked = ref<string | null>(null);
const detailOpen = ref(false);
const selected = computed(
  () =>
    shown.value.find((row) => row.pageUrl === picked.value) ??
    shown.value[0] ??
    null,
);
const top = ref<HTMLElement | null>(null);
const panel = ref<{ focusHeading: () => void } | null>(null);

async function open(row: SearchOpportunityRow) {
  picked.value = row.pageUrl;
  detailOpen.value = true;
  await nextTick();
  if (window.matchMedia("(max-width: 1279px)").matches) {
    top.value?.scrollIntoView({ block: "start" });
    panel.value?.focusHeading();
  }
}

/* ── Lines above the list ────────────────────────────────────────────── */

const meta = computed(() => {
  const window = data.value?.window;
  if (!window || !data.value?.computedAt) return null;
  return {
    period: t("chances.daysUntil", {
      days: data.value.analyticsCoverage?.windowDays ?? 28,
      date: dayWithYear(window.endDate, locale.value),
    }),
    stamp: t("chances.asOf", {
      stamp: stampText(data.value.computedAt, locale.value),
    }),
  };
});

const basisNote = computed(() => {
  const basis = data.value?.valueBasis;
  if (basis === "engagement_rate") return t("chances.basisNote.engagementRate");
  if (basis === "visits") return t("chances.basisNote.visits");
  return null;
});

const sparse = computed(() => {
  const coverage = data.value?.analyticsCoverage;
  return coverage && coverage.daysWithData < coverage.windowDays
    ? t("chances.sparse", {
        days: coverage.daysWithData,
        window: coverage.windowDays,
      })
    : null;
});

const missingCount = computed(() => data.value?.valueMissingCount ?? 0);

const mappingOptions = computed(() => [
  { value: "missing", label: t("chances.mapping.missing") },
]);

const settings = computed(() => `/project/${props.projectId}/settings`);
const path = (url: string) => displayProjectRelativeUrl(url, props.domain);
const notConnected = computed(() => data.value?.analytics.status === "missing");
/* Connected, but the nightly job has not run for the project yet. */
const notComputed = computed(
  () => !!data.value && !notConnected.value && !data.value.computedAt,
);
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
    <AppChanceState
      v-else-if="notConnected"
      :title="$t('chances.analyticsMissing')"
    >
      <AppCapabilityGate
        v-if="data.analytics.configured && data.analytics.canConnect"
        capability="google.connect"
        :label="$t('chances.connectAnalytics')"
      >
        <RhButton :to="localePath(`${settings}/analytics`)">
          {{ $t("chances.connectAnalytics") }}
        </RhButton>
      </AppCapabilityGate>
      <NuxtLink
        class="rh-link text-sm"
        :to="localePath(`/project/${projectId}/search-console/opportunities`)"
      >
        {{ $t("chances.toQueries") }}
      </NuxtLink>
    </AppChanceState>

    <template v-else>
      <div
        v-if="data.analytics.status === 'reauth'"
        class="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-amber-bg px-4 py-3 text-sm text-fg"
        role="status"
      >
        <p class="min-w-0 flex-1">
          <strong class="font-medium">{{
            data.analytics.canConnect
              ? $t("chances.reauth.title")
              : $t("chances.reauth.expired")
          }}</strong>
          <template v-if="data.computedAt">
            {{
              " " +
              $t("chances.reauth.listFrom", {
                date: stampText(data.computedAt, locale).split(",")[0],
              })
            }}
          </template>
        </p>
        <AppCapabilityGate
          v-if="data.analytics.canConnect"
          capability="google.connect"
          :label="$t('chances.reauth.action')"
        >
          <RhButton
            variant="secondary"
            :to="localePath(`${settings}/analytics`)"
          >
            {{ $t("chances.reauth.action") }}
          </RhButton>
        </AppCapabilityGate>
      </div>

      <AppChanceState v-if="notComputed" :title="$t('chances.firstRun')" />

      <template v-else>
        <div :class="detailOpen ? 'hidden xl:block' : ''">
          <div class="flex flex-wrap items-center gap-2">
            <RhSearchField
              v-model="search"
              :label="$t('chances.filterPages')"
            />
            <AppFilterSelect
              v-model="mapping"
              :label="$t('chances.mapping.label')"
              :all-label="$t('chances.mapping.all')"
              :options="mappingOptions"
            />
            <p
              v-if="missingCount > 0"
              class="flex flex-wrap items-center gap-x-2 text-[13px] text-fg-3 md:ml-auto"
            >
              <span>{{
                $t(
                  missingCount === 1
                    ? "chances.unmappedOne"
                    : "chances.unmapped",
                  { count: formatInt(missingCount, locale) },
                )
              }}</span>
              <NuxtLink
                class="rh-link"
                :to="localePath(`/project/${projectId}/analytics`)"
              >
                {{ $t("chances.unmappedLink") }}
              </NuxtLink>
            </p>
          </div>
          <div v-if="meta || basisNote || sparse" class="mt-3 space-y-2">
            <p v-if="meta" class="text-sm text-fg-2">
              {{ meta.period }}
              <span class="mx-1.5" aria-hidden="true">·</span>
              {{ meta.stamp }}
            </p>
            <p
              v-if="basisNote"
              class="flex items-start gap-2 text-[13px] text-fg-2"
            >
              <Icon
                name="lucide:info"
                class="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />{{ basisNote }}
            </p>
            <p
              v-if="sparse"
              class="flex items-start gap-2 text-[13px] text-amber"
            >
              <Icon
                name="lucide:triangle-alert"
                class="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />{{ sparse }}
            </p>
          </div>
        </div>

        <AppChanceState
          v-if="total === 0"
          class="mt-4"
          :title="
            mapping === 'missing' ? $t('chances.noHit') : $t('chances.noPages')
          "
        />

        <div
          v-else
          class="mt-4 grid items-start gap-7 xl:grid-cols-[minmax(0,1fr)_600px]"
        >
          <div
            class="min-w-0 overflow-hidden rounded-xl bg-card shadow-card"
            :class="detailOpen ? 'hidden xl:block' : ''"
          >
            <ul>
              <li
                v-for="row in shown"
                :key="row.pageUrl"
                class="border-b border-line-soft"
              >
                <button
                  type="button"
                  class="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 px-5 py-3 text-left transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  :class="
                    selected?.pageUrl === row.pageUrl ? 'xl:bg-hover' : ''
                  "
                  :aria-current="
                    selected?.pageUrl === row.pageUrl ? 'true' : undefined
                  "
                  @click="open(row)"
                >
                  <span class="min-w-0">
                    <span class="block text-sm break-words text-fg">{{
                      row.pageTitle || path(row.pageUrl)
                    }}</span>
                    <span
                      class="block font-mono text-[12.5px] break-all text-fg-2"
                      >{{ path(row.pageUrl) }}</span
                    >
                  </span>
                  <AppScoreStack
                    class="w-[76px] md:w-[130px]"
                    :parts="pageParts(t, row, data.valueBasis, locale)"
                  />
                  <span class="w-8 text-right text-xl tabular-nums">
                    <span class="sr-only">{{ $t("chances.score") }} </span
                    >{{ row.score }}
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
                $t("chances.shownPages", {
                  shown: formatInt(shown.length, locale),
                  total: formatInt(total, locale),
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
              {{ $t("chances.tabs.pages") }}
            </button>
            <AppChancePagePanel
              ref="panel"
              :key="selected.pageUrl"
              :project-id="projectId"
              :row="selected"
              :basis="data.valueBasis"
              :domain="domain"
            />
          </div>
        </div>
      </template>
    </template>
  </div>
</template>
