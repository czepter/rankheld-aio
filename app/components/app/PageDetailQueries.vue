<script setup lang="ts">
import type { QueryRow } from "~/composables/useProjectData";
import {
  DETAIL_TABLE_CLASS,
  DETAIL_TABLE_SCROLL_CLASS,
  formatAveragePosition,
  formatCount,
  formatPercentValue,
} from "~~/shared/utils/detail-format";
import { queryLabel } from "~/utils/query-label";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";

/* The queries the page ranks for, by clicks; five, then all of them. */
const props = defineProps<{
  projectId: string;
  filterQueryString: string;
  queries: QueryRow[];
  /** The list covers every country although a country is selected. */
  ignoresCountry: boolean;
}>();

const localePath = useLocalePath();
const { t } = useI18n();

const VISIBLE = 5;
const showAll = ref(false);

const sorted = computed(() =>
  [...props.queries].sort((a, b) => b.clicks - a.clicks),
);
const rows = computed(() =>
  showAll.value ? sorted.value : sorted.value.slice(0, VISIBLE),
);
const maxClicks = computed(() => sorted.value[0]?.clicks ?? 0);
const barWidth = (clicks: number) =>
  maxClicks.value > 0 ? Math.max(2, (clicks / maxClicks.value) * 70) : 0;

const link = (query: QueryRow) =>
  query.id
    ? localePath(
        `${projectKeywordQueryPath(props.projectId, query)}?${props.filterQueryString}`,
      )
    : null;
</script>

<template>
  <section class="min-w-0">
    <div class="mb-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <h2 class="text-[17px] font-medium text-fg">
        {{ $t("detail.page.queries.title") }}
      </h2>
      <span class="min-w-0 flex-1 text-[14.5px] text-fg-2">
        {{
          $t("detail.page.queries.subtitle", {
            count: formatCount(queries.length),
          })
        }}
      </span>
      <button
        v-if="queries.length > VISIBLE"
        type="button"
        class="rh-link cursor-pointer text-[14.5px]"
        :aria-expanded="showAll"
        @click="showAll = !showAll"
      >
        {{
          showAll
            ? $t("detail.common.showLess")
            : $t("detail.common.showAll", {
                count: formatCount(queries.length),
              })
        }}
      </button>
    </div>

    <div v-if="ignoresCountry" class="mb-2 flex flex-wrap items-center gap-2">
      <RhChip tone="warn">{{ $t("detail.page.queries.allCountries") }}</RhChip>
      <p class="text-[13px] text-fg-2">
        {{ $t("detail.page.queries.allCountriesHint") }}
      </p>
    </div>

    <p v-if="queries.length === 0" class="py-3.5 text-sm text-fg-2">
      {{ $t("detail.page.queries.empty") }}
    </p>
    <div v-else :class="DETAIL_TABLE_SCROLL_CLASS">
      <table :class="DETAIL_TABLE_CLASS">
        <thead>
          <tr>
            <th>{{ $t("detail.page.queries.query") }}</th>
            <th aria-sort="descending">{{ $t("detail.metrics.clicks") }} ↓</th>
            <th class="text-right">
              {{ $t("detail.metrics.impressionsShort") }}
            </th>
            <th class="text-right">{{ $t("detail.metrics.ctr") }}</th>
            <th class="text-right">
              {{ $t("detail.metrics.positionShort") }}
            </th>
            <th class="text-right">{{ $t("detail.metrics.change") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="query in rows" :key="query.query">
            <td class="w-full max-w-0 min-w-[150px]">
              <NuxtLink
                v-if="link(query)"
                :to="link(query)!"
                class="block truncate hover:underline"
                :title="queryLabel(t, query.query)"
              >
                {{ queryLabel(t, query.query) }}
              </NuxtLink>
              <span
                v-else
                class="block truncate"
                :title="queryLabel(t, query.query)"
              >
                {{ queryLabel(t, query.query) }}
              </span>
            </td>
            <td>
              <span
                class="mr-2.5 inline-block h-1.5 rounded-r-full bg-blue align-middle"
                :style="{ width: `${barWidth(query.clicks)}px` }"
                aria-hidden="true"
              />{{ formatCount(query.clicks) }}
            </td>
            <td class="text-right">{{ formatCount(query.impressions) }}</td>
            <td class="text-right">{{ formatPercentValue(query.ctr) }}</td>
            <td class="text-right">
              {{ formatAveragePosition(query.position) }}
            </td>
            <td class="text-right">
              <AppRankDeltaCell :change="query.change" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
