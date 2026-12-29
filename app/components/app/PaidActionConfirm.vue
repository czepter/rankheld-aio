<script setup lang="ts">
/**
 * The confirm step of every paid button: a bar directly under the button with
 * the price, "Abbrechen" and "Für 0,05 $ …". Never a dialog or popover.
 *
 * Usage
 * ```ts
 * const paid = usePaidAction({
 *   projectId,                                  // route.params.project
 *   input: () => ({ seeds: seeds.value }),      // priced, then bought
 *   estimate: (input) =>
 *     $fetch<KeywordResearchEstimate>(`/api/projects/${projectId}/research/keywords/estimate`,
 *       { method: "POST", body: input }),
 *   run: (input, consent) =>
 *     $fetch(`/api/projects/${projectId}/research/keywords`,
 *       { method: "POST", body: { ...input, ...consent } }),
 *   onDone: (result, { free }) => { ... },
 * });
 * ```
 * ```vue
 * <RhButton :disabled="!!paid.blocked" @click="paid.open()">Suchen</RhButton>
 * <AppPaidActionConfirm :action="paid" title="Suche bestätigen" verb="suchen" />
 * ```
 * - `consent` is `{ maxCostUsd }`, or without visible amounts
 *   `{ confirmed: true }`. Always spread it, never build these fields yourself.
 * - A free answer (cache) runs at once, without a bar.
 * - The bar handles loading, price rose (422), limit reached (402), running and
 *   failure. The page only reacts in `onDone`.
 * - `budget-exceeded`: the planned budget warns, it never blocks.
 * - `quota`: usage of the weekly measurement quota after this action; an
 *   action that does not fit cannot be confirmed.
 * - `paid.blocked`: disable the trigger. Add `block-note` on a form so the
 *   reason shows while the bar is closed (once per page is enough). The note
 *   carries the way out of a limit that is too low (whom to ask) like the open
 *   bar does. A page that shows its own note with that sentence leaves
 *   `block-note` off while its own note is up.
 * - Prices inside `rows`/`facts`/`subtitle` come from `useMoney()`, which turns
 *   hidden amounts into units.
 * - `layout="row"` (default): title and buttons on one line (research, tables).
 *   `layout="stacked"`: label/value lines, buttons below (tracking, forms).
 * - `full-width-buttons`: the buttons under each other in the full width, as on
 *   a phone, at every screen width. For a bar in a narrow side card, where a
 *   long price would not fit next to "Abbrechen".
 * - `return-focus`: where the keyboard goes when the bar closes and the button
 *   that opened it is gone, e.g. a trigger behind `v-if="paid.phase === 'closed'"`.
 *   Called after the closed state has rendered, so that trigger exists again.
 */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";

import type { PaidAction, LimitNotice } from "~/composables/usePaidAction";
import type { CostRow } from "~/composables/useMoney";
import type { MeasurementQuotaCheck } from "~~/shared/utils/measurement-quota";
import { formatUsd, formatUsdMax, formatUtcDay } from "~~/shared/utils/money";

