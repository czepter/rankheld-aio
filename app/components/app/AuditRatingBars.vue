<script setup lang="ts">
import { RATING_FILL, type RatingRow } from "~/utils/audit-overview";

/* One bar per metric: how many of the measured pages are good, need work or
   are poor. A page that still waits for its measurement is a grey part. */
defineProps<{ rows: RatingRow[] }>();

const { t } = useI18n();

const parts = (row: RatingRow) => [
  { key: "good" as const, count: row.good, fill: RATING_FILL.good },
  {
    key: "improve" as const,
    count: row.improve,
    fill: RATING_FILL["needs-improvement"],
  },
  { key: "poor" as const, count: row.poor, fill: RATING_FILL.poor },
];
</script>

<template>
  <ul class="max-w-[880px]">
    <li
      v-for="row in rows"
      :key="row.key"
      class="flex items-center gap-3 border-b border-line-soft py-2.5 last:border-b-0 sm:gap-5"
    >
      <div class="w-[96px] shrink-0 sm:w-[210px]">
        <div class="text-[15px] text-fg">{{ row.label }}</div>
        <div v-if="row.sub" class="text-[13px] text-fg-2">{{ row.sub }}</div>
      </div>
      <div
        class="flex h-5 max-w-[580px] min-w-0 flex-1 gap-[3px]"
        role="img"
        :aria-label="
          t('audit.overview.ratingLabel', {
            good: row.good,
            improve: row.improve,
            poor: row.poor,
          })
        "
      >
        <template v-for="part in parts(row)" :key="part.key">
          <span
            v-if="part.count > 0"
            class="grid min-w-0 place-items-center rounded-[5px] text-[12.5px] font-semibold text-on-fg"
            :class="part.fill"
            :style="{ flex: part.count }"
          >
            {{ part.count }}
          </span>
        </template>
        <span
          v-if="row.pending > 0"
          class="grid min-w-0 place-items-center rounded-[5px] bg-track text-[12.5px] text-fg-2"
          :style="{ flex: row.pending }"
        >
          {{ t("audit.overview.ratings.pending") }}
        </span>
      </div>
    </li>
  </ul>
</template>
