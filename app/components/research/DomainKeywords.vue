<script setup lang="ts">
/* The keyword table of a domain search; a list of blocks on a phone. */
import { computed } from "vue";

import type {
  DomainKeywordRow,
  DomainKeywordSortKey,
  DomainSort,
} from "~~/shared/types/domain-research";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import { formatCpc, formatNumber } from "~/utils/research-ui";

const props = defineProps<{
  rows: DomainKeywordRow[];
  sort: DomainSort<DomainKeywordSortKey>;
  selected: string[];
  /** The searched host: its own addresses print as paths. */
  host: string;
}>();
const emit = defineEmits<{
  sort: [column: DomainKeywordSortKey];
  toggle: [keyword: string];
  toggleAll: [];
}>();

const { t, locale } = useI18n();

const number = (value: number | null) => formatNumber(value, locale.value);
const cpc = (value: number | null) => formatCpc(value, locale.value);
const path = (url: string | null) =>
  url ? displayProjectRelativeUrl(url, props.host) : "";

const top = computed(() =>
  Math.max(0, ...props.rows.map((row) => row.estimatedTraffic ?? 0)),
);
const share = (value: number | null) =>
  top.value > 0 && value ? Math.max(3, (value / top.value) * 100) : 0;

const isSelected = (keyword: string) => props.selected.includes(keyword);
const allSelected = computed(
  () =>
    props.rows.length > 0 && props.rows.every((row) => isSelected(row.keyword)),
);
const HEAD = "px-3.5 py-3 font-normal whitespace-nowrap";
const MOBILE_SORT_COLUMNS: readonly DomainKeywordSortKey[] = [
  "traffic",
  "rank",
  "volume",
  "cpc",
  "difficulty",
];
const mobileSortOptions = computed(() =>
  MOBILE_SORT_COLUMNS.map((value) => ({
    value,
    label: t(`research.domain.sort.columns.${value}`),
  })),
);
function onMobileSortChange(value: string) {
  const column = value as DomainKeywordSortKey;
  if (column !== props.sort.key) emit("sort", column);
}
</script>

