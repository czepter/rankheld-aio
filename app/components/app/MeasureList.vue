<script setup lang="ts">
import { formatShortDay } from "~/utils/rh-chart";
import {
  measurePageLabel,
  measureSinceDay,
  type MeasureGroup,
} from "~/utils/measures";
import type { RhChipTone } from "~/utils/rh-types";
import type { MeasureDto, MeasurePriority } from "~~/shared/types/measures";

/* The groups of measures as one table. The tick is a button of its own, so it
   never selects the row; the row's own button covers the rest. */
const props = defineProps<{
  groups: MeasureGroup[];
  selectedId: string | null;
  domain: string;
  /** The measures being saved: their ticks wait. */
  busyIds: readonly string[];
  /** The line under the table. */
  footer: string;
}>();

const emit = defineEmits<{
  select: [id: string];
  tick: [measure: MeasureDto];
}>();

const { locale } = useI18n();

const PRIORITY_TONE: Record<MeasurePriority, RhChipTone> = {
  critical: "bad",
  high: "warn",
  medium: "neutral",
  low: "neutral",
};

const gridColumns =
  "grid-cols-[24px_minmax(0,1fr)_auto] md:grid-cols-[24px_minmax(0,1fr)_96px_110px_64px]";

/* A suggestion and a dismissed measure have nothing to tick. */
const tickable = (measure: MeasureDto) =>
  measure.status !== "suggested" && measure.status !== "dismissed";

/* A ticked row held in its former group is shown there but no longer counts. */
const countOf = (group: MeasureGroup) =>
  group.items.filter((measure) => measure.status === group.status).length;

const path = (measure: MeasureDto) =>
  measure.pages[0]
    ? measurePageLabel(measure.pages[0].url, props.domain)
    : null;
</script>

<template>
  <div class="min-w-0 overflow-hidden rounded-xl bg-card shadow-card">
    <div
      class="hidden items-center gap-x-4 border-b border-line px-5 py-3 text-[13px] font-medium text-fg-2 md:grid"
      :class="gridColumns"
      aria-hidden="true"
    >
      <span />
      <span>{{ $t("measures.list.columns.measure") }}</span>
      <span>{{ $t("measures.list.columns.priority") }}</span>
      <span>{{ $t("measures.list.columns.status") }}</span>
      <span class="text-right">{{ $t("measures.list.columns.since") }}</span>
    </div>
    <section v-for="group in groups" :key="group.status">
      <h3
        class="flex items-baseline gap-2 border-b border-line-soft bg-raised/50 px-5 py-2.5 text-[13px] font-medium text-fg"
      >
        {{ $t(`measures.status.${group.status}`) }}
        <span class="font-normal text-fg-3 tabular-nums">{{
          countOf(group)
        }}</span>
      </h3>
      <ul>
        <li
          v-for="measure in group.items"
          :key="measure.id"
          class="relative border-b border-l-2 border-line-soft border-l-transparent transition-colors hover:bg-hover"
          :class="
            selectedId === measure.id ? 'xl:border-l-blue xl:bg-hover' : ''
          "
        >
          <div class="grid items-center gap-x-4 px-5 py-3" :class="gridColumns">
            <AppCapabilityGate
              v-if="tickable(measure)"
              capability="project.write"
            >
              <AppMeasureTick
                class="relative z-10"
                :done="measure.status === 'done'"
                :label="$t('measures.list.tick', { title: measure.title })"
                :disabled="busyIds.includes(measure.id)"
                @toggle="emit('tick', measure)"
              />
              <template #locked>
                <span class="size-6" aria-hidden="true" />
              </template>
            </AppCapabilityGate>
            <span v-else class="size-6" aria-hidden="true" />
            <span class="min-w-0">
              <button
                type="button"
                class="block w-full cursor-pointer text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                :aria-current="selectedId === measure.id ? 'true' : undefined"
                @click="emit('select', measure.id)"
              >
                <span class="block text-sm break-words text-fg">{{
                  measure.title
                }}</span>
              </button>
              <span
                class="mt-0.5 flex flex-wrap items-baseline gap-x-2.5 text-[12.5px]"
              >
                <span
                  v-if="path(measure)"
                  class="truncate font-mono text-fg-2"
                  >{{ path(measure) }}</span
                >
                <span v-if="measure.keywords[0]" class="truncate text-fg-3">{{
                  measure.keywords[0].text
                }}</span>
              </span>
            </span>
            <span class="hidden md:block">
              <span class="sr-only">{{
                $t("measures.list.columns.priority")
              }}</span>
              <RhChip
                v-if="measure.priority"
                :tone="PRIORITY_TONE[measure.priority]"
              >
                {{ $t(`measures.priority.${measure.priority}`) }}
              </RhChip>
              <span v-else class="text-fg-3">–</span>
            </span>
            <span class="justify-self-end md:justify-self-start">
              <AppMeasureStatusChip :status="measure.status" />
            </span>
            <span
              class="hidden text-right text-sm text-fg-2 tabular-nums md:block"
            >
              <span class="sr-only">{{
                $t("measures.list.columns.since")
              }}</span>
              {{ formatShortDay(measureSinceDay(measure), locale) }}
            </span>
          </div>
        </li>
      </ul>
    </section>
    <p class="px-5 py-3.5 text-[13px] text-fg-3">{{ footer }}</p>
  </div>
</template>
