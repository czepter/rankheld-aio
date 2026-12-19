import type { SyncEventMessage } from "../../shared/types/sync-events";
import { formatInt } from "./prototype-format";

type Translate = (
  key: string,
  params?: Record<string, unknown>,
  plural?: number,
) => string;

/**
 * What the sync settings may claim about the property. While the overview is
 * loading or after it failed, `property` is null only because nothing is
 * known, so neither "not connected" nor "connect" is offered.
 */
export function shouldShowConnectAction(
  pending: boolean,
  property: unknown | null,
  failed = false,
) {
  return !pending && !failed && property === null;
}

export function shouldShowReconnectAction(
  pending: boolean,
  property: unknown | null,
) {
  return !pending && property !== null;
}

export function canStartSync(pending: boolean, property: unknown | null) {
  return !pending && property !== null;
}

export function shouldShowDisconnectedPropertyState(
  pending: boolean,
  property: unknown | null,
  failed = false,
) {
  return !pending && !failed && property === null;
}

/** "2026-07-04" (or a full ISO timestamp) as "04.07.2026" or "04/07/2026". */
export function formatSyncDate(
  value: string | null | undefined,
  locale = "de",
) {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "-";
  const separator = locale === "de" ? "." : "/";
  return [match[3], match[2], match[1]].join(separator);
}

const MS_PER_DAY = 86_400_000;
const DAYS_PER_MONTH = 30.44;

/**
 * The span of the stored data across all levels. It grows past the configured
 * import window, because every sync adds days and none are removed.
 */
export function storedDataRange(
  levels: { firstDate: string | null; lastDate: string | null }[],
  t: Translate,
) {
  const firstDate = levels.flatMap((l) => l.firstDate ?? []).sort()[0];
  const lastDate = levels
    .flatMap((l) => l.lastDate ?? [])
    .sort()
    .at(-1);
  if (!firstDate || !lastDate) return null;

  const days =
    Math.round((Date.parse(lastDate) - Date.parse(firstDate)) / MS_PER_DAY) + 1;
  const months = Math.round(days / DAYS_PER_MONTH);
  const length =
    months >= 2
      ? t("searchConsole.sync.months", { count: months }, months)
      : t("searchConsole.sync.days", { count: days }, days);

  return { firstDate, lastDate, length };
}

export type SyncLevelChip = {
  tone: "ok" | "blue" | "neutral" | "bad";
  label: string;
};

/** The chip of one backfill level in the table. */
export function syncLevelChip(
  status: string,
  percentComplete: number | null,
  t: Translate,
): SyncLevelChip {
  const label = (key: string, params: Record<string, unknown> = {}) =>
    t(`searchConsole.sync.chip.${key}`, params);
  if (status === "completed") return { tone: "ok", label: label("done") };
  if (status === "failed") return { tone: "bad", label: label("failed") };
  if (status === "running") {
    return {
      tone: "blue",
      label:
        typeof percentComplete === "number"
          ? label("runningAt", { percent: Math.round(percentComplete) })
          : label("running"),
    };
  }
  return { tone: "neutral", label: label("waiting") };
}

/** The name of one data level ("daily_query"). */
export const syncLevelName = (level: string, t: Translate) =>
  t(`searchConsole.sync.levelName.${level}`);

/**
 * Title and detail of one sync log entry in the reader's language. A row
 * without a code shows what was stored.
 */
export function syncEventText(
  event: {
    message: SyncEventMessage | null;
    title: string;
    detail: string | null;
  },
  t: Translate,
  locale = "de",
): { title: string; detail: string | null } {
  const { message } = event;
  if (!message) return { title: event.title, detail: event.detail };

  const word = (key: string, params: Record<string, unknown> = {}) =>
    t(`searchConsole.sync.event.${key}`, params);
  const counted = (key: string, count: number) =>
    t(
      `searchConsole.sync.event.${key}`,
      { count: formatInt(count, locale) },
      count,
    );

  switch (message.code) {
    case "backfill_queued":
    case "incremental_queued":
      return { title: word(message.code), detail: null };
    case "backfill_done":
      return {
        title: word(message.code, {
          level: syncLevelName(message.params.level, t),
        }),
        detail: counted("rows", message.params.rows),
      };
    case "incremental_done":
      return {
        title: word(message.code),
        detail: counted("rows", message.params.rows),
      };
    case "analytics_backfill_done":
    case "analytics_sync_done":
      return {
        title: word(message.code),
        detail: [
          counted("days", message.params.days),
          counted("landingPageRows", message.params.landingPageRows),
        ].join(", "),
      };
    case "bing_sync_done":
    case "bing_sync_failed":
      return {
        title: word(message.code),
        detail: [
          counted("rows", message.params.rows),
          ...(message.params.failedDatasets > 0
            ? [counted("failedDatasets", message.params.failedDatasets)]
            : []),
        ].join(", "),
      };
    case "sync_error":
      return {
        title: word(message.code),
        // The message itself is the provider's or worker's own text.
        detail: message.params.message ?? word("unknownError"),
      };
  }
}

export type SyncHealthTone = "ok" | "warn" | "blue" | "bad" | "neutral";

/** The dot beside "Search Console" in the settings navigation. */
export function syncNavDot(
  property: { reauthRequiredAt: string | null } | null,
): SyncHealthTone | null {
  if (!property) return null;
  return property.reauthRequiredAt ? "warn" : "ok";
}
