/**
 * Figures and history of one target: one confirm bar for both, two calls. What
 * was paid for stays on screen when the other part fails.
 */
import { nextTick, reactive, ref, shallowRef } from "vue";

import { usePaidAction } from "~/composables/usePaidAction";
import type { PaidEstimate } from "~/composables/usePaidAction";
import { failureOf, failureText } from "~/utils/backlinks-view";
import type { BacklinkTarget } from "~/utils/backlinks-view";
import type {
  BacklinkHistoryResult,
  BacklinkOverviewResult,
  BacklinkSummaryResult,
} from "~~/shared/types/backlinks";
import { scopeHasHistory } from "~~/shared/utils/backlink-figures";

type Request = BacklinkTarget & { includeSpam: boolean };

type Quote = PaidEstimate & {
  parts: { summary: PaidEstimate; history: PaidEstimate | null };
};

type Answer = Pick<BacklinkOverviewResult, "summary" | "history" | "missing">;

export type OverviewShown = Answer & { request: Request };

const add = (a: number | null, b: number | null | undefined) =>
  a === null || b === null ? null : a + (b ?? 0);

export function useBacklinkOverview(options: {
  projectId: string;
  onFailure?: (code: string) => void;
}) {
  const { projectId } = options;
  const { t } = useI18n();
  const base = `/api/projects/${encodeURIComponent(projectId)}/research/backlinks`;

  const result = shallowRef<OverviewShown | null>(null);
  const request = shallowRef<Request | null>(null);
  const reopening = ref(false);
  /** A search of the history whose answers are gone. */
  const expired = ref(false);

  let parts: Quote["parts"] | null = null;
  let sentence: string | undefined;

  async function remember(error: unknown): Promise<never> {
    const failure = await failureOf(error);
    options.onFailure?.(failure.code);
    const text = failureText(failure);
    sentence = text ? t(text.key, text.params ?? {}) : undefined;
    throw error;
  }

  const estimateOf = (body: Record<string, unknown>) =>
    $fetch<PaidEstimate>(`${base}/estimate`, { method: "POST", body });

  const paid = usePaidAction<Request, Quote, Answer>({
    projectId,
    input: () => request.value!,
    estimate: async (input) => {
      sentence = undefined;
      const { includeSpam, ...target } = input;
      const [summary, history] = await Promise.all([
        estimateOf({ kind: "summary", ...target, includeSpam }),
        scopeHasHistory(target.scope)
          ? estimateOf({ kind: "history", ...target })
          : null,
      ]).catch(remember);
      parts = { summary, history };
      return {
        parts,
        expectedUsd: add(summary.expectedUsd, history?.expectedUsd),
        maxUsd: add(summary.maxUsd, history?.maxUsd),
        units: (summary.units ?? 0) + (history?.units ?? 0),
        blocked: summary.blocked || history?.blocked,
      };
    },
    run: async (input, consent) => {
      sentence = undefined;
      const { includeSpam, ...target } = input;
      /* Each call gets its own ceiling out of the one that was shown. */
      const ceiling = (part: PaidEstimate | null) =>
        consent.maxCostUsd === undefined || !part || part.maxUsd === null
          ? consent
          : { maxCostUsd: part.maxUsd };
      const summary = await $fetch<BacklinkSummaryResult>(`${base}/summary`, {
        method: "POST",
        body: { ...target, includeSpam, ...ceiling(parts!.summary) },
      }).catch(remember);
      if (!parts!.history) {
        return {
          summary,
          history: null,
          missing: [{ part: "history", code: "scope_not_supported" }],
        };
      }
      try {
        const history = await $fetch<BacklinkHistoryResult>(`${base}/history`, {
          method: "POST",
          body: { ...target, ...ceiling(parts!.history) },
        });
        return { summary, history, missing: [] };
      } catch (error) {
        const { code } = await failureOf(error);
        options.onFailure?.(code);
        return { summary, history: null, missing: [{ part: "history", code }] };
      }
    },
    onDone: (answer) => {
      result.value = { ...answer, request: request.value! };
      expired.value = false;
    },
    errorText: () => sentence,
  });

  async function load(next: Request) {
    request.value = next;
    await nextTick();
    await paid.open();
  }

  /** What is stored of a paid search, also past its cache time. Free. */
  async function reopen(next: Request, fullHistory = false) {
    reopening.value = true;
    try {
      const answer = await $fetch<BacklinkOverviewResult>(`${base}/reopen`, {
        method: "POST",
        body: { ...next, ...(fullHistory ? { fullHistory } : {}) },
      });
      if (!answer.summary && !answer.history) {
        result.value = null;
        request.value = next;
        expired.value = true;
        return;
      }
      result.value = { ...answer, request: next };
      expired.value = false;
    } catch (error) {
      const { code } = await failureOf(error);
      options.onFailure?.(code);
    } finally {
      reopening.value = false;
    }
  }

  /** The stored history with every month, or with the last twelve. Free. */
  async function range(full: boolean) {
    const shown = result.value;
    if (!shown) return false;
    try {
      const answer = await $fetch<BacklinkOverviewResult>(`${base}/reopen`, {
        method: "POST",
        body: { ...shown.request, ...(full ? { fullHistory: full } : {}) },
      });
      if (!answer.history) return false;
      result.value = { ...shown, history: answer.history };
      return true;
    } catch (error) {
      options.onFailure?.((await failureOf(error)).code);
      return false;
    }
  }

  function reset() {
    paid.cancel();
    result.value = null;
    request.value = null;
    expired.value = false;
  }

  return reactive({
    result,
    request,
    reopening,
    expired,
    paid,
    load,
    reopen,
    range,
    reset,
  });
}

export type BacklinkOverview = ReturnType<typeof useBacklinkOverview>;
