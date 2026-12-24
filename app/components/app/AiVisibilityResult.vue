<script setup lang="ts">
/*
 * One result of one question in one AI search. Every state has its own icon
 * and words; the background only backs them. "Keine KI-Antwort" is neither
 * "Nicht genannt" nor "Fehlgeschlagen".
 */
import {
  formatAiDayMonth,
  RESULT_LOOK,
  resultKind,
  type ResultKind,
} from "~/utils/ai-visibility";
import type { AiVisibilityResultDto } from "~~/shared/types/ai-visibility";

const props = withDefaults(
  defineProps<{
    result: AiVisibilityResultDto | null;
    /** The day of the next run, `YYYY-MM-DD`, for "Noch nicht geprüft". */
    nextRun: string;
    /** Say from which day the result is, for one older than the last run. */
    asOf?: string | null;
    compact?: boolean;
    /** The AI search waits for the cost confirmation: no next run yet. */
    waiting?: boolean;
    /** The question is paused or the check is off: no run will come. */
    idle?: boolean;
  }>(),
  { asOf: null, compact: false, waiting: false, idle: false },
);

const { t, locale } = useI18n();

const kind = computed<ResultKind>(() => resultKind(props.result));
const look = computed(() => RESULT_LOOK[kind.value]);
const main = computed(() => t(`aiVisibility.result.${kind.value}.main`));
const sub = computed(() => {
  if (kind.value === "unchecked") {
    if (props.waiting) return t("aiVisibility.result.waiting");
    if (props.idle) return "";
  }
  return t(`aiVisibility.result.${kind.value}.sub`, {
    date: formatAiDayMonth(props.nextRun, locale.value),
  });
});
const stand = computed(() =>
  props.asOf
    ? t("aiVisibility.result.asOf", {
        date: formatAiDayMonth(props.asOf, locale.value),
      })
    : null,
);

const ICON_TONE = {
  ok: "text-green",
  none: "text-fg-2",
  bad: "text-amber",
  muted: "text-fg-3",
} as const;
</script>

<template>
  <div
    class="inline-grid grid-cols-[16px_auto] justify-start gap-x-2 gap-y-px text-sm"
    :class="[
      look.tone === 'bad'
        ? '-mx-2.5 -my-1.5 rounded-md bg-amber-bg px-2.5 py-1.5'
        : '',
      look.tone === 'muted' ? 'text-fg-2' : 'text-fg',
      compact ? 'max-sm:grid-cols-1' : '',
    ]"
    :data-result="kind"
  >
    <Icon
      :name="look.icon"
      class="mt-0.5 size-4"
      :class="[ICON_TONE[look.tone], kind === 'pending' ? 'animate-spin' : '']"
      aria-hidden="true"
    />
    <span class="font-medium" :class="compact ? 'max-sm:col-start-1' : ''">{{
      main
    }}</span>
    <span
      v-if="sub"
      class="col-start-2 text-[13px]"
      :class="[
        look.tone === 'bad' ? 'text-fg' : 'text-fg-2',
        compact ? 'max-sm:col-start-1' : '',
      ]"
      >{{ sub }}</span
    >
    <span
      v-if="stand"
      class="col-start-2 text-[13px] text-fg-2"
      :class="compact ? 'max-sm:col-start-1' : ''"
      >{{ stand }}</span
    >
  </div>
</template>
