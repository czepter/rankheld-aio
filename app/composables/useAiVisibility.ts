import { computed, ref, toValue, type MaybeRefOrGetter } from "vue";

import type { CostRow } from "~/composables/useMoney";
import { useProjectList } from "~/composables/useProjectData";
import {
  usePaidAction,
  type CostConsent,
  type PaidEstimate,
} from "~/composables/usePaidAction";
import type { AiVisibilityCostPreviewDto } from "~~/shared/types/ai-visibility";
import type { SpendScope } from "~~/shared/types/spend";

/** The API of one project's AI visibility. */
export const aiVisibilityApi = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/ai-visibility`;

/**
 * Whether AI visibility exists on this instance, for the sidebar. It comes
 * with the project list, per project (`aiVisibility.access`; "admins" only
 * where owner and viewer are instance admins), so it is
 * there on the server render; while the list is missing nothing is drawn.
 */
export function useAiVisibilityAvailable(
  projectId: MaybeRefOrGetter<string | undefined>,
) {
  const list = useProjectList();
  return {
    available: computed(
      () =>
        list.data.value?.projects.find((item) => item.id === toValue(projectId))
          ?.aiVisibility ?? false,
    ),
  };
}

/**
 * The cost of the weekly checks with `activeQuestions` active questions.
 * `confirm`: in every switched-on AI search, not only the confirmed ones.
 */
export function fetchAiVisibilityCost(
  projectId: string,
  activeQuestions: number,
  scope?: "confirm",
) {
  return $fetch<AiVisibilityCostPreviewDto>(
    `${aiVisibilityApi(projectId)}/cost-preview`,
    { query: scope ? { activeQuestions, scope } : { activeQuestions } },
  );
}

/**
 * The cost preview came without its dollar amount. AI visibility always shows
 * and sends the ceiling, so this is a failed price, never a consent without
 * one.
 */
export class AiVisibilityPriceMissing extends Error {
  constructor() {
    super("AI visibility cost preview without an amount");
  }
}

/**
 * A month of checks as the paid bar reads it. The server checks the consent
 * against this `perMonth`, so the bar shows and sends exactly that: always
 * `maxCostUsd`, whatever the instance says about showing amounts.
 */
export function monthEstimate(
  preview: AiVisibilityCostPreviewDto,
): PaidEstimate & { maxUsd: number } {
  const { expectedUsd, maxUsd, units, pricesAsOf } = preview.perMonth;
  if (typeof maxUsd !== "number") throw new AiVisibilityPriceMissing();
  return { expectedUsd, maxUsd, units, pricesAsOf: pricesAsOf ?? null };
}

/**
 * The sentence naming the limit that refuses a month of checks, for the two
 * limits of the project's own side; null for any other.
 */
export function blockedByKey(scope: SpendScope | null | undefined) {
  if (scope === "project_month") return "aiVisibility.limit.blockedProject";
  if (scope === "account_month") return "aiVisibility.limit.blockedAccount";
  return null;
}

/** The server's `data.code` of a failed `$fetch`, if any. */
export function errorCode(error: unknown): string | undefined {
  const data = (error as { data?: { data?: { code?: string } } } | null)?.data;
  return data?.data?.code;
}

/**
 * What one more active question costs: the server takes the consent to the
 * month of that one question; the bar also shows the month before and after.
 */
export type AddQuestionQuote = {
  one: AiVisibilityCostPreviewDto;
  before: AiVisibilityCostPreviewDto | null;
  after: AiVisibilityCostPreviewDto;
};

export async function fetchAddQuestionQuote(
  projectId: string,
  activeNow: number,
): Promise<AddQuestionQuote> {
  const [one, after, before] = await Promise.all([
    fetchAiVisibilityCost(projectId, 1),
    fetchAiVisibilityCost(projectId, activeNow + 1),
    activeNow > 0 ? fetchAiVisibilityCost(projectId, activeNow) : null,
  ]);
  return { one, before, after };
}

/**
 * The paid bar of every action that makes one more question active: adding
 * and resuming. `run` gets the consent to spread into its body.
 */
export function useOneMoreQuestion<I, R>(options: {
  projectId: string;
  /** Active questions before this action. */
  activeNow: () => number;
  input?: () => I;
  run: (input: I, consent: CostConsent) => Promise<R>;
  onDone: (result: R) => void | Promise<void>;
  errorText?: (error: unknown) => string | undefined;
  /**
   * Resuming shows the next check, this question and all active questions;
   * adding shows the month before and after.
   */
  nextCheck?: () => string;
}) {
  const { t } = useI18n();
  const money = useMoney();
  const quote = ref<AddQuestionQuote | null>(null);

  const paid = usePaidAction<I, PaidEstimate, R>({
    projectId: options.projectId,
    input: options.input,
    estimate: async () => {
      const answer = await fetchAddQuestionQuote(
        options.projectId,
        options.activeNow(),
      );
      quote.value = answer;
      return monthEstimate(answer.one);
    },
    run: options.run,
    onDone: (result) => options.onDone(result),
    errorText: (error) =>
      error instanceof AiVisibilityPriceMissing
        ? t("aiVisibility.priceMissing")
        : options.errorText?.(error),
  });

  const rows = computed<CostRow[] | undefined>(() => {
    const current = quote.value;
    if (!current) return undefined;
    if (options.nextCheck) {
      return [
        { label: t("aiVisibility.resume.next"), value: options.nextCheck() },
        money.row(
          t("aiVisibility.resume.this"),
          current.one.perMonth.maxUsd,
          current.one.perMonth.units,
          { max: true },
        ),
        money.row(
          t(
            "aiVisibility.resume.all",
            { n: current.after.activeQuestions },
            current.after.activeQuestions,
          ),
          current.after.perMonth.maxUsd,
          current.after.perMonth.units,
          { max: true },
        ),
      ];
    }
    return [
      ...(current.before
        ? [
            money.row(
              t("aiVisibility.add.before"),
              current.before.perMonth.maxUsd,
              current.before.perMonth.units,
              { max: true },
            ),
          ]
        : []),
      money.row(
        t("aiVisibility.add.after"),
        current.after.perMonth.maxUsd,
        current.after.perMonth.units,
        { max: true },
      ),
    ];
  });

  const fits = computed(() => quote.value?.after.projectMonth.fits !== false);
  const blockedText = computed(() => {
    const key = blockedByKey(quote.value?.after.projectMonth.blockedBy);
    return key ? t(key) : null;
  });

  /**
   * "Für höchstens 0,03 $ im Monat hinzufügen", or without amounts the verb.
   * `month` is the whole sentence of the feature: the general "{verb} for up
   * to {price}" puts the month in the wrong place in English (RANKH-132).
   */
  const confirmText = (month: (price: string) => string, verbPaid: string) => {
    const price = money.usdMax(quote.value?.one.perMonth.maxUsd);
    return price ? month(price) : verbPaid;
  };

  return { paid, rows, fits, blockedText, confirmText };
}
