import type { AnalyticsSyncWindow } from "./types";

const DAY_MS = 86_400_000;

const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The days of a window, oldest first. */
export function daysOfWindow(window: AnalyticsSyncWindow): string[] {
  const days: string[] = [];
  const end = Date.parse(`${window.to}T00:00:00Z`);
  for (
    let time = Date.parse(`${window.from}T00:00:00Z`);
    time <= end;
    time += DAY_MS
  ) {
    days.push(isoDay(time));
  }
  return days;
}

/** The window in pieces of at most `size` days. */
export function splitWindow(
  window: AnalyticsSyncWindow,
  size: number,
): AnalyticsSyncWindow[] {
  const days = daysOfWindow(window);
  const parts: AnalyticsSyncWindow[] = [];
  for (let at = 0; at < days.length; at += size) {
    const part = days.slice(at, at + size);
    parts.push({ from: part[0]!, to: part.at(-1)! });
  }
  return parts;
}

/** How far a zone's clock is ahead of UTC at one instant. */
function zoneOffset(time: number, format: Intl.DateTimeFormat): number {
  const part = Object.fromEntries(
    format.formatToParts(time).map((p) => [p.type, Number(p.value)]),
  );
  const wallClock = Date.UTC(
    part.year!,
    part.month! - 1,
    part.day!,
    part.hour!,
    part.minute!,
    part.second!,
  );
  return wallClock - Math.floor(time / 1000) * 1000;
}

/**
 * The first and last millisecond of a calendar day in an IANA time zone, for
 * sources that are asked for instants. A day with a clock change is 23 or 25
 * hours long.
 */
export function dayRangeInZone(
  day: string,
  timeZone: string,
): { startAt: number; endAt: number } {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const midnight = (utcMidnight: number) => {
    const guess = utcMidnight - zoneOffset(utcMidnight, format);
    // The offset at the guess is the one that applies when they differ.
    return utcMidnight - zoneOffset(guess, format);
  };
  const utc = Date.parse(`${day}T00:00:00Z`);
  return { startAt: midnight(utc), endAt: midnight(utc + DAY_MS) - 1 };
}
