/**
 * The paid step of adding tracked keywords: price, lines of the confirm bar and
 * the write. Show it with `<AppAddKeywordsConfirm :add="add">`.
 */
import { computed, reactive } from "vue";

import { useMoney } from "~/composables/useMoney";
import {
  usePaidAction,
  type CostConsent,
  type PaidEstimate,
} from "~/composables/usePaidAction";
import { useProjectSpend } from "~/composables/useProjectSpend";
import {
  budgetExceededFromError,
  isBudgetRefusal,
} from "~/utils/account-tracking";
import type { CreateTrackedKeywordsResponse } from "~~/shared/types/serp-rankings";
import {
  measurementsPerMonth,
  type ShownAddCostEstimate,
} from "~~/shared/utils/serp-cost-estimate";
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

export type AddKeywordsBody = {
  keywords: string[];
  device?: SerpKeywordDevice;
  fetchFrequency?: SerpFetchFrequency;
  locationCode?: number;
  languageCode?: string;
};

type Quote = PaidEstimate & { response: ShownAddCostEstimate };

export function useAddKeywordsPaid(options: {
  projectId: string;
  input: () => AddKeywordsBody;
  /** How often the new keywords will be measured, for the units per month. */
  frequency: () => SerpFetchFrequency;
  onDone: (
    result: CreateTrackedKeywordsResponse,
    info: { free: boolean },
  ) => void;
}) {
  const { t } = useI18n();
  const { usd, usdMax, count } = useMoney();
  const base = `/api/projects/${encodeURIComponent(options.projectId)}`;
  const { data: spend } = useProjectSpend(options.projectId);

  const paid = usePaidAction({
    projectId: options.projectId,
    input: options.input,
    estimate: async (body): Promise<Quote> => {
      const response = await $fetch<ShownAddCostEstimate>(
        `${base}/serp-cost-estimate`,
        { method: "POST", body: { action: "add", ...body } },
      );
      return { ...response.estimate, response };
    },
    run: (body, consent: CostConsent) =>
      $fetch<CreateTrackedKeywordsResponse>(`${base}/tracked-keywords`, {
        method: "POST",
        body: { ...body, ...consent },
      }),
    onDone: (result, { free }) => options.onDone(result, { free }),
    errorText: (error) => {
      if (!isBudgetRefusal(error)) return undefined;
      const facts = budgetExceededFromError(error);
      return facts
        ? t("costEstimate.budgetExceeded", {
            limit: usd(facts.limitUsd),
            after: usd(facts.forecastAfterUsd),
          })
        : t("cost.add.overBudgetHidden");
    },
  });

  const quote = computed(() => paid.estimate as Quote | null);
  const budget = computed(() => quote.value?.response.budget ?? null);

  /** "Erste Messung, üblich", "höchstens" and "Danach im Monat". */
  const rows = computed(() => {
    const current = quote.value;
    if (!current) return undefined;
    const added = current.response.newKeywords;
    if (current.expectedUsd === null || current.response.monthly === null) {
      const retries = Number(
        current.assumptions?.find((entry) => entry.key === "retries")?.params
          ?.count ?? 0,
      );
      const monthly = Math.round(
        added * measurementsPerMonth(options.frequency()),
      );
      const units = (label: string, value: number, about = false) => ({
        label: t(label),
        value: about
          ? t("cost.add.about", { amount: count(value) })
          : count(value)!,
        note: t("cost.unitWord", value),
      });
      return [
        units("cost.add.usual", added),
        units("cost.add.atMost", added * (1 + retries)),
        units("cost.add.monthly", monthly, true),
      ];
    }
    return [
      { label: t("cost.add.usual"), value: usd(current.expectedUsd)! },
      { label: t("cost.add.atMost"), value: usdMax(current.maxUsd)! },
      {
        label: t("cost.add.monthly"),
        value: t("cost.add.about", {
          amount: usd(current.response.monthly.typicalUsd),
        }),
      },
    ];
  });

  /** The planned budget and the operator's limit, when there are any. */
  const footRows = computed(() => {
    const lines: { label: string; value: string; note?: string }[] = [];
    if (quote.value?.expectedUsd === null) return lines;
    if (budget.value) {
      lines.push({
        label: t("cost.add.planned"),
        value: t("cost.add.forecastAfter", {
          amount: usd(budget.value.forecastAfterUsd),
        }),
        note: t("cost.add.ofBudget", { amount: usd(budget.value.limitUsd) }),
      });
    }
    const now = spend.value;
    if (now && now.monthSpentUsd !== null && now.monthLimitUsd !== null) {
      lines.push({
        label: t("cost.add.operator"),
        value: usd(now.monthSpentUsd)!,
        note: t("cost.add.ofSpent", { amount: usd(now.monthLimitUsd) }),
      });
    }
    return lines;
  });

  const alreadyTracked = computed(() => {
    const response = quote.value?.response;
    return response && response.alreadyTracked > 0
      ? t("costEstimate.alreadyTracked", {
          new: response.newKeywords,
          tracked: response.alreadyTracked,
        })
      : undefined;
  });

  return reactive({ paid, quote, budget, rows, footRows, alreadyTracked });
}

export type AddKeywordsPaid = ReturnType<typeof useAddKeywordsPaid>;
