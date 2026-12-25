<script setup lang="ts">
import { shareDay, shareNumber, sharePath } from "~/utils/share-view";
import { formatShortDay } from "~/utils/rh-chart";
import { unknownRankHint, unknownRankLabel } from "~/utils/unknown-rank";

import type { ShareGroupData } from "~~/shared/types/share";

const props = defineProps<{
  data: ShareGroupData;
  updatedAt: string | null;
}>();

const { t, locale } = useI18n();

const tiles = computed(() => {
  const { summary, measurementDepth: depth } = props.data;
  /* A tile beyond the measured depth would repeat the one before it. */
  const tops = (["top3", "top10", "top20", "top100"] as const).filter(
    (key) =>
      (key !== "top20" || depth > 10) && (key !== "top100" || depth > 20),
  );
  return [
    { key: "keywords", value: String(summary.keywordCount) },
    {
      key: "averagePosition",
      value:
        summary.averagePosition === null
          ? "—"
          : shareNumber(summary.averagePosition, locale.value),
    },
    ...tops.map((key) => ({
      key,
      value: String(summary[key]),
    })),
  ].map((tile) => ({
    ...tile,
    label: t(`sharePage.${tile.key}`, { depth }),
  }));
});
</script>

<template>
  <ShareHeading :title="data.name">
    <RhChip>
      {{
        updatedAt
          ? t("sharePage.measured", { date: shareDay(updatedAt, locale) })
          : t("sharePage.noMeasurement")
      }}
    </RhChip>
  </ShareHeading>

  <RhDetailKpiStrip fit :items="tiles" />

  <RhCard class="mt-5 !px-2 !py-1">
    <p v-if="data.rows.length === 0" class="px-3 py-3 text-sm text-fg-2">
      {{ t("sharePage.noKeywords") }}
    </p>
    <AppTableScroll v-else :label="data.name">
      <table class="rh-table">
        <caption class="sr-only">
          {{
            data.name
          }}
        </caption>
        <thead>
          <tr>
            <th scope="col">{{ t("sharePage.keyword") }}</th>
            <th scope="col">{{ t("sharePage.location") }}</th>
            <th scope="col">{{ t("sharePage.deviceHead") }}</th>
            <th scope="col" class="text-right">
              {{ t("sharePage.position") }}
            </th>
            <th scope="col" class="text-right">{{ t("sharePage.change") }}</th>
            <th scope="col">{{ t("sharePage.rankingPage") }}</th>
            <th scope="col" class="text-right">
              {{ t("sharePage.measuredHead") }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, index) in data.rows" :key="index">
            <th
              scope="row"
              class="static min-w-44 !border-line-soft !py-2 !text-sm !font-normal !whitespace-normal !text-fg [tr:last-child>&]:!border-b-0"
            >
              {{ row.keyword }}
            </th>
            <td>{{ row.location ?? "—" }}</td>
            <td>{{ t(`sharePage.device.${row.device}`) }}</td>
            <td class="text-right">
              <span
                v-if="row.position === null && row.positionUnknown"
                class="text-fg-2"
                :title="unknownRankHint(t, row.checkedDepth)"
                >{{ unknownRankLabel(t) }}
                <span class="sr-only">{{
                  unknownRankHint(t, row.checkedDepth)
                }}</span></span
              >
              <template v-else>{{ row.position ?? "—" }}</template>
            </td>
            <td class="text-right"><ShareChange :change="row.change" /></td>
            <td class="font-mono">
              {{ row.rankingUrl ? sharePath(row.rankingUrl) : "—" }}
            </td>
            <td class="text-right">
              {{
                row.lastMeasuredOn
                  ? formatShortDay(row.lastMeasuredOn, locale)
                  : "—"
              }}
            </td>
          </tr>
        </tbody>
      </table>
    </AppTableScroll>
  </RhCard>
</template>
