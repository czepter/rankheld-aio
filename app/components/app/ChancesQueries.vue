<script setup lang="ts">
/* The "Suchanfragen" tab: the ranked queries left, the calculation right. */
import {
  displayProjectRelativeUrl,
  formatInt,
  formatPosition,
} from "~/utils/prototype-format";
import {
  CHANGE_CLASS,
  chancePositionChange,
  queryParts,
  serpPositionChange,
} from "~/utils/search-chances";
import type { SectionState } from "~/utils/section-state";
import type {
  StrikingDistanceResponse,
  StrikingDistanceRow,
} from "~~/shared/types/striking-distance";
import {
  STRIKING_DISTANCE_LIMIT,
  STRIKING_DISTANCE_MAX_POSITION,
  STRIKING_DISTANCE_MAX_WINDOW_DAYS,
  STRIKING_DISTANCE_MIN_POSITION,
  STRIKING_DISTANCE_SORTS,
} from "~~/shared/utils/striking-distance";

const PAGE_SIZE = 50;

const props = defineProps<{
  projectId: string;
  domain: string;
  data: StrikingDistanceResponse | null;
  state: SectionState;
  /** The request of the list without limit and offset. */
  listQuery: string;
  /** Country and period, for the panel and the query detail link. */
  filterQuery: string;
  sort: string;
  country: string;
  brand: string;
  hasBrandTerms: boolean;
  countryOptions: { value: string; label: string }[];
  periodOptions: { value: string; label: string }[];
  period: string;
}>();

const emit = defineEmits<{
  filter: [
    change: Partial<{
      sort: string;
      country: string;
      brand: string;
      period: string;
    }>,
  ];
  retry: [];
  /** Keywords were added to the tracking: the list has to be read again. */
  tracked: [];
}>();

const search = defineModel<string>("search", { required: true });

const { t, locale } = useI18n();
const localePath = useLocalePath();

/* ── Rows: the first page from the server, more on request ───────────── */

const more = ref<StrikingDistanceRow[]>([]);
const loadingMore = ref(false);
const moreFailed = ref(false);
watch(
  () => props.data,
  () => {
    more.value = [];
    moreFailed.value = false;
  },
);

const rows = computed(() => [...(props.data?.rows ?? []), ...more.value]);
const total = computed(() => props.data?.totalMatches ?? 0);
/* Only the first 100 matches can be listed. */
const hasMore = computed(
  () => rows.value.length < Math.min(total.value, STRIKING_DISTANCE_LIMIT),
);

async function loadMore() {
  if (loadingMore.value || !hasMore.value) return;
  loadingMore.value = true;
  moreFailed.value = false;
  const query = props.listQuery;
  try {
    const next = await $fetch<StrikingDistanceResponse>(
      `/api/projects/${encodeURIComponent(props.projectId)}/search-console/opportunities?${query}&limit=${PAGE_SIZE}&offset=${rows.value.length}`,
    );
    if (query === props.listQuery) more.value.push(...next.rows);
  } catch {
    moreFailed.value = true;
  } finally {
    loadingMore.value = false;
  }
}

/* The text filter has to see every listable row. */
watch([search, () => rows.value.length, loadingMore], () => {
  if (search.value.trim() && hasMore.value && !moreFailed.value) {
    void loadMore();
  }
});

const shown = computed(() => {
  const needle = search.value.trim().toLowerCase();
  if (!needle) return rows.value;
  return rows.value.filter((row) => row.query.toLowerCase().includes(needle));
});

/* ── Selection: beside the list on wide screens, instead of it else ──── */

const picked = ref<string | null>(null);
const detailOpen = ref(false);
const selected = computed(
  () =>
    shown.value.find((row) => row.query === picked.value) ??
    shown.value[0] ??
    null,
);
const top = ref<HTMLElement | null>(null);
const panel = ref<{ focusHeading: () => void } | null>(null);

async function open(row: StrikingDistanceRow) {
  picked.value = row.query;
  detailOpen.value = true;
  await nextTick();
  /* Only where the panel takes the list's place. */
  if (window.matchMedia("(max-width: 1279px)").matches) {
    top.value?.scrollIntoView({ block: "start" });
    panel.value?.focusHeading();
  }
}

const sortOptions = computed(() =>
  STRIKING_DISTANCE_SORTS.map((value) => ({
    value,
    label: t(`chances.sort.${value}`),
  })),
);
const brandOptions = computed(() => [
  { value: "branded", label: t("chances.brand.branded") },
  { value: "non_branded", label: t("chances.brand.nonBranded") },
]);

/* ── Tracking from a row: one dialog for the list, one price ─────────── */

const trackOpen = ref(false);
const trackQuery = ref("");
function track(row: StrikingDistanceRow) {
  trackQuery.value = row.query;
  trackOpen.value = true;
}
/* Every untracked row costs the same; one estimate prices them all. */
const sample = computed(() => rows.value.find((row) => !row.serp)?.query);
const trackPrice = useTrackEstimate(props.projectId, () =>
  sample.value ? [sample.value] : [],
);

