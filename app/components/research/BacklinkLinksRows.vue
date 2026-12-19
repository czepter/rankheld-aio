<script setup lang="ts">
/* One row per link, or per linking domain with its strongest link. */
import { dayLabel, pathOf } from "~/utils/backlinks-view";
import type { BacklinkSort } from "~/utils/backlinks-view";
import { formatUnitCount } from "~~/shared/utils/money";
import { truncateForDisplay } from "~~/shared/utils/foreign-content";
import type { BacklinkLinkRow } from "~~/shared/types/backlink-tables";

const props = defineProps<{
  rows: BacklinkLinkRow[];
  sort: BacklinkSort;
  /** "Alle 6 Links dieser Domain" shows in the view one per domain. */
  perDomain: boolean;
  /** The domain whose panel is open. */
  selected?: string | null;
}>();

const emit = defineEmits<{
  sort: [sort: BacklinkSort];
  domain: [row: BacklinkLinkRow];
}>();

const { t, locale } = useI18n();

const WIDTHS = [29, 12, 14, 15, 7, 8, 6, 9];

const number = (value: number | null) =>
  formatUnitCount(value, locale.value) ?? "–";
const text = (value: string | null) =>
  value === null ? "" : truncateForDisplay(value).text;
const offersDomain = (row: BacklinkLinkRow) =>
  props.perDomain && row.sourceDomainKey !== null && (row.domainLinks ?? 0) > 1;
</script>

<template>
  <table class="rh-table min-w-[980px] table-fixed">
    <colgroup>
      <col
        v-for="(width, i) in WIDTHS"
        :key="i"
        :style="{ width: `${width}%` }"
      />
    </colgroup>
    <thead>
      <tr>
        <th>{{ t("research.backlinks.table.source") }}</th>
        <th>{{ t("research.backlinks.table.target") }}</th>
        <th>{{ t("research.backlinks.table.anchor") }}</th>
        <th>{{ t("research.backlinks.table.flags") }}</th>
        <ResearchBacklinkSortHeader
          column="linkAuthority"
          :sort="sort"
          right
          @sort="emit('sort', $event)"
        >
          {{ t("research.backlinks.table.authority") }}
        </ResearchBacklinkSortHeader>
        <ResearchBacklinkSortHeader
          column="sourceDomainRank"
          :sort="sort"
          right
          @sort="emit('sort', $event)"
        >
          {{ t("research.backlinks.table.domainRank") }}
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
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="(row, index) in rows"
        :key="index"
        :class="
          selected && row.sourceDomainKey === selected
            ? 'bg-[color-mix(in_srgb,var(--blue)_9%,transparent)]'
            : ''
        "
      >
        <td class="!whitespace-normal align-top">
          <p
            v-if="row.sourceTitle"
            class="truncate text-fg"
            :title="row.sourceTitle"
          >
            {{ text(row.sourceTitle) }}
          </p>
          <ResearchExternalUrl
            v-if="row.sourceUrl"
            :url="row.sourceUrl"
            :cut="row.sourceUrlCut"
          />
          <button
            v-if="offersDomain(row)"
            type="button"
            class="rh-link mt-1 flex cursor-pointer items-center gap-1 text-[13px]"
            @click="emit('domain', row)"
          >
            <Icon
              name="lucide:chevron-right"
              class="size-3.5"
              aria-hidden="true"
            />
            {{
              t("research.backlinks.table.allOfDomain", {
                count: number(row.domainLinks),
              })
            }}
          </button>
        </td>
        <td
          class="truncate align-top font-mono !text-[13px] text-fg-2"
          :title="row.targetUrl ?? ''"
        >
          {{ pathOf(row.targetUrl) }}
        </td>
        <td class="!whitespace-normal align-top break-words">
          {{ text(row.anchor) }}
        </td>
        <td class="!whitespace-normal align-top">
          <ResearchBacklinkFlags :row="row" />
        </td>
        <td class="text-right align-top tabular-nums">
          {{ number(row.linkAuthority) }}
        </td>
        <td class="text-right align-top tabular-nums">
          {{ number(row.sourceDomainRank) }}
        </td>
        <td class="text-right align-top tabular-nums">
          {{ number(row.spamScore) }}
        </td>
        <td class="align-top tabular-nums">
          {{ dayLabel(row.firstSeen, locale) }}
        </td>
      </tr>
    </tbody>
  </table>
</template>
