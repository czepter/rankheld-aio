/**
 * Bing's WCF dates: `/Date(1316156400000-0700)/`. The number is a UTC instant
 * in milliseconds; the suffix is the offset of the site's local day.
 */

export type BingDate = { instantMs: number; offsetMinutes: number };

const WCF_DATE = /^\/Date\((-?\d{1,16})(?:([+-])(\d{2})(\d{2}))?\)\/$/;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;

/**
 * Returns null when the value is not a date, so the caller can skip the row
 * and count it. A string without an offset has offset 0. A plain ISO date is
 * accepted too, in case the shape drifted.
 */
export function parseBingDate(value: unknown): BingDate | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\\\//g, "/");
  const match = WCF_DATE.exec(text);
  if (match) {
    const instantMs = Number(match[1]);
    if (!Number.isSafeInteger(instantMs)) return null;
    let offsetMinutes = 0;
    if (match[2]) {
      const hours = Number(match[3]);
      const minutes = Number(match[4]);
      if (hours > 14 || minutes > 59) return null;
      offsetMinutes = (match[2] === "-" ? -1 : 1) * (hours * 60 + minutes);
    }
    if (Number.isNaN(new Date(instantMs + offsetMinutes * 60_000).getTime())) {
      return null;
    }
    return { instantMs, offsetMinutes };
  }
  const iso = ISO_DAY.exec(text);
  if (iso) {
    const instantMs = Date.UTC(
      Number(iso[1]),
      Number(iso[2]) - 1,
      Number(iso[3]),
    );
    if (Number.isNaN(instantMs)) return null;
    return { instantMs, offsetMinutes: 0 };
  }
  return null;
}

/** The calendar day of the site's local time, as `YYYY-MM-DD`. */
export function toLocalDay(date: BingDate): string {
  const local = new Date(date.instantMs + date.offsetMinutes * 60_000);
  const year = String(local.getUTCFullYear()).padStart(4, "0");
  const month = String(local.getUTCMonth() + 1).padStart(2, "0");
  const day = String(local.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Shortcut for the mappers: the local day, or null for a bad value. */
export function bingLocalDay(value: unknown): string | null {
  const parsed = parseBingDate(value);
  return parsed ? toLocalDay(parsed) : null;
}
