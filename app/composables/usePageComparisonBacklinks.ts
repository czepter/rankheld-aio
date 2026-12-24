/*
 * The paid read of the backlinks of a comparison's pages: the price, the
 * confirm step, the read. One free estimate on mount gives the price for the
 * button before anything is opened.
 */
import { computed, nextTick, ref, type Ref } from "vue";

import { useMoney } from "~/composables/useMoney";
import { usePaidAction, type PaidEstimate } from "~/composables/usePaidAction";
import { failureFromData, failureText } from "~/utils/backlinks-view";
import type { BacklinkReadDto } from "~~/shared/types/page-comparison";

export type ComparisonBacklinksQuote = PaidEstimate & {
  cached?: boolean;
  amountsVisible?: boolean;
};

export type ComparisonBacklinksAnswer = {
  pages: {
    slot: number;
    backlinks: BacklinkReadDto | null;
    failure: string | null;
  }[];
  costUsd: number | null;
};

export function usePageComparisonBacklinks(
  projectId: string,
  comparisonId: Ref<string>,
  onDone: () => void | Promise<void>,
) {
  const { t } = useI18n();
  const money = useMoney();
  const base = () =>
    `/api/projects/${encodeURIComponent(projectId)}/page-comparisons/${encodeURIComponent(comparisonId.value)}/backlinks`;

  /** "Neu laden" asks for a fresh read; "Backlinks laden" accepts the cache. */
  const refresh = ref(false);
  const quote = ref<ComparisonBacklinksQuote | null>(null);
  /** Pages of the last paid read that came back without backlinks, and why. */
  const failures = ref<{ slot: number; text: string | null }[]>([]);

  /** A page without a sentence of its own gets the generic line. */
  function failuresOf(answer: ComparisonBacklinksAnswer | undefined) {
    return (answer?.pages ?? []).flatMap((page) => {
      if (page.failure === null) return [];
      const text = failureText(
        failureFromData({ data: { code: page.failure } }),
      );
      return [
        { slot: page.slot, text: text ? t(text.key, text.params ?? {}) : null },
      ];
    });
  }

  const estimateOf = (refreshing: boolean) =>
    $fetch<ComparisonBacklinksQuote>(`${base()}/estimate`, {
      method: "POST",
      body: { refresh: refreshing },
    });

  const paid = usePaidAction<
    { refresh: boolean },
    ComparisonBacklinksQuote,
    ComparisonBacklinksAnswer
  >({
    projectId,
    input: () => ({ refresh: refresh.value }),
    estimate: (input) => estimateOf(input.refresh),
    run: (input, consent) =>
      $fetch<ComparisonBacklinksAnswer>(base(), {
        method: "POST",
        body: { refresh: input.refresh, ...consent },
      }),
    onDone: async (answer) => {
      quote.value = null;
      failures.value = failuresOf(answer);
      await onDone();
    },
    errorText: (error) => {
      const text = failureText(
        failureFromData((error as { data?: unknown } | undefined)?.data),
      );
      return text ? t(text.key, text.params ?? {}) : undefined;
    },
  });

  /** The free price for the button. A failure only leaves the price off. */
  async function loadPrice(refreshing = false) {
    try {
      quote.value = await estimateOf(refreshing);
    } catch {
      quote.value = null;
    }
  }

  async function open(refreshing: boolean) {
    refresh.value = refreshing;
    failures.value = [];
    /* The bar closes when its input changes while open: let that settle first. */
    await nextTick();
    return paid.open();
  }

  /** "0,08 $", or nothing while amounts are hidden or the price is unknown. */
  const priceText = computed(() => money.usdMax(quote.value?.maxUsd));

  return { paid, quote, priceText, refresh, failures, loadPrice, open };
}
