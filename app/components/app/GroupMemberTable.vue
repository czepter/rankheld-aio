<script setup lang="ts">
import {
  DETAIL_TABLE_CLASS,
  DETAIL_TABLE_SCROLL_CLASS,
  formatAveragePosition,
  formatCount,
  formatPercentValue,
} from "~/utils/detail-format";

/* The members of a group by clicks: a filter, six rows, then all of them. */
const props = defineProps<{
  title: string;
  nameLabel: string;
  emptyText: string;
  rows: Array<{
    name: string;
    /** Shown under the name, such as a page path. */
    detail?: string;
    to?: string;
    clicks: number;
    impressions: number;
    /** Percent, 0-100. */
    ctr: number;
    position: number | null;
    change?: number | null;
  }>;
}>();

const VISIBLE = 6;
/* The longest click bar, in px. */
const BAR_MAX = 40;
const filter = ref("");
const showAll = ref(false);

const matching = computed(() => {
  const term = filter.value.trim().toLocaleLowerCase("de-DE");
  return [...props.rows]
    .filter(
      (row) =>
        !term ||
        `${row.name} ${row.detail ?? ""}`
          .toLocaleLowerCase("de-DE")
          .includes(term),
    )
    .sort((a, b) => b.clicks - a.clicks);
});
const visible = computed(() =>
  showAll.value ? matching.value : matching.value.slice(0, VISIBLE),
);
const maxClicks = computed(() =>
  Math.max(0, ...props.rows.map((row) => row.clicks)),
);
const barWidth = (clicks: number) =>
  maxClicks.value > 0 ? Math.max(2, (clicks / maxClicks.value) * BAR_MAX) : 0;
</script>

<template>
  <section class="min-w-0">
    <div class="mb-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <h2 class="text-[17px] font-medium text-fg">{{ title }}</h2>
      <span class="min-w-0 flex-1 text-[14.5px] text-fg-2">
        {{
          $t("detail.group.tableSubtitle", { count: formatCount(rows.length) })
        }}
      </span>
      <label
        v-if="rows.length > 0"
        class="flex h-8 w-full items-center gap-2 rounded-md border border-line bg-field px-3 text-fg-3 focus-within:border-ring sm:w-[200px]"
      >
        <Icon name="lucide:search" class="size-4" aria-hidden="true" />
        <span class="sr-only">{{ $t("detail.group.filter") }}</span>
        <input
          v-model="filter"
          type="search"
          :placeholder="$t('detail.group.filter')"
          class="min-w-0 flex-1 bg-transparent text-[13.5px] text-fg outline-none"
        />
      </label>
    </div>

    <p v-if="rows.length === 0" class="py-3.5 text-sm text-fg-2">
      {{ emptyText }}
    </p>
    <p v-else-if="matching.length === 0" class="py-3.5 text-sm text-fg-2">
      {{ $t("detail.group.noFilterHit") }}
    </p>
    <!-- Six columns have to fit the 744px beside the rail at 1440px and 584px
         at 1280px: tight cells, and a name that takes what the five number
         columns (about 440px) leave, between 150px and 280px. -->
    <div v-else class="@container" :class="DETAIL_TABLE_SCROLL_CLASS">
      <table :class="[DETAIL_TABLE_CLASS, '[&_td]:px-2 [&_th]:px-2']">
        <thead>
          <tr>
            <th>{{ nameLabel }}</th>
            <th aria-sort="descending">{{ $t("detail.metrics.clicks") }} ↓</th>
            <th class="text-right">
              {{ $t("detail.metrics.impressionsShort") }}
            </th>
            <th class="text-right">{{ $t("detail.metrics.ctr") }}</th>
            <th class="text-right">{{ $t("detail.metrics.avgPosition") }}</th>
            <th class="text-right">{{ $t("detail.metrics.change") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in visible" :key="`${row.name}:${row.detail ?? ''}`">
            <td>
              <div
                class="max-w-[clamp(150px,calc(100cqw_-_440px),280px)] min-w-[150px]"
              >
                <NuxtLink
                  v-if="row.to"
                  :to="row.to"
                  class="block truncate hover:underline"
                  :title="row.name"
                >
                  {{ row.name }}
                </NuxtLink>
                <span v-else class="block truncate" :title="row.name">
                  {{ row.name }}
                </span>
                <span
                  v-if="row.detail"
                  class="block truncate font-mono text-xs text-fg-3"
                  :title="row.detail"
                >
                  {{ row.detail }}
                </span>
              </div>
            </td>
            <td>
              <span
                class="mr-2.5 inline-block h-1.5 rounded-full bg-blue align-middle"
                :style="{ width: `${barWidth(row.clicks)}px` }"
                aria-hidden="true"
              />{{ formatCount(row.clicks) }}
            </td>
            <td class="text-right">{{ formatCount(row.impressions) }}</td>
            <td class="text-right">{{ formatPercentValue(row.ctr) }}</td>
            <td class="text-right">
              {{ formatAveragePosition(row.position) }}
            </td>
            <td class="text-right">
              <AppRankDeltaCell :change="row.change ?? null" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <button
      v-if="matching.length > VISIBLE"
      type="button"
      class="rh-link mt-3 cursor-pointer text-[14.5px]"
      :aria-expanded="showAll"
      @click="showAll = !showAll"
    >
      {{
        showAll
          ? $t("detail.common.showLess")
          : $t("detail.common.showAll", { count: formatCount(matching.length) })
      }}
    </button>
  </section>
</template>
