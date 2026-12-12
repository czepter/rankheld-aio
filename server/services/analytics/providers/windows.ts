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
