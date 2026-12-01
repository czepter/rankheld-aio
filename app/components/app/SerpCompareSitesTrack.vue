<script setup lang="ts">
import {
  adjacentMeasuredDate,
  buildCompareSitesTrack,
  type CompareSitesMeasuredSlot,
  type CompareSitesTrackState,
} from "~/utils/serp-compare-sites";
import type { RankHistoryPoint } from "~~/shared/types/serp-rankings";

const props = defineProps<{ history: RankHistoryPoint[] }>();

const { t, locale } = useI18n();

const slots = computed(() => buildCompareSitesTrack(props.history));

const measuredSlots = computed(() =>
  slots.value.filter((slot): slot is CompareSitesMeasuredSlot => slot.measured),
);

// null follows the latest measured day.
const pickedDate = ref<string | null>(null);

// A new date range brings a new series.
watch(
  () => props.history,
  () => {
    pickedDate.value = null;
  },
);

const selected = computed(
  () =>
    measuredSlots.value.find((slot) => slot.date === pickedDate.value) ??
    measuredSlots.value.at(-1) ??
    null,
);

const dateFormatter = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      day: "numeric",
      month: "short",
      year: "numeric",
      // Bare calendar dates: local time would shift them a day west of UTC.
      timeZone: "UTC",
    }),
);

function formatDate(isoDate: string): string {
  return dateFormatter.value.format(new Date(`${isoDate}T00:00:00.000Z`));
}

function dayText(slot: CompareSitesMeasuredSlot): string {
  return t("serp.compareSites.track.dayLabel", {
    date: formatDate(slot.date),
    presence: t(slot.presenceText.key, slot.presenceText.params),
    placement: t(slot.placement.key, slot.placement.params),
  });
}

// Shape, not only colour, tells the three states apart: filled square,
// outlined square, small dot. All three keep full-strength colour: a gap is
// blank, so even the dot alone has to be clearly visible.
const MARK_CLASSES: Record<CompareSitesTrackState, string> = {
  own: "size-3.5 rounded-[3px] bg-foreground",
  without: "size-3.5 rounded-[3px] border-2 border-muted-foreground",
  absent: "size-1.5 rounded-full bg-muted-foreground",
};

const LEGEND: { state: CompareSitesTrackState; labelKey: string }[] = [
  { state: "own", labelKey: "serp.compareSites.track.legendOwn" },
  { state: "without", labelKey: "serp.compareSites.track.legendWithout" },
  { state: "absent", labelKey: "serp.compareSites.track.legendAbsent" },
];

const cells = ref<HTMLElement | null>(null);

function moveSelection(fromDate: string, step: -1 | 1) {
  const date = adjacentMeasuredDate(slots.value, fromDate, step);
  pickedDate.value = date;
  nextTick(() => {
    cells.value
      ?.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)
      ?.focus();
  });
}
</script>

<template>
  <div v-if="slots.length > 0" class="prototype-card min-w-0 space-y-2 p-4">
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <h2 class="text-sm font-semibold">
        {{ t("serp.compareSites.track.title") }}
      </h2>
      <ul class="flex flex-wrap gap-x-3 gap-y-1">
        <li
          v-for="entry in LEGEND"
          :key="entry.state"
          class="flex items-center gap-1.5 text-[11px] text-muted-foreground"
        >
          <span
            class="flex size-3.5 items-center justify-center"
            aria-hidden="true"
          >
            <span :class="MARK_CLASSES[entry.state]" />
          </span>
          {{ t(entry.labelKey) }}
        </li>
      </ul>
    </div>

    <div
      ref="cells"
      class="flex flex-wrap"
      role="group"
      :aria-label="t('serp.compareSites.track.title')"
    >
      <template v-for="slot in slots" :key="slot.date">
        <!-- One tab stop for the whole track; the arrows move inside it. -->
        <button
          v-if="slot.measured"
          type="button"
          class="flex size-6 shrink-0 items-center justify-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :class="
            slot.date === selected?.date
              ? 'bg-secondary ring-2 ring-inset ring-foreground'
              : ''
          "
          :data-date="slot.date"
          :tabindex="slot.date === selected?.date ? 0 : -1"
          :aria-pressed="slot.date === selected?.date"
          :aria-label="dayText(slot)"
          :title="dayText(slot)"
          @click="pickedDate = slot.date"
          @mouseenter="pickedDate = slot.date"
          @focus="pickedDate = slot.date"
          @keydown.left.prevent="moveSelection(slot.date, -1)"
          @keydown.right.prevent="moveSelection(slot.date, 1)"
        >
          <span :class="MARK_CLASSES[slot.state]" aria-hidden="true" />
        </button>
        <span v-else class="size-6 shrink-0" aria-hidden="true" />
      </template>
    </div>

    <!-- One range, not two edge labels: the cells are left-aligned and wrap, so
         dates pinned to the card's edges would not mark the track's ends. -->
    <p class="text-[11px] tabular-nums text-muted-foreground">
      {{ formatDate(slots[0]!.date) }} – {{ formatDate(slots.at(-1)!.date) }}
    </p>

    <!-- title does not work on touch, so the selected day is also spelled out. -->
    <p v-if="selected" class="text-xs text-foreground">
      {{ dayText(selected) }}
    </p>
  </div>
</template>
