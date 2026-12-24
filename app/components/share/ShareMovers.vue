<script setup lang="ts">
import { asOfLine } from "~/utils/as-of-line";
import { shareDay } from "~/utils/share-view";
import type { ShareMover } from "~~/shared/types/share";
import type { DaySpan } from "~~/shared/utils/day-span";

/* Winners or losers: keyword, position, places gained or lost. */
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
          <th scope="col" class="w-14 py-2 text-right font-normal">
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
          <td class="py-2 text-right">{{ row.position ?? "—" }}</td>
          <td class="py-2 text-right">
            <ShareChange :change="row.change" />
          </td>
        </tr>
      </tbody>
    </table>
  </RhCard>
</template>
