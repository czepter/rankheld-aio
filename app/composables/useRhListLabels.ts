import type { RhListLabels } from "~/utils/rh-list";

/** The words of a list card on a translated page. */
export function useRhListLabels() {
  const { t, locale } = useI18n();

  return computed<RhListLabels>(() => ({
    loading: t("list.loading"),
    failed: t("list.failed"),
    pager: t("list.pager"),
    previous: t("list.previous"),
    next: t("list.next"),
    range: (from, to, total) => t("list.range", { from, to, total }),
    sortAscending: t("list.sortAscending"),
    sortDescending: t("list.sortDescending"),
    locale: locale?.value,
  }));
}