const settings = computed(() => `/project/${props.projectId}/settings`);
const path = (url: string) => displayProjectRelativeUrl(url, props.domain);
const gridColumns =
  "grid-cols-[minmax(0,1fr)_auto_auto] md:grid-cols-[minmax(0,1fr)_92px_72px_104px_130px]";
</script>

<template>
  <div ref="top" class="scroll-mt-4">
    <div
      v-if="data?.analytics.status === 'reauth'"
      class="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-amber-bg px-4 py-3 text-sm text-fg"
      role="status"
    >
      <p class="min-w-0 flex-1 font-medium">
        {{
          data.analytics.canConnect
            ? $t("chances.reauth.title")
            : $t("chances.reauth.expired")
        }}
      </p>
      <AppCapabilityGate
        v-if="data.analytics.canConnect"
        capability="google.connect"
        :label="$t('chances.reauth.action')"
      >
        <RhButton variant="secondary" :to="localePath(`${settings}/analytics`)">
          {{ $t("chances.reauth.action") }}
        </RhButton>
      </AppCapabilityGate>
    </div>

    <div
      class="flex flex-wrap items-center gap-2"
      :class="detailOpen ? 'hidden xl:flex' : ''"
    >
      <RhSearchField v-model="search" :label="$t('chances.filterQueries')" />
      <AppFilterSelect
        class="md:hidden"
        :label="$t('chances.time')"
        :options="periodOptions"
        :model-value="period"
        @update:model-value="emit('filter', { period: $event })"
      />
      <AppFilterSelect
        :label="$t('chances.country')"
        :options="countryOptions"
        :model-value="country"
        @update:model-value="emit('filter', { country: $event })"
      />
      <AppFilterSelect
        :label="$t('chances.brand.label')"
        :all-label="$t('chances.brand.all')"
        :options="brandOptions"
        :model-value="brand === 'all' ? '' : brand"
        :disabled="!hasBrandTerms"
        :hint="hasBrandTerms ? undefined : $t('gscFilters.brandNameMissing')"
        @update:model-value="emit('filter', { brand: $event || 'all' })"
      />
      <div class="flex flex-wrap items-center gap-3 md:ml-auto">
        <AppCapabilityGate
          v-if="
            data?.analytics.status === 'missing' &&
            data.analytics.configured &&
            data.analytics.canConnect
          "
          capability="google.connect"
        >
          <NuxtLink
            class="rh-link text-[13.5px]"
            :to="localePath(`${settings}/analytics`)"
          >
            {{ $t("chances.connectAnalytics") }}
          </NuxtLink>
        </AppCapabilityGate>
        <AppFilterSelect
          :label="$t('chances.sort.label')"
          :options="sortOptions"
          :model-value="sort"
          @update:model-value="emit('filter', { sort: $event })"
        />
      </div>
    </div>

    <p v-if="data?.windowClamped" class="mt-3 text-[13px] text-amber">
      {{
        $t("opportunities.windowClamped", {
          days: STRIKING_DISTANCE_MAX_WINDOW_DAYS,
        })
      }}
    </p>

    <div class="mt-4">
      <AppChanceSkeleton v-if="state === 'loading'" />
      <AppChanceState
        v-else-if="state === 'failed' || !data"
        :title="$t('chances.failed')"
      >
        <RhButton variant="secondary" @click="emit('retry')">
          {{ $t("chances.reload") }}
        </RhButton>
      </AppChanceState>
      <AppChanceState
        v-else-if="!data.hasProperty"
        :title="$t('chances.noProperty')"
      >
        <AppCapabilityGate
          capability="google.connect"
          :label="$t('chances.connectSearchConsole')"
        >
          <RhButton :to="localePath(`${settings}/search-console`)">
            {{ $t("chances.connectSearchConsole") }}
          </RhButton>
        </AppCapabilityGate>
      </AppChanceState>
      <AppChanceState v-else-if="!data.window" :title="$t('chances.noData')" />
      <AppChanceState
        v-else-if="total === 0"
        :title="
          $t('chances.noQueries', {
            min: STRIKING_DISTANCE_MIN_POSITION,
            max: STRIKING_DISTANCE_MAX_POSITION,
          })
        "
      />

      <div
        v-else
        class="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_520px]"
      >
        <div
          class="min-w-0 overflow-hidden rounded-xl bg-card shadow-card"
          :class="detailOpen ? 'hidden xl:block' : ''"
        >
          <div
            class="hidden items-center gap-x-4 border-b border-line px-5 py-3 text-[13px] font-medium text-fg-2 md:grid"
            :class="gridColumns"
            aria-hidden="true"
          >
            <span>{{ $t("chances.query") }}</span>
            <span class="text-right">{{ $t("chances.impressions") }}</span>
            <span class="text-right">{{ $t("chances.position") }}</span>
            <span class="text-right">{{ $t("chances.serp.column") }}</span>
            <span>{{ $t("chances.score") }}</span>
          </div>
          <ul>
            <li
              v-for="row in shown"
              :key="row.query"
              class="relative border-b border-line-soft transition-colors hover:bg-hover"
              :class="selected?.query === row.query ? 'xl:bg-hover' : ''"
            >
              <div
                class="grid items-center gap-x-4 px-5 py-3"
                :class="gridColumns"
              >
                <span class="min-w-0">
                  <button
                    type="button"
                    class="block w-full cursor-pointer text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                    :aria-current="
                      selected?.query === row.query ? 'true' : undefined
                    "
                    @click="open(row)"
                  >
                    <span class="block text-sm break-words text-fg">{{
                      row.query
                    }}</span>
                    <span
                      v-if="row.bestPage"
                      class="hidden truncate font-mono text-[12.5px] text-fg-2 md:block"
                      >{{ path(row.bestPage.url) }}</span
                    >
                  </button>
                  <span class="block text-[12.5px] text-fg-2 md:hidden">
                    {{
                      $t("chances.positionValue", {
                        position: formatPosition(row.position, locale),
                      })
                    }}
                    <span
                      :class="
                        CHANGE_CLASS[
                          chancePositionChange(t, row.change, locale).tone
                        ]
                      "
                      >{{
                        chancePositionChange(t, row.change, locale).text
                      }}</span
                    >
                    <template v-if="row.serp?.desktop">
                      <span aria-hidden="true"> · </span>
                      {{ $t("chances.serp.column") }}
                      {{ row.serp.desktop.position ?? "–" }}
                    </template>
                  </span>
                </span>
                <span class="hidden text-right text-sm tabular-nums md:block">
                  <span class="sr-only">{{ $t("chances.impressions") }} </span
                  >{{ formatInt(row.impressions, locale) }}
                </span>
                <span class="hidden text-right text-sm tabular-nums md:block">
                  <span class="sr-only">{{ $t("chances.position") }} </span>
                  <span class="block">{{
                    formatPosition(row.position, locale)
                  }}</span>
                  <span
                    class="block text-[12.5px]"
                    :class="
                      CHANGE_CLASS[
                        chancePositionChange(t, row.change, locale).tone
                      ]
                    "
                    >{{
                      chancePositionChange(t, row.change, locale).text
                    }}</span
                  >
                </span>
                <span class="hidden text-right text-sm tabular-nums md:block">
                  <template v-if="row.serp?.desktop">
                    <span class="sr-only"
                      >{{ $t("chances.serp.column") }}
                    </span>
                    <span
                      v-if="row.serp.desktop.position !== null"
                      class="block"
                      >{{ row.serp.desktop.position }}</span
                    >
                    <span v-else class="block text-[12.5px] text-fg-3">{{
                      $t("chances.serp.pending")
                    }}</span>
                    <span
                      v-if="serpPositionChange(row.serp.desktop.change)"
                      class="block text-[12.5px]"
                      :class="
                        CHANGE_CLASS[
                          serpPositionChange(row.serp.desktop.change)!.tone
                        ]
                      "
                      >{{
                        serpPositionChange(row.serp.desktop.change)!.text
                      }}</span
                    >
                  </template>
                  <AppCapabilityGate v-else capability="project.spend">
                    <template #locked>
                      <span class="text-fg-3">–</span>
                    </template>
                    <button
                      type="button"
                      class="relative inline-flex h-7 cursor-pointer items-center rounded-md bg-raised px-2.5 text-[13px] font-medium text-fg transition-colors hover:bg-btn-hover"
                      @click="track(row)"
                    >
                      {{ $t("chances.serp.track") }}
                    </button>
                    <span
                      v-if="trackPrice.first.value"
                      class="block text-[12.5px] text-fg-3"
                      >{{ trackPrice.first.value }}</span
                    >
                  </AppCapabilityGate>
                </span>
                <span class="contents md:flex md:items-center md:gap-4">
                  <AppScoreStack
                    class="w-[76px] md:w-20"
                    :parts="queryParts(t, row, locale)"
                  />
                  <span class="w-8 text-right text-xl tabular-nums">
                    <span class="sr-only">{{ $t("chances.score") }} </span
                    >{{ row.score }}
                  </span>
                </span>
              </div>
            </li>
          </ul>
          <p v-if="!shown.length && !loadingMore" class="px-5 py-6 text-sm">
            {{ $t("chances.noHit") }}
          </p>
          <div
            class="flex flex-wrap items-center gap-3 px-5 py-3.5 text-[13px] text-fg-3"
          >
            <span>{{
              $t("chances.shownQueries", {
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
            {{ $t("chances.tabs.queries") }}
          </button>
          <AppChanceQueryPanel
            ref="panel"
            :key="selected.query"
            :project-id="projectId"
            :row="selected"
            :filter-query="filterQuery"
            :domain="domain"
            @tracked="emit('tracked')"
          />
        </div>
      </div>
    </div>

    <AppTrackKeywordDialog
      v-model:open="trackOpen"
      hide-trigger
      :project-id="projectId"
      :initial-keywords="[trackQuery]"
      @tracked="emit('tracked')"
    />
  </div>
</template>
