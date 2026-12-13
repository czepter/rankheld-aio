<script setup lang="ts">
/* One tab of the keyword gap: the own rank next to the competitors'. */
import { computed } from "vue";

import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import { formatCpc, formatNumber } from "~/utils/research-ui";
import type { GapRow, GapSortKey } from "~~/shared/types/competitor-research";

const props = defineProps<{
  rows: GapRow[];
  /** Competitor hosts, in the order of `GapRow.competitors`. */
  competitors: string[];
  ownHost: string;
  sort: { key: GapSortKey; dir: "asc" | "desc" };
  selected: string[];
}>();
const emit = defineEmits<{
  sort: [column: GapSortKey];
  toggle: [keyword: string];
  toggleAll: [];
}>();

const { t, locale } = useI18n();

const number = (value: number | null, digits = 0) =>
  formatNumber(value, locale.value, digits);
const path = (url: string | null) =>
  url ? displayProjectRelativeUrl(url, props.ownHost) : "";
const rank = (value: number | null | undefined) =>
  typeof value === "number" ? number(value) : "–";

const isSelected = (keyword: string) => props.selected.includes(keyword);
const allSelected = computed(
  () =>
    props.rows.length > 0 && props.rows.every((row) => isSelected(row.keyword)),
);
const measured = (row: GapRow) => {
  if (!row.gsc) return null;
  const impressions = t("research.gap.impressions", {
    count: number(row.gsc.impressions),
  });
  return row.gsc.position === null
    ? impressions
    : `${impressions} · ${t("research.gap.position", {
        position: number(row.gsc.position, 1),
      })}`;
};
const HEAD = "px-3.5 py-3 font-normal whitespace-nowrap";
</script>

<template>
  <div class="hidden overflow-x-auto sm:block">
    <table class="w-full text-sm" data-gap-table>
      <thead class="border-b border-line text-[13px] text-fg-2">
        <tr>
          <th scope="col" class="w-10 py-3 pl-3.5">
            <input
              type="checkbox"
              class="size-4 cursor-pointer align-middle accent-blue"
              :checked="allSelected"
              :aria-label="t('research.shared.selectAll')"
              data-select-all
              @change="emit('toggleAll')"
            />
          </th>
          <ResearchSortHeader
            :label="t('research.shared.keyword')"
            column="keyword"
            :sort="sort"
            @sort="emit('sort', 'keyword')"
          />
          <ResearchSortHeader
            :label="t('research.shared.volume')"
            column="volume"
            :sort="sort"
            right
            @sort="emit('sort', 'volume')"
          />
          <ResearchSortHeader
            :label="t('research.shared.difficulty')"
            column="difficulty"
            :sort="sort"
            @sort="emit('sort', 'difficulty')"
          />
          <th scope="col" :class="[HEAD, 'text-right']">
            {{ t("research.shared.cpc") }}
          </th>
          <ResearchSortHeader
            :label="t('research.shared.you')"
            column="ownRank"
            :sort="sort"
            @sort="emit('sort', 'ownRank')"
          />
          <th
            v-for="domain in competitors"
            :key="domain"
            scope="col"
            :class="[HEAD, 'text-right']"
          >
            {{ domain }}
          </th>
          <th scope="col" :class="[HEAD, 'text-left']">
            {{ t("research.gap.searchConsole") }}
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
            <input
              type="checkbox"
              class="size-4 cursor-pointer align-middle accent-blue"
              :checked="isSelected(row.keyword)"
              :aria-label="
                t('research.shared.selectRow', { name: row.keyword })
              "
              data-select-row
              @change="emit('toggle', row.keyword)"
            />
          </td>
          <td class="px-3.5 py-3 text-fg">
            {{ row.keyword }}
            <ResearchKeywordTags
              :tracked="row.tracked"
              :saved="row.saved"
              :uncertain="!row.certain"
            />
          </td>
          <td class="px-3.5 py-3 text-right tabular-nums">
            {{ number(row.volume) }}
          </td>
          <td class="px-3.5 py-3">
            <ResearchDifficulty :value="row.difficulty" />
          </td>
          <td class="px-3.5 py-3 text-right whitespace-nowrap tabular-nums">
            {{ formatCpc(row.cpc, locale) }}
          </td>
          <td class="px-3.5 py-3 whitespace-nowrap">
            <span v-if="row.ownRank === null && !row.ownUrl" class="text-fg-3"
              >–</span
            >
            <template v-else>
              <span class="tabular-nums">{{ rank(row.ownRank) }}</span>
              <span class="ml-2 font-mono text-[12.5px] text-fg-3">{{
                path(row.ownUrl)
              }}</span>
            </template>
          </td>
          <td
            v-for="(domain, index) in competitors"
            :key="domain"
            class="px-3.5 py-3 text-right tabular-nums"
          >
            <span :class="row.competitors[index] ? '' : 'text-fg-3'">{{
              rank(row.competitors[index]?.rank)
            }}</span>
          </td>
          <td class="px-3.5 py-3 text-[13px] text-fg-2">
            <template v-if="row.gsc">
              {{ measured(row) }}
              <span class="text-fg-3">{{ t("research.gap.measured") }}</span>
            </template>
            <span v-else class="text-fg-3">–</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>

  <ul class="sm:hidden" data-gap-mobile>
    <li
      v-for="row in rows"
      :key="row.keyword"
      class="flex gap-3 border-b border-line-soft px-3.5 py-3 last:border-b-0"
      :class="isSelected(row.keyword) ? 'bg-card-2' : ''"
    >
      <input
        type="checkbox"
        class="mt-0.5 size-4 shrink-0 cursor-pointer accent-blue"
        :checked="isSelected(row.keyword)"
        :aria-label="t('research.shared.selectRow', { name: row.keyword })"
        @change="emit('toggle', row.keyword)"
      />
      <div class="min-w-0 flex-1">
        <p class="text-sm text-fg">
          {{ row.keyword }}
          <ResearchKeywordTags
            :tracked="row.tracked"
            :saved="row.saved"
            :uncertain="!row.certain"
          />
        </p>
        <dl class="mt-1 flex flex-wrap gap-x-3 text-[13px] text-fg-2">
          <div v-if="row.volume !== null" class="flex gap-1">
            <dt class="text-fg-3">{{ t("research.shared.volumeShort") }}</dt>
            <dd>{{ number(row.volume) }}</dd>
          </div>
          <div v-if="row.difficulty !== null" class="flex gap-1">
            <dt class="text-fg-3">{{ t("research.shared.difficulty") }}</dt>
            <dd>{{ row.difficulty }}</dd>
          </div>
          <div class="flex gap-1">
            <dt class="text-fg-3">{{ t("research.shared.you") }}</dt>
            <dd>{{ rank(row.ownRank) }}</dd>
          </div>
          <div
            v-for="(domain, index) in competitors"
            :key="domain"
            class="flex gap-1"
          >
            <dt class="text-fg-3">{{ domain }}</dt>
            <dd>{{ rank(row.competitors[index]?.rank) }}</dd>
          </div>
        </dl>
        <p v-if="row.gsc" class="text-[12.5px] text-fg-3">
          {{ measured(row) }} {{ t("research.gap.measured") }}
        </p>
      </div>
    </li>
  </ul>
</template>
