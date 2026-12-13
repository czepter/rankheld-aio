/** "Umfang, üblich, höchstens" of a confirm bar; only Umfang without amounts. */
import type { PaidEstimate } from "~/composables/usePaidAction";
import { useMoney, type CostRow } from "~/composables/useMoney";

export function usePriceFacts() {
  const { t } = useI18n();
  const money = useMoney();

  return (estimate: PaidEstimate | null, scope: string): CostRow[] => {
    if (!estimate) return [];
    const facts: CostRow[] = [{ label: t("cost.confirm.scope"), value: scope }];
    if (estimate.maxUsd === null) return facts;
    return [
      ...facts,
      {
        label: t("cost.confirm.usual"),
        value: money.usd(estimate.expectedUsd) ?? "",
      },
      {
        label: t("cost.confirm.atMost"),
        value: money.usdMax(estimate.maxUsd) ?? "",
      },
    ];
  };
}
