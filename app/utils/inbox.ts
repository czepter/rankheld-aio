/* The header's notification panel. */
import type { UserNotification } from "../../shared/types/user-notifications";

/**
 * Where an entry can be looked at. The Search Console settings list the Search Console
 * sync only, so a failed SERP measurement leads to the keyword list.
 */
export function inboxPath(item: UserNotification) {
  const base = `/project/${encodeURIComponent(item.project.id)}`;
  return item.kind === "serp-failed"
    ? `${base}/serp-tracking/keywords`
    : `${base}/settings/search-console`;
}

/** The translation key of the time line, with the number it counts. */
export function inboxTimeKey(item: UserNotification) {
  if (item.count === null) return "inbox.since";
  return item.count === 1 ? "inbox.lastOne" : "inbox.lastMany";
}

export const formatInboxTime = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