const props = withDefaults(
  defineProps<{
    action: PaidAction;
    title: string;
    /** One muted line under the title. */
    subtitle?: string;
    /** Lower case in German: "Für 0,05 $ suchen". Alone on the button when the price is hidden. */
    verb: string;
    layout?: "row" | "stacked";
    /** Small columns next to the title (Umfang, üblich, höchstens). */
    facts?: CostRow[];
    /** Label/value lines. `stacked` without them shows üblich and höchstens. */
    rows?: CostRow[];
    /** A second block of lines under a hairline (budget, limit). */
    footRows?: CostRow[];
    /** Small tags under the lines; `stacked` takes depth and retries from the estimate. */
    chips?: string[];
    /** "Für höchstens …". Default: whenever the ceiling is above the usual price. */
    upTo?: boolean;
    /** Replaces the whole confirm label, e.g. "Bestätigen". */
    confirmText?: string;
    cancelText?: string;
    /** Replaces the sentence for a price that could not be calculated. */
    failedText?: string;
    /** Show the limit note also while the bar is closed. */
    blockNote?: boolean;
    /** The feature knows the write would be refused; say why in the slot. */
    confirmDisabled?: boolean;
    /** The forecast after this action is above the owner's planned budget. */
    budgetExceeded?: boolean;
    /** Null or absent: the owner has no measurement quota. */
    quota?: MeasurementQuotaCheck | null;
    /** The buttons under each other in the full width, also above a phone. */
    fullWidthButtons?: boolean;
    /** The element to focus on closing when the opener is no longer there. */
    returnFocus?: () => { focus?: () => void } | null | undefined;
  }>(),
  {
    subtitle: undefined,
    layout: "row",
    facts: undefined,
    rows: undefined,
    footRows: undefined,
    chips: undefined,
    upTo: undefined,
    confirmText: undefined,
    cancelText: undefined,
    failedText: undefined,
    quota: null,
    returnFocus: undefined,
  },
);

const { t, locale } = useI18n();

const phase = computed(() => props.action.phase);
const open = computed(() => phase.value !== "closed");
const stacked = computed(() => props.layout === "stacked");
const estimate = computed(() => props.action.estimate);
const hidden = computed(
  () => !!estimate.value && estimate.value.maxUsd === null,
);

const unitsText = computed(() => {
  const count = estimate.value?.units;
  if (count === undefined) return null;
  return `${new Intl.NumberFormat(locale.value).format(count)} ${t("cost.unitWord", count)}`;
});

const sub = computed(() => {
  if (props.subtitle) return props.subtitle;
  if (stacked.value || props.facts || props.rows) return null;
  return hidden.value ? unitsText.value : null;
});

const lines = computed<CostRow[]>(() => {
  if (props.rows) return props.rows;
  const quote = estimate.value;
  if (!stacked.value || !quote) return [];
  if (quote.maxUsd === null) {
    return unitsText.value
      ? [{ label: t("cost.confirm.scope"), value: unitsText.value }]
      : [];
  }
  return [
    {
      label: t("cost.confirm.usual"),
      value: formatUsd(quote.expectedUsd, locale.value)!,
    },
    {
      label: t("cost.confirm.atMost"),
      value: formatUsdMax(quote.maxUsd, locale.value)!,
    },
  ];
});

const shownLines = computed<CostRow[]>(() => {
  const quota = props.quota;
  if (!quota) return lines.value;
  const format = new Intl.NumberFormat(locale.value);
  const signed = new Intl.NumberFormat(locale.value, {
    signDisplay: "exceptZero",
  });
  return [
    ...lines.value,
    {
      label: t("quota.label"),
      value: t("quota.planned", {
        after: format.format(quota.after),
        limit: format.format(quota.limit),
      }),
      note: quota.requested ? signed.format(quota.requested) : undefined,
    },
  ];
});

/* Only these assumptions have a short form; the others are whole sentences. */
const shownChips = computed(() => {
  if (props.chips) return props.chips;
  if (!stacked.value) return [];
  return (estimate.value?.assumptions ?? []).flatMap((assumption) =>
    assumption.key === "depth" || assumption.key === "retries"
      ? [t(`cost.chips.${assumption.key}`, assumption.params ?? {})]
      : [],
  );
});

const asOf = computed(() => {
  const day = estimate.value?.pricesAsOf;
  if (!stacked.value || hidden.value || !day) return null;
  return t("cost.confirm.pricesAsOf", {
    date: formatUtcDay(day, locale.value),
  });
});

const capitalized = (text: string) =>
  text.charAt(0).toLocaleUpperCase(locale.value) + text.slice(1);

