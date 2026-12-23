/* What the share dialog and the settings list say about one link. */
import { formatTimestampDay } from "~~/shared/utils/detail-format";
import type { ShareArea, ShareLink, ShareView } from "~~/shared/types/share";

type Translate = (key: string, named?: Record<string, unknown>) => string;

/** The order the areas are named in; the tabs of a link have their own. */
export const SHARE_AREA_LIST: readonly ShareArea[] = [
  "serp_tracking",
  "onpage",
  "search_performance",
];

/** "SERP Tracking, OnPage" */
export function shareAreaNames(t: Translate, areas: ShareArea[]): string {
  return SHARE_AREA_LIST.filter((area) => areas.includes(area))
    .map((area) => t(`sharing.area.${area}.name`))
    .join(", ");
}

/** The open links of one page: a view and, where it has one, its target. */
export function linksOfPage(
  links: ShareLink[],
  view: ShareView,
  targetId?: string,
): ShareLink[] {
  return links.filter(
    (link) =>
      link.status === "active" &&
      link.view === view &&
      link.targetId === (targetId ?? null),
  );
}

/** "90 Tage · Deutsch · bis 22.03.2027"; a project link names its areas
   first. */
export function shareLinkSummary(
  t: Translate,
  locale: string,
  link: ShareLink,
): string {
  return [
    ...(link.areas ? [shareAreaNames(t, link.areas)] : []),
    t(`sharing.period.${link.periodDays}`),
    t(`sharing.language.${link.locale}`),
    link.expiresAt
      ? t("sharing.until", {
          date: formatTimestampDay(link.expiresAt, locale),
        })
      : t("sharing.noExpiry"),
  ].join(" · ");
}

/** "Erstellt 16.11.2026 · noch nie geöffnet" */
export function shareLinkHistory(
  t: Translate,
  locale: string,
  link: ShareLink,
): string {
  return [
    t("sharing.createdOn", {
      date: formatTimestampDay(link.createdAt, locale),
    }),
    link.lastAccessedAt
      ? t("sharing.openedOn", {
          date: formatTimestampDay(link.lastAccessedAt, locale),
        })
      : t("sharing.neverOpened"),
  ].join(" · ");
}

/** The app's own page behind a link, without the locale prefix. */
export function sharedPagePath(projectId: string, link: ShareLink): string {
  if (link.view === "project") return `/project/${projectId}`;
  const base = `/project/${projectId}/serp-tracking`;
  if (link.view === "serp_overview" || !link.targetId) return base;
  const id = encodeURIComponent(link.targetId);
  return link.view === "serp_keyword"
    ? `${base}/rankings/${id}`
    : `${base}/keywords/groups/${id}`;
}
