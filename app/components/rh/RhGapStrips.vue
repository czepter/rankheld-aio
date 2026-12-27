<script setup lang="ts">
/*
 * The days a line chart has no value for (RANKH-160, RANKH-166, RANKH-168):
 * - Hit targets over the plot are at least 24x24 px and never overlap
 *   (WCAG 2.2 AA 2.5.8); narrow adjacent empty days merge into one >= 24 px
 *   hit zone and stay individually reachable via pointer position and the
 *   notice panel's prev/next steppers.
 * - The notice renders in normal document flow BELOW the chart SVG, never
 *   covering the curves, date axis, or legend, while a highlight guide marks
 *   the selected day inside the chart.
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import {
  closestGapStrip,
  gapHitTargets,
  gapStrips,
  MIN_GAP_TARGET_PX,
  type GapHitTarget,
  type GapStrip,
} from "~/utils/gap-reasons";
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
    /** Width of the chart frame. */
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

const hitTargets = computed(() =>
  gapHitTargets(
    strips.value,
    { min: 0, max: Math.max(props.width, props.end) },
    MIN_GAP_TARGET_PX,
  ),
);

const targetHeight = computed(() => Math.max(props.height, MIN_GAP_TARGET_PX));

const activeDate = ref<string | null>(null);
const pinned = ref(false);
const noteId = useId();

const activeIndex = computed(() =>
  activeDate.value
    ? strips.value.findIndex((strip) => strip.date === activeDate.value)
    : -1,
);

const shown = computed(() =>
  activeIndex.value >= 0 ? (strips.value[activeIndex.value] ?? null) : null,
);

watch(strips, (next) => {
  if (
    activeDate.value &&
    !next.some((strip) => strip.date === activeDate.value)
  ) {
    activeDate.value = null;
    pinned.value = false;
  }
});

const close = () => {
  activeDate.value = null;
  pinned.value = false;
};

const onOutsidePointerDown = (event: Event) => {
  const target = event.target as {
    closest?: (selector: string) => unknown;
  } | null;
  if (target?.closest?.(`[data-gap-scope="${noteId}"]`)) return;
  close();
};

const detachOutside = () => {
  if (typeof document !== "undefined") {
    document.removeEventListener("pointerdown", onOutsidePointerDown, true);
  }
};

watch(
  () => activeDate.value !== null,
  (isOpen) => {
    if (typeof document === "undefined") return;
    if (isOpen) {
      document.addEventListener("pointerdown", onOutsidePointerDown, true);
    } else {
      detachOutside();
    }
  },
);

onBeforeUnmount(detachOutside);

const isTargetActive = (target: GapHitTarget) =>
  activeDate.value !== null &&
  target.strips.some((strip) => strip.date === activeDate.value);

const targetLabel = (target: GapHitTarget) => {
  if (target.strips.length === 1) return target.strips[0]!.label;
  const header = t("serp.gaps.clusterLabel", {
    count: target.strips.length,
    from: target.strips[0]!.title,
    to: target.strips.at(-1)!.title,
  });
  return `${header}. ${target.strips.map((strip) => strip.label).join(". ")}`;
};

const pickStrip = (
  target: GapHitTarget,
  event?: MouseEvent | PointerEvent,
): GapStrip => {
  if (
    target.strips.length === 1 ||
    !event ||
    typeof event.clientX !== "number"
  ) {
    return target.strips[0]!;
  }
  const el = event.currentTarget as HTMLElement | null;
  if (!el || typeof el.getBoundingClientRect !== "function") {
    return target.strips[0]!;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0) return target.strips[0]!;
  return closestGapStrip(target, target.left + (event.clientX - rect.left));
};

const onPointerEnter = (event: PointerEvent, target: GapHitTarget) => {
  /* A finger has no hover: a tap opens and pins the notice. */
  if (event.pointerType !== "mouse" || pinned.value) return;
  activeDate.value = pickStrip(target, event).date;
};

const onPointerMove = (event: PointerEvent, target: GapHitTarget) => {
  if (
    event.pointerType !== "mouse" ||
    pinned.value ||
    target.strips.length <= 1
  ) {
    return;
  }
  activeDate.value = pickStrip(target, event).date;
};

const onPointerLeave = (event: PointerEvent) => {
  if (event.pointerType !== "mouse" || pinned.value) return;
  activeDate.value = null;
};

const onFocus = (target: GapHitTarget) => {
  if (pinned.value && isTargetActive(target)) return;
  pinned.value = false;
  activeDate.value = target.strips[0]!.date;
};

const onBlur = () => {
  if (!pinned.value) activeDate.value = null;
};

const onSelect = (event: MouseEvent, target: GapHitTarget) => {
  const picked = pickStrip(target, event);
  if (
    pinned.value &&
    activeDate.value === picked.date &&
    target.strips.length === 1
  ) {
    close();
    return;
  }
  activeDate.value = picked.date;
  pinned.value = true;
};

const step = (delta: -1 | 1) => {
  if (strips.value.length === 0) return;
  const current = activeIndex.value;
  if (current < 0) return;
  const next = Math.min(strips.value.length - 1, Math.max(0, current + delta));
  activeDate.value = strips.value[next]!.date;
  pinned.value = true;
};

const stepFromTarget = (target: GapHitTarget, delta: -1 | 1) => {
  if (activeDate.value === null) {
    activeDate.value = target.strips[0]!.date;
  }
  step(delta);
};