const confirmLabel = computed(() => {
  if (props.confirmText) return props.confirmText;
  const quote = estimate.value;
  const price = formatUsdMax(quote?.maxUsd, locale.value);
  if (price === null) return capitalized(props.verb);
  const upTo =
    props.upTo ?? price !== formatUsdMax(quote!.expectedUsd, locale.value);
  return capitalized(
    t(upTo ? "cost.confirm.priceUpTo" : "cost.confirm.priceFor", {
      price,
      verb: props.verb,
    }),
  );
});

const priceNote = computed(() => {
  const change = props.action.priceChange;
  if (!change) return null;
  const now = formatUsdMax(estimate.value?.maxUsd, locale.value);
  const before = formatUsdMax(change.previousUsd, locale.value);
  return now && before && now !== before
    ? t("cost.confirm.priceRose", { now, before })
    : t("cost.confirm.priceChanged");
});

/* The instance day is a UTC day; the reader gets the local clock. */
function dayNote() {
  const now = new Date();
  const reset = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
  const time = new Intl.DateTimeFormat(locale.value, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(reset);
  return t(
    reset.toDateString() === now.toDateString()
      ? "cost.limit.dayToday"
      : "cost.limit.dayTomorrow",
    { time },
  );
}

type Note = {
  tone: "bad" | "warn";
  title?: string;
  text: string;
  /** A limit that is near is news, not a fault. */
  info?: boolean;
  /** Offer the way out of a limit that is too low. */
  help?: boolean;
};

function limitNote(notice: LimitNotice): Note {
  const usd = (value: number | null) => formatUsd(value, locale.value);
  switch (notice.kind) {
    case "instanceDay":
      return { tone: "bad", title: t("cost.limit.dayTitle"), text: dayNote() };
    case "instanceMonth":
      return {
        tone: "bad",
        title: t("cost.limit.instanceTitle"),
        text: t("cost.limit.instance"),
      };
    case "ownOrders":
      return {
        tone: "warn",
        info: true,
        title: t("cost.limit.ownTitle"),
        text: t("cost.limit.own", { percent: notice.percent }),
      };
    case "accountMonth":
      return { tone: "bad", ...accountLimitText(notice, t, locale.value) };
    case "accountTooSmall":
      return {
        tone: "bad",
        title: t("cost.limit.tooSmallTitle"),
        text: "",
        help: true,
      };
    case "doesNotFit":
      return {
        tone: "bad",
        text:
          notice.spentUsd !== null && notice.limitUsd !== null
            ? t("cost.limit.near", {
                spent: usd(notice.spentUsd),
                limit: usd(notice.limitUsd),
                ceiling: usd(notice.ceilingUsd),
              })
            : t("cost.limit.doesNotFit"),
      };
    case "projectMonth": {
      const spent =
        notice.spentUsd !== null && notice.limitUsd !== null
          ? t("cost.limit.monthSpent", {
              spent: usd(notice.spentUsd),
              limit: usd(notice.limitUsd),
            })
          : "";
      const until = notice.endsOn
        ? t("cost.limit.blockedUntil", {
            date: formatUtcDay(notice.endsOn, locale.value),
          })
        : t("cost.limit.blocked");
      return {
        tone: "bad",
        title: t("cost.limit.monthTitle"),
        text: [spent, until].filter(Boolean).join(" "),
      };
    }
  }
}

const closedNote = computed(() =>
  props.blockNote && !open.value && props.action.blocked
    ? limitNote(props.action.blocked)
    : null,
);

const notes = computed<Note[]>(() => {
  const action = props.action;
  if (phase.value === "limit") {
    return action.limit ? [limitNote(action.limit)] : [];
  }
  if (phase.value === "estimateFailed") {
    return [
      {
        tone: "bad",
        text:
          action.error ?? props.failedText ?? t("cost.confirm.estimateFailed"),
      },
    ];
  }
  if (phase.value === "failed") {
    return [{ tone: "bad", text: action.error! }];
  }
  if (phase.value !== "ready" && phase.value !== "running") return [];

  const list: Note[] = [];
  if (props.quota?.exceeds) {
    const { requested: needed, free } = props.quota;
    list.push({
      tone: "bad",
      text: t("quota.notEnough", { needed, free }, needed),
    });
  }
  if (props.budgetExceeded) {
    list.push({ tone: "warn", text: t("cost.budgetOver") });
  }
  if (priceNote.value) list.push({ tone: "warn", text: priceNote.value });
  if (estimate.value?.blocked) {
    list.push({ tone: "warn", text: t("cost.assumptions.retryBlocked") });
  }
  if (action.warning) {
    const usd = (value: number) => formatUsd(value, locale.value);
    list.push({
      tone: "warn",
      info: true,
      text: t("cost.limit.near", {
        spent: usd(action.warning.spentUsd),
        limit: usd(action.warning.limitUsd),
        ceiling: usd(action.warning.ceilingUsd),
      }),
    });
  }
  return list;
});

const showQuote = computed(
  () => phase.value === "ready" || phase.value === "running",
);
const failed = computed(
  () => phase.value === "failed" || phase.value === "estimateFailed",
);
const running = computed(() => phase.value === "running");

/* The bar appears under the button: take the keyboard there, and back. A
   trigger the bar replaces is rendered anew on closing, so the element that
   opened it is gone; then `returnFocus` names the new one. The opener is read
   synchronously, before a parent re-render removes it and the focus falls to
   <body>; <body> is never an opener. */
const cancelButton = ref<HTMLButtonElement | null>(null);
let opener: HTMLElement | null = null;
const activeOpener = (): HTMLElement | null => {
  if (typeof document === "undefined") return null;
  const active = document.activeElement as HTMLElement | null;
  return active && active !== document.body ? active : null;
};
/* Capture the opener synchronously before a parent re-render can remove it,
   and also schedule return-focus on close from the sync watcher so it still
   runs if the parent unmounts the bar on close. Focus into the newly rendered
   cancel button runs in a post-flush watcher once `cancelButton.value` is
   guaranteed to be mounted in the DOM (avoiding the sync-watcher `nextTick()`
   race that left focus on the trigger button). */
watch(
  open,
  async (isOpen) => {
    if (!isOpen) {
      const before = opener;
      opener = null;
      await nextTick();
      if (before?.isConnected) before.focus?.();
      else props.returnFocus?.()?.focus?.();
      return;
    }
    opener = activeOpener();
  },
  { flush: "sync" },
);
watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    cancelButton.value?.focus?.();
  },
  { flush: "post" },
);

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || !open.value || running.value) return;
  event.preventDefault();
  event.stopPropagation();
  props.action.cancel();
}