<template>
  <div class="hidden overflow-x-auto sm:block">
    <table class="w-full text-sm" data-domain-keywords>
      <thead class="border-b border-line text-[13px] text-fg-2">
        <tr>
          <th scope="col" class="w-10 py-3 pl-3.5">
            <AppCapabilityGate capability="project.write"
              ><input
                type="checkbox"
                class="size-4 cursor-pointer align-middle accent-blue"
                :checked="allSelected"
                :aria-label="t('research.shared.selectAll')"
                data-select-all
                @change="emit('toggleAll')"
            /></AppCapabilityGate>
          </th>
          <th scope="col" :class="[HEAD, 'text-left']">
            {{ t("research.shared.keyword") }}
          </th>
          <ResearchSortHeader
            :label="t('research.shared.rank')"
            column="rank"
            :sort="sort"
            right
            @sort="emit('sort', 'rank')"
          />
          <ResearchSortHeader
            :label="t('research.domain.columns.traffic')"
            column="traffic"
            :sort="sort"
            @sort="emit('sort', 'traffic')"
          />
          <ResearchSortHeader
            :label="t('research.shared.volume')"
            column="volume"
            :sort="sort"
            right
            @sort="emit('sort', 'volume')"
          />
          <ResearchSortHeader
            :label="t('research.shared.cpc')"
            column="cpc"
            :sort="sort"
            right
            @sort="emit('sort', 'cpc')"
          />
          <ResearchSortHeader
            :label="t('research.shared.difficulty')"
            column="difficulty"
            :sort="sort"
            @sort="emit('sort', 'difficulty')"
          />
          <th scope="col" :class="[HEAD, 'text-left']">
            {{ t("research.domain.columns.rankingUrl") }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.keyword"
          class="border-b border-line-soft last:border-b-0"
          :class="isSelected(row.keyword) ? 'bg-card-2' : ''"
        >
          <td class="py-3 pl-3.5">
            <AppCapabilityGate capability="project.write"
              ><input
                type="checkbox"
                class="size-4 cursor-pointer align-middle accent-blue"
                :checked="isSelected(row.keyword)"
                :aria-label="
                  t('research.shared.selectRow', { name: row.keyword })
                "
                data-select-row
                @change="emit('toggle', row.keyword)"
            /></AppCapabilityGate>
          </td>
          <td class="px-3.5 py-3 text-fg">
            {{ row.keyword }}
            <ResearchKeywordTags :tracked="row.tracked" :saved="row.saved" />
          </td>
          <td class="px-3.5 py-3 text-right tabular-nums">
            {{ number(row.rank) }}
          </td>
          <td class="px-3.5 py-3">
            <span class="flex items-center gap-2.5">
              <span class="block w-[88px]" aria-hidden="true">
                <span
                  v-if="share(row.estimatedTraffic)"
                  class="block h-1.5 rounded-r-full bg-blue"
                  :style="{ width: `${share(row.estimatedTraffic)}%` }"
                />
              </span>
              <span class="tabular-nums">{{
                number(row.estimatedTraffic)
              }}</span>
            </span>
          </td>
          <td class="px-3.5 py-3 text-right tabular-nums">
            {{ number(row.volume) }}
          </td>
          <td class="px-3.5 py-3 text-right whitespace-nowrap tabular-nums">
            {{ cpc(row.cpc) }}
          </td>
          <td class="px-3.5 py-3">
            <ResearchDifficulty :value="row.difficulty" />
          </td>
          <td
            class="max-w-[260px] truncate px-3.5 py-3 font-mono text-[12.5px] text-fg-2"
            :title="row.rankingUrl ?? undefined"
          >
            {{ path(row.rankingUrl) }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>

  <div
    class="flex items-center justify-between gap-2 border-b border-line-soft px-3.5 py-2.5 text-[13px] text-fg-2 sm:hidden"
  >
    <AppFilterSelect
      :model-value="sort.key"
      :label="t('research.keywords.filters.sort')"
      :options="mobileSortOptions"
      data-domain-keywords-mobile-sort
      @update:model-value="onMobileSortChange"
    />
    <button
      type="button"
      class="inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center rounded-md bg-raised px-2.5 text-[13px] font-medium text-fg hover:bg-btn-hover"
      :aria-label="
        sort.dir === 'asc' ? t('list.sortAscending') : t('list.sortDescending')
      "
      data-domain-keywords-mobile-sort-dir
      @click="emit('sort', sort.key)"
    >
      {{ sort.dir === "asc" ? "↑" : "↓" }}
    </button>
  </div>

  <ul class="sm:hidden" data-domain-keywords-mobile>
    <li
      v-for="row in rows"
      :key="row.keyword"
      class="flex gap-3 border-b border-line-soft px-3.5 py-3 last:border-b-0"
      :class="isSelected(row.keyword) ? 'bg-card-2' : ''"
    >
      <AppCapabilityGate capability="project.write"
        ><input
          type="checkbox"
          class="mt-0.5 size-4 shrink-0 cursor-pointer accent-blue"
          :checked="isSelected(row.keyword)"
          :aria-label="t('research.shared.selectRow', { name: row.keyword })"
          @change="emit('toggle', row.keyword)"
      /></AppCapabilityGate>
      <div class="min-w-0 flex-1">
        <p class="text-sm text-fg">
          {{ row.keyword }}
          <ResearchKeywordTags :tracked="row.tracked" :saved="row.saved" />
        </p>
        <dl class="mt-1 flex flex-wrap gap-x-3 text-[13px] text-fg-2">
          <div v-if="row.rank !== null" class="flex gap-1">
            <dt class="text-fg-3">{{ t("research.shared.rank") }}</dt>
            <dd>{{ number(row.rank) }}</dd>
          </div>
          <div v-if="row.estimatedTraffic !== null" class="flex gap-1">
            <dt class="text-fg-3">{{ t("research.shared.trafficShort") }}</dt>
            <dd>{{ number(row.estimatedTraffic) }}</dd>
          </div>
          <div v-if="row.volume !== null" class="flex gap-1">
            <dt class="text-fg-3">{{ t("research.shared.volumeShort") }}</dt>
            <dd>{{ number(row.volume) }}</dd>
          </div>
          <div v-if="row.cpc !== null" class="flex gap-1" data-mobile-cpc>
            <dt class="text-fg-3">{{ t("research.shared.cpc") }}</dt>
            <dd class="whitespace-nowrap tabular-nums">{{ cpc(row.cpc) }}</dd>
          </div>
          <div v-if="row.difficulty !== null" class="flex gap-1">
            <dt class="text-fg-3">{{ t("research.shared.difficulty") }}</dt>
            <dd>{{ row.difficulty }}</dd>
          </div>
        </dl>
        <p class="truncate font-mono text-[12.5px] text-fg-3">
          {{ path(row.rankingUrl) }}
        </p>
      </div>
    </li>
  </ul>
</template>
