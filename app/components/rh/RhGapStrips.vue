<script setup lang="ts">
/*
 * The days a line chart has no value for (RANKH-160), each a target as wide
 * as its stretch of the axis: pointing, tapping or tabbing onto it says why.
 * Buttons over the drawing, outside its role="img", so a screen reader
 * reaches them too.
 */
import { gapStrips } from "~/utils/gap-reasons";
import type { SerpGapDay } from "~~/shared/types/serp-rankings";

const props = withDefaults(
  defineProps<{
    /** The chart's lines, their points placed on the x axis. */
    lines: Array<{
      name: string;
      own?: boolean;
      points: Array<{ date: string; value: number | null; x: number }>;
      gaps?: SerpGapDay[];
    }>;
    /** Left and right edge, top and height of the plot. */
    start: number;
    end: number;
    top: number;
    height: number;
    /** Width of the chart, to keep the note inside it. */
    width: number;
    locale?: string;
  }>(),
  { locale: undefined },
);

const { t, locale: appLocale } = useI18n();

const strips = computed(() =>
  gapStrips(
    t,
    props.lines,
    { start: props.start, end: props.end },
    props.locale ?? appLocale.value,
  ),
);

const active = ref<string | null>(null);
const noteId = useId();

const shown = computed(
  () => strips.value.find((strip) => strip.date === active.value) ?? null,
);

/* The note is up to 264px wide; near an edge it is anchored to that edge. */
const NOTE = 264;
const noteStyle = computed(() => {
  const strip = shown.value;
  if (!strip) return {};
  const centre = (strip.from + strip.to) / 2;
  const left = Math.min(
    Math.max(0, centre - NOTE / 2),
    Math.max(0, props.width - NOTE),
  );
  return {
    left: `${left}px`,
    top: `${props.top + 4}px`,
    maxWidth: `${NOTE}px`,
  };
});

const show = (date: string) => {
  active.value = date;
};
const hide = (date: string) => {
  if (active.value === date) active.value = null;
};
const onPointer = (event: PointerEvent, date: string, enter: boolean) => {
  /* A finger has no hover: a tap shows the note, leaving it keeps it. */
  if (event.pointerType !== "mouse") return;
  if (enter) show(date);
  else hide(date);
};
</script>

<template>
  <div
    v-for="strip in strips"
    :key="`mark-${strip.date}`"
    class="pointer-events-none absolute"
    :class="active === strip.date ? 'bg-fg/[0.06]' : ''"
    :style="{
      left: `${strip.from}px`,
      top: `${top}px`,
      width: `${Math.max(strip.to - strip.from, 1)}px`,
      height: `${height}px`,
    }"
    aria-hidden="true"
  >
    <span
      class="absolute bottom-0 left-1/2 h-1 w-px -translate-x-1/2 bg-fg-3"
    />
  </div>
  <button
    v-for="strip in strips"
    :key="strip.date"
    type="button"
    class="absolute cursor-default rounded-[2px] bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring"
    :style="{
      left: `${strip.from}px`,
      top: `${top}px`,
      width: `${Math.max(strip.to - strip.from, 1)}px`,
      height: `${height}px`,
    }"
    :aria-label="strip.label"
    :aria-describedby="active === strip.date ? noteId : undefined"
    :data-gap-day="strip.date"
    @pointerenter="onPointer($event, strip.date, true)"
    @pointerleave="onPointer($event, strip.date, false)"
    @focus="show(strip.date)"
    @blur="hide(strip.date)"
    @click="show(strip.date)"
    @keydown.esc="hide(strip.date)"
  />
  <div
    v-if="shown"
    :id="noteId"
    role="tooltip"
    class="pointer-events-none absolute z-10 rounded-md border border-border bg-popover px-2.5 py-2 text-[12px] leading-snug text-popover-foreground shadow-md"
    :style="noteStyle"
  >
    <p class="font-medium">{{ shown.title }}</p>
    <div v-for="(group, index) in shown.groups" :key="index" class="mt-1">
      <p v-if="group.heading" class="font-medium text-fg-2">
        {{ group.heading }}
      </p>
      <p v-for="line in group.lines" :key="line">{{ line }}</p>
    </div>
  </div>
</template>