onMounted(() => {
  if (open.value) {
    opener = activeOpener();
    cancelButton.value?.focus?.();
  }
  if (
    typeof document !== "undefined" &&
    typeof document.addEventListener === "function"
  ) {
    document.addEventListener("keydown", onGlobalKeydown);
  }
});

onBeforeUnmount(() => {
  if (
    typeof document !== "undefined" &&
    typeof document.removeEventListener === "function"
  ) {
    document.removeEventListener("keydown", onGlobalKeydown);
  }
});

/* A failure replaces the focused confirm button with "Erneut versuchen";
   the keyboard follows it instead of falling to <body>. */
const retryButton = ref<HTMLButtonElement | null>(null);
watch(failed, async (isFailed) => {
  if (!isFailed) return;
  await nextTick();
  if (typeof document !== "undefined" && activeOpener()) return;
  retryButton.value?.focus?.();
});

const NOTE_CLASS = { bad: "bg-red-bg", warn: "bg-amber-bg" } as const;
const ICON_CLASS = { bad: "text-red", warn: "text-amber" } as const;
const BUTTON =
  "inline-flex h-[30px] items-center justify-center gap-1.5 rounded-md px-[11px] text-[13px] font-medium whitespace-nowrap transition-colors max-sm:h-[38px] max-sm:w-full max-sm:text-sm";
/* As on a phone, and a long label wraps instead of leaving the card. */
const FULL_WIDTH_BUTTON =
  "inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-md px-[11px] py-1.5 text-center text-sm font-medium transition-colors";
