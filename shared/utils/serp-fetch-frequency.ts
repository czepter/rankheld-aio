/**
 * Fetch cadence for a SERP technical unit. Set per-project on tracked_keywords;
 * the technical unit (serp_keywords) resolves to the fastest tier requested by
 * any project tracking it (see maxSerpFetchFrequency).
 */
export type SerpFetchFrequency = "low" | "medium" | "high";

export const SERP_FETCH_FREQUENCIES: readonly SerpFetchFrequency[] = [
  "low",
  "medium",
  "high",
];

const FREQUENCY_RANK: Record<SerpFetchFrequency, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

// Staleness window in days for a technical unit to be due again. `high` is not
// listed — it's always due, checked separately in isSerpKeywordDue.
const STALENESS_DAYS: Record<Exclude<SerpFetchFrequency, "high">, number> = {
  medium: 7,
  low: 30,
};

export function isSerpFetchFrequency(
  value: unknown,
): value is SerpFetchFrequency {
  return value === "low" || value === "medium" || value === "high";
}

/** Resolve the technical unit's cadence: the fastest tier any project wants. */
export function maxSerpFetchFrequency(
  frequencies: readonly SerpFetchFrequency[],
): SerpFetchFrequency {
  if (frequencies.length === 0) return "medium";
  return frequencies.reduce((max, current) =>
    FREQUENCY_RANK[current] > FREQUENCY_RANK[max] ? current : max,
  );
}

/**
 * Rolling-window staleness check used by the daily cron: is this unit due for
 * a fetch today? high = always; medium/low = due once lastEnqueuedAt crosses
 * the tier's window (or was never enqueued). Self-healing across missed cron
 * runs since it's computed off elapsed time, not a fixed calendar day.
 */
export function isSerpKeywordDue(params: {
  fetchFrequency: SerpFetchFrequency;
  lastEnqueuedAt: Date | null;
  now: Date;
}): boolean {
  const { fetchFrequency, lastEnqueuedAt, now } = params;
  if (fetchFrequency === "high") return true;
  if (!lastEnqueuedAt) return true;

  const elapsedDays =
    (now.getTime() - lastEnqueuedAt.getTime()) / (24 * 60 * 60 * 1000);
  return elapsedDays >= STALENESS_DAYS[fetchFrequency];
}