const highlightBandStyle = (strip: GapStrip) => {
  const rawWidth = Math.max(strip.to - strip.from, 1);
  if (activeDate.value !== strip.date) {
    return {
      left: `${strip.from}px`,
      top: `${props.top}px`,
      width: `${rawWidth}px`,
      height: `${props.height}px`,
    };
  }
  const width = Math.max(rawWidth, 4);
  const left = rawWidth >= 4 ? strip.from : strip.x - width / 2;
  return {
    left: `${left}px`,
    top: `${props.top}px`,
    width: `${width}px`,
    height: `${props.height}px`,
  };
};

/** Exact x position of the day's tick / guide relative to its highlight band. */
const guideOffset = (strip: GapStrip) => {
  const rawWidth = Math.max(strip.to - strip.from, 1);
  const bandLeft =
    activeDate.value === strip.date && rawWidth < 4 ? strip.x - 2 : strip.from;
  return `${Math.max(0, strip.x - bandLeft)}px`;
};
</script>

<template>
  <div
    v-for="strip in strips"
    :key="`mark-${strip.date}`"
    class="pointer-events-none absolute"
    :class="activeDate === strip.date ? 'bg-blue/[0.12]' : ''"
    :style="highlightBandStyle(strip)"
    :data-gap-active-mark="activeDate === strip.date ? strip.date : undefined"
    aria-hidden="true"
  >
    <span
      v-if="activeDate === strip.date"
      class="absolute inset-y-0 w-[1.5px] -translate-x-1/2 bg-blue"
      :style="{ left: guideOffset(strip) }"
    />
    <span
      v-if="activeDate === strip.date"
      class="absolute -bottom-[3px] size-1.5 -translate-x-1/2 rounded-full bg-blue"
      :style="{ left: guideOffset(strip) }"
    />
    <span
      v-else
      class="absolute bottom-0 h-1.5 w-px -translate-x-1/2 bg-fg-3"
      :style="{ left: guideOffset(strip) }"
    />
  </div>
  <button
    v-for="target in hitTargets"
    :key="target.strips.map((strip) => strip.date).join(',')"
    type="button"
    class="absolute cursor-pointer rounded-[2px] bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring"
    :style="{
      left: `${target.left}px`,
      top: `${top}px`,
      width: `${target.width}px`,
      height: `${targetHeight}px`,
    }"
    :aria-label="targetLabel(target)"
    :aria-expanded="isTargetActive(target) ? 'true' : 'false'"
    :aria-controls="isTargetActive(target) ? noteId : undefined"
    :data-gap-scope="noteId"
    :data-gap-day="
      target.strips.length === 1
        ? target.strips[0]!.date
        : target.strips.map((strip) => strip.date).join(',')
    "
    @pointerenter="onPointerEnter($event, target)"
    @pointermove="onPointerMove($event, target)"
    @pointerleave="onPointerLeave($event)"
    @focus="onFocus(target)"
    @blur="onBlur()"
    @click="onSelect($event, target)"
    @keydown.esc="close()"
    @keydown.left.prevent="stepFromTarget(target, -1)"
    @keydown.right.prevent="stepFromTarget(target, 1)"
  />
  <!-- Inline notice rendered below the chart SVG (RANKH-168): never covers
       the curves, date axis, or legend on mobile or desktop. -->
  <div
    v-if="shown"
    :id="noteId"
    data-gap-notice
    :data-gap-scope="noteId"
    :data-gap-active="shown.date"
    role="region"
    :aria-label="t('serp.gaps.noticeLabel', { date: shown.title })"
    class="mt-2.5 rounded-md border border-border bg-card-2 px-3 py-2.5 text-[12px] leading-snug text-fg"
    @keydown.esc="close()"
  >
    <div class="flex items-center justify-between gap-2">
      <div class="flex min-w-0 items-baseline gap-2">
        <p class="font-medium text-fg">{{ shown.title }}</p>
        <span
          v-if="strips.length > 1"
          class="text-[11px] tabular-nums text-fg-2"
        >
          {{ activeIndex + 1 }} / {{ strips.length }}
        </span>
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <button
          v-if="strips.length > 1"
          type="button"
          data-gap-prev
          class="inline-flex size-7 min-h-6 min-w-6 items-center justify-center rounded border border-border bg-card text-sm leading-none text-fg-2 hover:bg-hover hover:text-fg disabled:cursor-default disabled:opacity-40"
          :disabled="activeIndex <= 0"
          :aria-label="t('serp.gaps.prevDay')"
          @click="step(-1)"
        >
          ‹
        </button>
        <button
          v-if="strips.length > 1"
          type="button"
          data-gap-next
          class="inline-flex size-7 min-h-6 min-w-6 items-center justify-center rounded border border-border bg-card text-sm leading-none text-fg-2 hover:bg-hover hover:text-fg disabled:cursor-default disabled:opacity-40"
          :disabled="activeIndex >= strips.length - 1"
          :aria-label="t('serp.gaps.nextDay')"
          @click="step(1)"
        >
          ›
        </button>
        <button
          type="button"
          data-gap-close
          class="inline-flex size-7 min-h-6 min-w-6 items-center justify-center rounded border border-border bg-card text-sm leading-none text-fg-2 hover:bg-hover hover:text-fg"
          :aria-label="t('serp.gaps.close')"
          @click="close()"
        >
          ×
        </button>
      </div>
    </div>
    <div
      class="mt-1.5 grid gap-x-4 gap-y-1.5"
      :class="shown.groups.length > 1 ? 'sm:grid-cols-2' : ''"
    >
      <div v-for="(group, index) in shown.groups" :key="index" class="min-w-0">
        <p v-if="group.heading" class="truncate font-medium text-fg-2">
          {{ group.heading }}
        </p>
        <p v-for="line in group.lines" :key="line" class="text-fg">
          {{ line }}
        </p>
      </div>
    </div>
  </div>
</template>