const button = computed(() =>
  props.fullWidthButtons ? FULL_WIDTH_BUTTON : BUTTON,
);
const PRIMARY = computed(
  () => `${button.value} cursor-pointer bg-fg text-on-fg hover:bg-fg/90`,
);
const SECONDARY = computed(
  () =>
    `${button.value} cursor-pointer bg-raised text-fg hover:bg-btn-hover disabled:cursor-default disabled:opacity-50`,
);
</script>

<template>
  <div
    v-if="closedNote"
    role="alert"
    data-paid-blocked
    class="flex items-start gap-2.5 rounded-md px-3.5 py-3 text-[13.5px] leading-normal text-fg-2"
    :class="NOTE_CLASS[closedNote.tone]"
  >
    <Icon
      :name="closedNote.info ? 'lucide:info' : 'lucide:triangle-alert'"
      class="mt-0.5 size-4 shrink-0"
      :class="ICON_CLASS[closedNote.tone]"
      aria-hidden="true"
    />
    <div>
      <b v-if="closedNote.title" class="font-medium text-fg">{{
        `${closedNote.title} `
      }}</b
      >{{ closedNote.text }}
      <div v-if="closedNote.help" class="mt-2">
        <AppAiVisibilityLimitHelp limit="account" />
      </div>
    </div>
  </div>

  <div
    v-else-if="open"
    role="group"
    :aria-label="title"
    :aria-busy="phase === 'estimating' || running"
    data-paid-confirm
    :data-phase="phase"
    class="rounded-md border border-line bg-card-2 px-4 py-3.5 text-left"
    @keydown.escape.prevent.stop="!running && action.cancel()"
  >
    <div
      class="flex"
      :class="
        stacked
          ? 'flex-col items-stretch'
          : 'flex-wrap items-center gap-x-6 gap-y-3'
      "
    >
      <div class="min-w-0" :class="stacked || facts ? '' : 'flex-1 basis-48'">
        <p
          class="font-medium text-fg"
          :class="stacked ? 'mb-2.5 text-[14.5px]' : 'text-sm'"
        >
          {{ title }}
        </p>
        <p v-if="sub" class="mt-0.5 text-[13px] text-fg-2">{{ sub }}</p>
      </div>

      <dl v-if="facts && showQuote" class="flex flex-1 flex-wrap gap-x-5">
        <div v-for="fact in facts" :key="fact.label">
          <dt class="text-xs text-fg-3">{{ fact.label }}</dt>
          <dd class="text-sm font-medium text-fg">
            {{ fact.value }}
            <small v-if="fact.note" class="font-normal text-fg-3">{{
              fact.note
            }}</small>
          </dd>
        </div>
      </dl>

      <!-- Row layout: the buttons stay on the title line, lines go below. -->
      <div
        v-if="phase === 'estimating' || showQuote"
        class="w-full"
        :class="stacked ? '' : 'order-last'"
      >
        <div
          v-if="phase === 'estimating'"
          class="flex flex-col gap-2.5"
          data-paid-loading
        >
          <span class="h-3 w-[70%] animate-pulse rounded-full bg-raised" />
          <span class="h-3 w-[45%] animate-pulse rounded-full bg-raised" />
          <span class="h-3 w-[58%] animate-pulse rounded-full bg-raised" />
        </div>
        <template v-else>
          <dl v-if="shownLines.length">
            <div
              v-for="line in shownLines"
              :key="line.label"
              class="flex justify-between gap-3.5 border-b border-line-soft py-[7px] text-sm last:border-b-0"
            >
              <dt class="text-fg-2">{{ line.label }}</dt>
              <dd class="text-right font-medium text-fg">
                {{ line.value }}
                <small
                  v-if="line.note"
                  class="ml-1.5 font-normal text-fg-3 max-sm:ml-0 max-sm:block"
                  >{{ line.note }}</small
                >
              </dd>
            </div>
          </dl>
          <ul v-if="shownChips.length" class="mt-2.5 flex flex-wrap gap-1.5">
            <li
              v-for="chip in shownChips"
              :key="chip"
              class="rounded-full bg-raised px-2.5 py-0.5 text-xs text-fg-2"
            >
              {{ chip }}
            </li>
          </ul>
          <!-- fg-2, not fg-3: at 12.5px it needs 4.5:1 on card-2, light and dark. -->
          <p v-if="asOf" class="mt-2 text-[12.5px] text-fg-2" data-prices-as-of>
            {{ asOf }}
          </p>
          <dl v-if="footRows?.length" class="mt-3 border-t border-line pt-1.5">
            <div
              v-for="line in footRows"
              :key="line.label"
              class="flex justify-between gap-3.5 border-b border-line-soft py-[7px] text-sm last:border-b-0"
            >
              <dt class="text-fg-2">{{ line.label }}</dt>
              <dd class="text-right font-medium text-fg">
                {{ line.value }}
                <small
                  v-if="line.note"
                  class="ml-1.5 font-normal text-fg-3 max-sm:ml-0 max-sm:block"
                  >{{ line.note }}</small
                >
              </dd>
            </div>
          </dl>
          <slot />
          <AppQuotaOwnerNote />
        </template>
      </div>

      <div
        v-if="notes.length"
        class="order-last flex w-full flex-col gap-2"
        :class="stacked ? 'mt-2.5' : ''"
      >
        <div
          v-for="note in notes"
          :key="note.title + note.text"
          role="alert"
          class="flex items-start gap-2.5 rounded-md px-3.5 py-3 text-[13.5px] leading-normal text-fg-2"
          :class="NOTE_CLASS[note.tone]"
        >
          <Icon
            :name="note.info ? 'lucide:info' : 'lucide:triangle-alert'"
            class="mt-0.5 size-4 shrink-0"
            :class="ICON_CLASS[note.tone]"
            aria-hidden="true"
          />
          <div>
            <b v-if="note.title" class="font-medium text-fg">{{
              `${note.title} `
            }}</b
            >{{ note.text }}
            <div v-if="note.help" class="mt-2">
              <AppAiVisibilityLimitHelp limit="account" />
            </div>
          </div>
        </div>
      </div>

      <!-- On a phone the two buttons take the full width, the price first. -->
      <div
        class="flex gap-2"
        :class="[
          fullWidthButtons
            ? 'w-full flex-col-reverse'
            : 'ml-auto shrink-0 justify-end max-sm:w-full max-sm:flex-col-reverse',
          stacked ? 'order-last mt-3.5' : 'max-sm:order-last',
        ]"
        data-paid-buttons
      >
        <button
          ref="cancelButton"
          type="button"
          :class="SECONDARY"
          :disabled="running"
          data-paid-cancel
          @click="action.cancel()"
        >
          {{ cancelText ?? t("cost.confirm.cancel") }}
        </button>
        <button
          v-if="phase === 'estimating'"
          type="button"
          :class="SECONDARY"
          disabled
        >
          {{ t("cost.confirm.estimating") }}
        </button>
        <button
          v-else-if="failed"
          ref="retryButton"
          type="button"
          :class="PRIMARY"
          data-paid-retry
          @click="action.open()"
        >
          {{ t("cost.confirm.retry") }}
        </button>
        <button
          v-else-if="showQuote"
          type="button"
          :class="[PRIMARY, 'disabled:cursor-default disabled:opacity-50']"
          :disabled="
            running || !!estimate?.blocked || confirmDisabled || quota?.exceeds
          "
          data-paid-confirm-button
          @click="action.confirm()"
        >
          <Icon
            v-if="running"
            name="lucide:loader-circle"
            class="size-3.5 animate-spin"
            aria-hidden="true"
          />
          {{ confirmLabel }}
        </button>
      </div>
    </div>
  </div>
</template>
