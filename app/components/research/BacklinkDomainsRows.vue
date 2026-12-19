<script setup lang="ts">
/* Referring domains; "Links" opens the panel of one. */
import { dayLabel } from "~/utils/backlinks-view";
import type { BacklinkSort } from "~/utils/backlinks-view";
import { formatUnitCount } from "~~/shared/utils/money";
import {
  EXTERNAL_LINK_REL,
  safeExternalHref,
} from "~~/shared/utils/foreign-content";
import type { BacklinkDomainRow } from "~~/shared/types/backlink-tables";

defineProps<{
  rows: BacklinkDomainRow[];
  sort: BacklinkSort;
  selected?: string | null;
}>();

const emit = defineEmits<{
  sort: [sort: BacklinkSort];
  domain: [row: BacklinkDomainRow];
}>();

const { t, locale } = useI18n();

const number = (value: number | null) =>
  formatUnitCount(value, locale.value) ?? "–";
const href = (row: BacklinkDomainRow) =>
  row.domainKey ? safeExternalHref(`https://${row.domainKey}`) : null;
</script>

<template>
  <table class="rh-table min-w-[980px]">
    <thead>
      <tr>
        <th>{{ t("research.backlinks.table.domain") }}</th>
        <ResearchBacklinkSortHeader
          column="backlinks"
          :sort="sort"
          right
          @sort="emit('sort', $event)"
        >
          {{ t("research.backlinks.figures.backlinks") }}
        </ResearchBacklinkSortHeader>
        <th class="text-right">
          {{ t("research.backlinks.figures.referringPages") }}
        </th>
        <ResearchBacklinkSortHeader
          column="rank"
          :sort="sort"
          right
          @sort="emit('sort', $event)"
        >
          {{ t("research.backlinks.figures.rank") }}
        </ResearchBacklinkSortHeader>
        <ResearchBacklinkSortHeader
          column="spamScore"
          :sort="sort"
          right
          @sort="emit('sort', $event)"
        >
          {{ t("research.backlinks.table.spam") }}
        </ResearchBacklinkSortHeader>
        <ResearchBacklinkSortHeader
          column="firstSeen"
          :sort="sort"
          @sort="emit('sort', $event)"
        >
          {{ t("research.backlinks.table.firstSeen") }}
        </ResearchBacklinkSortHeader>
        <th class="text-right">
          {{ t("research.backlinks.table.brokenLinks") }}
        </th>
        <th class="text-right">
          {{ t("research.backlinks.figures.brokenPages") }}
        </th>
        <th>
          <span class="sr-only">{{ t("research.backlinks.tabs.links") }}</span>
        </th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="(row, index) in rows"
        :key="index"
        :class="
          selected && row.domainKey === selected
            ? 'bg-[color-mix(in_srgb,var(--blue)_9%,transparent)]'
            : ''
        "
      >
        <td>
          <a
            v-if="href(row)"
            :href="href(row)!"
            target="_blank"
            :rel="EXTERNAL_LINK_REL"
            class="text-blue-ink no-underline hover:underline"
            >{{ row.domain }}</a
          >
          <span v-else>{{ row.domain }}</span>
        </td>
        <td class="text-right tabular-nums">{{ number(row.backlinks) }}</td>
        <td class="text-right tabular-nums">
          {{ number(row.referringPages) }}
        </td>
        <td class="text-right tabular-nums">{{ number(row.rank) }}</td>
        <td class="text-right tabular-nums">{{ number(row.spamScore) }}</td>
        <td class="tabular-nums">{{ dayLabel(row.firstSeen, locale) }}</td>
        <td class="text-right tabular-nums">
          {{ row.brokenBacklinks ? number(row.brokenBacklinks) : "" }}
        </td>
        <td class="text-right tabular-nums">
          {{ row.brokenPages ? number(row.brokenPages) : "" }}
        </td>
        <td class="text-right">
          <button
            v-if="row.domainKey"
            type="button"
            class="rh-link cursor-pointer"
            @click="emit('domain', row)"
          >
            {{ t("research.backlinks.tabs.links") }}
          </button>
        </td>
      </tr>
    </tbody>
  </table>
</template>
