import type { SitemapSearchConsole } from "~~/shared/types/sitemap";

import { formatIsoDay } from "~~/shared/utils/detail-format";

type Translate = (key: string, named?: Record<string, unknown>) => string;

const countLabel = (
  t: Translate,
  count: number,
  one: string,
  many: string,
): string =>
  count === 1
    ? t(`detail.sitemap.sc.${one}`)
    : t(`detail.sitemap.sc.${many}`, { count: count.toLocaleString("de-DE") });

/** "Eingereicht · 2 Fehler", "Nicht eingereicht": the list column. */
export function searchConsoleSummary(
  t: Translate,
  value: SitemapSearchConsole | undefined,
): string {
  if (!value) return "—";
  if (!value.listed) return t("detail.sitemap.sc.statusNotSent");
  const parts = [t("detail.sitemap.sc.statusSent")];
  if (value.errors > 0) {
    parts.push(countLabel(t, value.errors, "errorOne", "errorMany"));
  }
  if (value.warnings > 0) {
    parts.push(countLabel(t, value.warnings, "warningOne", "warningMany"));
  }
  return parts.join(" · ");
}

/** "Ja, 3. Nov. 2026", "Ja" or "Nein". */
export function searchConsoleSent(
  t: Translate,
  value: SitemapSearchConsole,
): string {
  if (!value.listed) return t("detail.sitemap.sc.sentNo");
  return value.sentAt
    ? t("detail.sitemap.sc.sentYes", { date: formatIsoDay(value.sentAt) })
    : t("detail.sitemap.sc.sentYesNoDate");
}

export const searchConsoleErrorTone = (
  value: SitemapSearchConsole | undefined,
): "bad" | "warn" | "neutral" =>
  !value?.listed
    ? "neutral"
    : value.errors > 0
      ? "bad"
      : value.warnings > 0
        ? "warn"
        : "neutral";
