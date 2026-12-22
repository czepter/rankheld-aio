<script setup lang="ts">
/* The most linked pages of a domain. */
import { computed } from "vue";

import { pathOf } from "~/utils/backlinks-view";
import type { BacklinkSort } from "~/utils/backlinks-view";
import { formatUnitCount } from "~~/shared/utils/money";
import type { BacklinkPageRow } from "~~/shared/types/backlink-tables";

const props = defineProps<{
  rows: BacklinkPageRow[];
  sort: BacklinkSort;
}>();

const emit = defineEmits<{
  sort: [sort: BacklinkSort];
  links: [url: string];
}>();

const { t, locale } = useI18n();

const number = (value: number | null) =>
  formatUnitCount(value, locale.value) ?? "–";
const most = computed(() =>
  Math.max(1, ...props.rows.map((row) => row.backlinks ?? 0)),
);
const tone = (status: number) =>
  status >= 400 ? "bad" : status >= 300 ? "warn" : "ok";
</script>

<template>
  <table class="rh-table min-w-[980px]">
    <thead>
      <tr>
        <th>{{ t("research.backlinks.table.page") }}</th>
        <ResearchBacklinkSortHeader
          column="backlinks"
          :sort="sort"
          right
          @sort="emit('sort', $event)"
        >
          {{ t("research.backlinks.figures.backlinks") }}
        </ResearchBacklinkSortHeader>
        <ResearchBacklinkSortHeader
          column="referringDomains"
          :sort="sort"
          right
          @sort="emit('sort', $event)"
        >
          {{ t("research.backlinks.figures.referringDomains") }}
        </ResearchBacklinkSortHeader>
        <ResearchBacklinkSortHeader
          column="rank"
          :sort="sort"
          right
          @sort="emit('sort', $event)"
        >
          {{ t("research.backlinks.figures.rank") }}
        </ResearchBacklinkSortHeader>
        <th class="text-right">
          {{ t("research.backlinks.figures.brokenBacklinks") }}
        </th>
        <th>{{ t("research.backlinks.table.status") }}</th>
        <th>
          <span class="sr-only">{{ t("research.backlinks.tabs.links") }}</span>
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(row, index) in rows" :key="index">
        <td
          class="max-w-[320px] truncate font-mono !text-[13px]"
          :title="row.url ?? ''"
        >
          {{ pathOf(row.url) }}
        </td>
        <td class="text-right tabular-nums">
          <span class="inline-flex items-center justify-end gap-2.5">
            <span class="flex w-[90px] justify-end" aria-hidden="true">
              <span
                class="h-1.5 rounded-l-full bg-blue"
                :style="{ width: `${((row.backlinks ?? 0) / most) * 100}%` }"
              />
            </span>
            <span class="min-w-10">{{ number(row.backlinks) }}</span>
          </span>
        </td>
        <td class="text-right tabular-nums">
          {{ number(row.referringDomains) }}
        </td>
        <td class="text-right tabular-nums">{{ number(row.rank) }}</td>
        <td class="text-right tabular-nums">
          {{ row.brokenBacklinks ? number(row.brokenBacklinks) : "" }}
        </td>
        <td>
          <RhChip
            v-if="row.providerStatus !== null"
            :tone="tone(row.providerStatus)"
          >
            {{ row.providerStatus }}
          </RhChip>
        </td>
        <td class="text-right">
          <button
            v-if="row.url && !row.urlCut"
            type="button"
            class="rh-link cursor-pointer"
            @click="emit('links', row.url)"
          >
            {{ t("research.backlinks.tabs.links") }}
          </button>
        </td>
      </tr>
    </tbody>
  </table>
</template>
