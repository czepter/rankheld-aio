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

/** "2026-07-04" (or a full ISO timestamp) as "04.07.2026". */
export function formatSyncDate(value: string | null | undefined) {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "-";
}

const MS_PER_DAY = 86_400_000;
const DAYS_PER_MONTH = 30.44;

/**
 * The span of the stored data across all levels. It grows past the configured
 * import window, because every sync adds days and none are removed.
 */
export function storedDataRange(
  levels: { firstDate: string | null; lastDate: string | null }[],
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
    months >= 2 ? `${months} Monate` : days === 1 ? "1 Tag" : `${days} Tage`;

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
): SyncLevelChip {
  if (status === "completed") return { tone: "ok", label: "fertig" };
  if (status === "failed") return { tone: "bad", label: "fehlgeschlagen" };
  if (status === "running") {
    return {
      tone: "blue",
      label:
        typeof percentComplete === "number"
          ? `läuft · ${Math.round(percentComplete)} %`
          : "läuft",
    };
  }
  return { tone: "neutral", label: "wartet" };
}

export type SyncHealthTone = "ok" | "warn" | "blue" | "bad" | "neutral";

/** The dot beside "Search Console" in the settings navigation. */
export function syncNavDot(
  property: { reauthRequiredAt: string | null } | null,
): SyncHealthTone | null {
  if (!property) return null;
  return property.reauthRequiredAt ? "warn" : "ok";
}
