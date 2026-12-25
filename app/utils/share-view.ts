import { formatShortDay } from "./rh-chart";
import {
  localeDate,
  localeNumber,
  localeTag,
} from "~~/shared/utils/locale-tag";

import type { ShareArea, SharePayload } from "~~/shared/types/share";

/* Formatting of the public share pages. Dates of a payload are UTC days. */

/** What a failing project link still says about itself, to draw its tabs. */
export type ShareShell = { areas: ShareArea[]; projectDomain: string };

/** What one request for a link ended in; `asked` is the area it was made for. */
export type ShareResult =
  | { state: "ok"; payload: SharePayload }
  | { state: "gone" }
  | {
      state: "limited" | "failed";
      status: number;
      asked: ShareArea | undefined;
      shell?: ShareShell;
    };

const DAY = {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
} as const;
const day = localeDate(DAY);
const oneDecimal = localeNumber({ maximumFractionDigits: 1 });

/** "21.12.2026"; takes a day or a timestamp. */
export const shareDay = (iso: string, locale: string) =>
  day(new Date(iso), locale);

/** "23.09.–21.12.2026"; across a year boundary both ends carry their year. */
export const sharePeriod = (from: string, to: string, locale: string) =>
  `${
    from.slice(0, 4) === to.slice(0, 4)
      ? formatShortDay(from, locale)
      : shareDay(from, locale)
  }–${shareDay(to, locale)}`;

export const shareNumber = (value: number, locale: string) =>
  oneDecimal(value, locale);

export const shareLanguage = (code: string, locale: string) =>
  new Intl.DisplayNames([localeTag(locale)], { type: "language" }).of(code) ??
  code;

/** A result's address as text, without the scheme. */
export const shareAddress = (url: string) => url.replace(/^https?:\/\//i, "");

/** The path of the own ranking page; the whole text when it is no URL. */
export function sharePath(url: string) {
  try {
    const { pathname, search } = new URL(url);
    return `${pathname}${search}`;
  } catch {
    return url;
  }
}
