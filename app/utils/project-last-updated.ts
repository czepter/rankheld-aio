const germanRelativeFormatter = new Intl.RelativeTimeFormat("de-DE", {
  numeric: "auto",
});

export function formatProjectLastUpdatedText(
  timestamp: string | null | undefined,
  now = new Date(),
) {
  if (!timestamp) return "";

  const updatedAt = new Date(timestamp);
  const diffMs = now.getTime() - updatedAt.getTime();

  if (!Number.isFinite(updatedAt.getTime()) || diffMs < 0) return "";

  const diffSeconds = Math.floor(diffMs / 1000);
  if (diffSeconds < 60) return "Letzte Aktualisierung: gerade eben";

  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return `Letzte Aktualisierung: ${germanRelativeFormatter.format(
      -diffMinutes,
      "minute",
    )}`;
  }

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 48) {
    return `Letzte Aktualisierung: ${germanRelativeFormatter.format(
      -diffHours,
      "hour",
    )}`;
  }

  const diffDays = Math.floor(diffHours / 24);
  return `Letzte Aktualisierung: ${germanRelativeFormatter.format(
    -diffDays,
    "day",
  )}`;
}
