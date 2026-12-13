/**
 * What tracking keywords would cost, for the price next to a "Tracken" button.
 * It asks the same estimate the confirm step asks (`serp-cost-estimate`), with
 * the account's defaults for frequency, location and (unless given) device, and
 * shows the amounts the owner may see: dollars, else the units, else nothing.
 * Nothing is bought here; the button opens the dialog with its own confirm.
 */
import { computed, toValue, type MaybeRefOrGetter } from "vue";

import { useMoney } from "~/composables/useMoney";
import type { ShownAddCostEstimate } from "~~/shared/utils/serp-cost-estimate";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

export function useTrackEstimate(
  projectId: string,
  keywords: MaybeRefOrGetter<string[]>,
  device?: MaybeRefOrGetter<SerpKeywordDevice | undefined>,
) {
  const { amount } = useMoney();
  const key = computed(
    () =>
      `track-estimate:${projectId}:${toValue(device) ?? ""}:${toValue(keywords).join("\n")}`,
  );

  const { data } = useAsyncData(
    key,
    async () => {
      const list = toValue(keywords);
      if (list.length === 0) return null;
      return await $fetch<ShownAddCostEstimate>(
        `/api/projects/${encodeURIComponent(projectId)}/serp-cost-estimate`,
        {
          method: "POST",
          body: { action: "add", keywords: list, device: toValue(device) },
        },
      );
    },
    // The price is decoration: a failure leaves the button without one.
    { server: false, lazy: true, default: () => null },
  );

  /** The usual cost of the first measurement; null while unknown or nothing is new. */
  const first = computed(() => {
    const quote = data.value;
    if (!quote || quote.newKeywords === 0) return null;
    return amount(quote.estimate.expectedUsd, quote.estimate.units);
  });

  /** The typical cost per month after that; null when amounts are hidden. */
  const monthly = computed(() => {
    const quote = data.value;
    if (!quote || quote.newKeywords === 0) return null;
    return amount(quote.monthly?.typicalUsd ?? null, null);
  });

  return { first, monthly };
}
