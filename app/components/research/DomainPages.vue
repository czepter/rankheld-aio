<script setup lang="ts">
/* The pages table of a domain search. */
import { computed } from "vue";

import type {
  DomainPageRow,
  DomainPageSortKey,
  DomainSort,
} from "~~/shared/types/domain-research";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import { formatNumber } from "~/utils/research-ui";

const props = defineProps<{
  rows: DomainPageRow[];
  sort: DomainSort<DomainPageSortKey>;
  host: string;
}>();
const emit = defineEmits<{ sort: [column: DomainPageSortKey] }>();

const { t, locale } = useI18n();

const number = (value: number | null) => formatNumber(value, locale.value);
const path = (url: string) => displayProjectRelativeUrl(url, props.host);
const top = computed(() =>
  Math.max(0, ...props.rows.map((row) => row.estimatedTraffic ?? 0)),
);
const share = (value: number | null) =>
  top.value > 0 && value ? Math.max(3, (value / top.value) * 100) : 0;

const MOBILE_SORT_COLUMNS: readonly DomainPageSortKey[] = [
  "traffic",
  "keywordCount",
];
const mobileSortOptions = computed(() =>
  MOBILE_SORT_COLUMNS.map((value) => ({
    value,
    label: t(`research.domain.sort.columns.${value}`),
  })),
);
function onMobileSortChange(value: string) {
  const column = value as DomainPageSortKey;
  if (column !== props.sort.key) emit("sort", column);
}
</script>

<template>
  <div class="hidden overflow-x-auto sm:block">
    <table class="w-full text-sm" data-domain-pages>
      <thead class="border-b border-line text-[13px] text-fg-2">
        <tr>
          <th scope="col" class="px-3.5 py-3 text-left font-normal">
            {{ t("research.domain.columns.page") }}
          </th>
          <ResearchSortHeader
            :label="t('research.domain.columns.traffic')"
            column="traffic"
            :sort="sort"
            @sort="emit('sort', 'traffic')"
          />
          <ResearchSortHeader
            :label="t('research.shared.keywords')"
            column="keywordCount"
            :sort="sort"
            right
            @sort="emit('sort', 'keywordCount')"
          />
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.url"
          class="border-b border-line-soft last:border-b-0"
        >
          <td
            class="max-w-[200px] truncate px-3.5 py-3 font-mono text-[12.5px] text-fg sm:max-w-[520px]"
            :title="row.url"
          >
            {{ path(row.url) }}
          </td>
          <td class="px-3.5 py-3">
            <span class="flex items-center gap-2.5">
              <span class="hidden w-[88px] sm:block" aria-hidden="true">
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
            {{ number(row.keywordCount) }}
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
      data-domain-pages-mobile-sort
      @update:model-value="onMobileSortChange"
    />
    <button
      type="button"
      class="inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center rounded-md bg-raised px-2.5 text-[13px] font-medium text-fg hover:bg-btn-hover"
      :aria-label="
        sort.dir === 'asc' ? t('list.sortAscending') : t('list.sortDescending')
      "
      data-domain-pages-mobile-sort-dir
      @click="emit('sort', sort.key)"
    >
      {{ sort.dir === "asc" ? "↑" : "↓" }}
    </button>
  </div>

  <ul class="sm:hidden" data-domain-pages-mobile>
    <li
      v-for="row in rows"
      :key="row.url"
      class="border-b border-line-soft px-3.5 py-3 last:border-b-0"
    >
      <p class="truncate font-mono text-[12.5px] text-fg" :title="row.url">
        {{ path(row.url) }}
      </p>
      <dl class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-fg-2">
        <div class="flex gap-1">
          <dt class="text-fg-3">{{ t("research.shared.trafficShort") }}</dt>
          <dd class="tabular-nums">{{ number(row.estimatedTraffic) }}</dd>
        </div>
        <div class="flex gap-1">
          <dt class="text-fg-3">{{ t("research.shared.keywords") }}</dt>
          <dd class="tabular-nums">{{ number(row.keywordCount) }}</dd>
        </div>
      </dl>
    </li>
  </ul>
</template>
