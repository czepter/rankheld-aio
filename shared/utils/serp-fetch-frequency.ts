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
 * For how many days a unit's last result still stands for it: until its next
 * measurement is due, plus one day for a late run. A daily unit gets none, a
 * missing day of it is a real hole.
 */
export function serpCarryDays(fetchFrequency: string): number {
  return fetchFrequency === "medium" || fetchFrequency === "low"
    ? STALENESS_DAYS[fetchFrequency] + 1
    : 0;
}

/** One switch of a technical unit's cadence. */
export type SerpFrequencyChange = {
  serpKeywordId: number;
  previousFrequency: string;
  changedAt: Date;
};

/**
 * The cadence a unit had on `date` (`YYYY-MM-DD`, UTC): the one in force at
 * midnight, since the run of that day comes before any later switch. History
 * judged by today's cadence would turn every day before a switch from weekly to
 * daily into a missed measurement. `changes` are those of one unit; of two with
 * the same instant the first listed wins.
 */
export function serpFetchFrequencyOn(
  date: string,
  current: string,
  changes: readonly Omit<SerpFrequencyChange, "serpKeywordId">[],
): string {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  let next: Omit<SerpFrequencyChange, "serpKeywordId"> | undefined;
  for (const change of changes) {
    const at = change.changedAt.getTime();
    if (at < midnight) continue;
    if (!next || at < next.changedAt.getTime()) next = change;
  }
  return next?.previousFrequency ?? current;
}

const utcDay = (date: Date) => Math.floor(date.getTime() / 86_400_000);

/**
 * Whether a unit was already posted in the current UTC day. A scheduled run or
 * a follow-up never posts such a unit again, whatever its cadence: `high` is
 * due every day, not every run.
 */
export function wasEnqueuedToday(
  lastEnqueuedAt: Date | null,
  now: Date,
): boolean {
  return lastEnqueuedAt !== null && utcDay(lastEnqueuedAt) === utcDay(now);
}

/**
 * Rolling-window staleness check used by the daily cron: is this unit due for
 * a fetch today? high = always; medium/low = due once lastEnqueuedAt crosses
 * the tier's window (or was never enqueued). Self-healing across missed cron
 * runs since it's computed off elapsed time, not a fixed calendar day.
 * Elapsed time is counted in UTC calendar days: `lastEnqueuedAt` is stamped a
 * few seconds after the cron fires, so exact hours would push every weekly and
 * monthly fetch one day later.
 */
export function isSerpKeywordDue(params: {
  fetchFrequency: SerpFetchFrequency;
  lastEnqueuedAt: Date | null;
  now: Date;
}): boolean {
  const { fetchFrequency, lastEnqueuedAt, now } = params;
  if (fetchFrequency === "high") return true;
  if (!lastEnqueuedAt) return true;

  const elapsedDays = utcDay(now) - utcDay(lastEnqueuedAt);
  return elapsedDays >= STALENESS_DAYS[fetchFrequency];
}

/**
 * Scheduled measurements of a unit from today through the last UTC day of the
 * month, on the same staleness windows as `isSerpKeywordDue`. Today counts
 * unless the unit was already posted today; a unit never posted is due today.
 */
export function remainingScheduledRuns(params: {
  fetchFrequency: SerpFetchFrequency;
  lastEnqueuedAt: Date | null;
  now: Date;
}): number {
  const { fetchFrequency, lastEnqueuedAt, now } = params;
  const today = utcDay(now);
  const lastDay =
    utcDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))) -
    1;
  const stampedToday = wasEnqueuedToday(lastEnqueuedAt, now);
  const every = fetchFrequency === "high" ? 1 : STALENESS_DAYS[fetchFrequency];
  let first = stampedToday ? today + 1 : today;
  if (fetchFrequency !== "high" && lastEnqueuedAt) {
    first = Math.max(today, utcDay(lastEnqueuedAt) + every);
  }
  return first > lastDay ? 0 : Math.floor((lastDay - first) / every) + 1;
}
