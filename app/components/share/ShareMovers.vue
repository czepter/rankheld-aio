<script setup lang="ts">
import { asOfLine } from "~/utils/as-of-line";
import { shareDay } from "~/utils/share-view";
import type { ShareMover } from "~~/shared/types/share";
import type { DaySpan } from "~~/shared/utils/day-span";
import { pastDepth } from "~~/shared/utils/rank-movement";
import { DELTA_TONE_CLASS } from "~~/shared/utils/rh-delta";

/* Winners or losers: keyword, position, places gained or lost, or that the
   keyword left or entered the list (RANKH-148): then a word, not a number. */
const props = defineProps<{
  title: string;
  rows: ShareMover[];
  /** The measured days of the rows. */
  asOf?: DaySpan | null;
}>();

const { t, locale } = useI18n();
const asOfText = computed(() =>
  asOfLine(t, props.asOf ?? null, (day) => shareDay(day, locale.value)),
);
</script>

<template>
  <RhCard class="min-w-0">
    <h2
      class="text-[17px] font-medium text-fg"
      :class="asOfText ? 'mb-1' : 'mb-2'"
    >
      {{ title }}
    </h2>
    <p v-if="asOfText" class="mb-2 text-[13px] text-fg-2">{{ asOfText }}</p>
    <p v-if="rows.length === 0" class="text-sm text-fg-2">
      {{ t("sharePage.noChanges") }}
    </p>
    <table v-else class="w-full table-fixed border-collapse text-sm">
      <caption class="sr-only">
        {{
          title
        }}
      </caption>
      <thead>
        <tr class="border-b border-line-soft text-[13px] text-fg-2">
          <th scope="col" class="py-2 text-left font-normal">
            {{ t("sharePage.keyword") }}
          </th>
          <th scope="col" class="w-20 py-2 text-right font-normal">
            {{ t("sharePage.position") }}
          </th>
          <th scope="col" class="w-28 py-2 text-right font-normal">
            <span aria-hidden="true">+/−</span>
            <span class="sr-only">{{ t("sharePage.change") }}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, index) in rows"
          :key="index"
          class="border-b border-line-soft last:border-b-0"
        >
          <th
            scope="row"
            class="py-2 pr-3 text-left font-normal wrap-anywhere text-fg"
          >
            {{ row.keyword }}
          </th>
          <td class="py-2 text-right">
            {{
              row.position ??
              (row.crossed?.kind === "left"
                ? pastDepth(row.crossed.depth)
                : "—")
            }}
          </td>
          <td class="py-2 text-right">
            <span
              v-if="row.crossed"
              :class="
                DELTA_TONE_CLASS[
                  row.crossed.kind === 'entered' ? 'better' : 'worse'
                ]
              "
            >
              <span aria-hidden="true">{{
                t(
                  row.crossed.kind === "entered"
                    ? "sharePage.moverEntered"
                    : "sharePage.moverLeft",
                )
              }}</span>
              <span class="sr-only">{{
                t(
                  row.crossed.kind === "entered"
                    ? "sharePage.moverEnteredLabel"
                    : "sharePage.moverLeftLabel",
                  { depth: row.crossed.depth },
                )
              }}</span>
            </span>
            <ShareChange v-else :change="row.change" />
          </td>
        </tr>
      </tbody>
    </table>
  </RhCard>
</template>
