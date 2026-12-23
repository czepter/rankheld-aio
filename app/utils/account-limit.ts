import { formatUtcDay } from "~~/shared/utils/money";

/** What the owner's monthly cap stops, and from when it runs again. */
export function accountLimitText(
  notice: { reached: boolean; resumesOn: string | null },
  t: (key: string, named: Record<string, unknown>) => string,
  locale: string,
): { title: string; text: string } {
  const date = notice.resumesOn ? formatUtcDay(notice.resumesOn, locale) : null;
  const resume = date
    ? t(
        notice.reached
          ? "cost.limit.accountReachedFrom"
          : "cost.limit.accountFrom",
        { date },
      )
    : t("cost.limit.accountHelp", {});
  return {
    title: t(
      notice.reached
        ? "cost.limit.accountReachedTitle"
        : "cost.limit.accountTitle",
      {},
    ),
    text: notice.reached
      ? resume
      : `${t("cost.limit.accountPlanned", {})} ${resume}`,
  };
}
