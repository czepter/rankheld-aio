/*
 * What a property card on the start page says. The project list knows the last
 * sync and the 28-day clicks; it knows nothing of a running crawl, so there is
 * no such state here.
 */
import type { ProjectSummary } from "~/composables/useProjectData";
import {
  localeDate,
  localeNumber,
  percentSign,
} from "~~/shared/utils/locale-tag";

/** The page's `t`; a plural count is the third argument. */
export type Translate = (
  key: string,
  named?: Record<string, unknown>,
  plural?: number,
) => string;

export type CardChip = { text: string; tone: "ok" | "warn" | "neutral" };

/** A sync older than this many days is called out. */
export const STALE_AFTER_DAYS = 2;

const DAY_MS = 86_400_000;
const nf = localeNumber({});
const pct = localeNumber({
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

function chipOf(synced: Date | null, now: Date, t: Translate): CardChip {
  if (synced === null) {
    return { text: t("dashboard.chip.setup"), tone: "neutral" };
  }
  const days = Math.floor((now.getTime() - synced.getTime()) / DAY_MS);
  if (days <= STALE_AFTER_DAYS) {
    return { text: t("dashboard.chip.current"), tone: "ok" };
  }
  return { text: t("dashboard.chip.stale", { days }), tone: "warn" };
}

function trendOf(
  clicks: number,
  previous: number | null | undefined,
  locale: string,
) {
  if (previous === null || previous === undefined || previous <= 0) return null;
  const change = ((clicks - previous) / previous) * 100;
  const rounded = Math.round(change * 10) / 10;
  const sign = percentSign(locale);
  if (rounded === 0) {
    return { text: `${pct(0, locale)}${sign}`, tone: "flat" as const };
  }
  return rounded > 0
    ? { text: `+${pct(rounded, locale)}${sign}`, tone: "up" as const }
    : { text: `−${pct(-rounded, locale)}${sign}`, tone: "down" as const };
}

/** One count line, "312 Keywords" / "312 keywords". */
const countText = (
  t: Translate,
  locale: string,
  key: string,
  count: number | undefined,
) =>
  t(`dashboard.counts.${key}`, { count: nf(count ?? 0, locale) }, count ?? 0);

export function propertyCard(
  project: ProjectSummary,
  t: Translate,
  locale: string,
  now = new Date(),
) {
  const date = project.lastSyncAt ? new Date(project.lastSyncAt) : null;
  const synced = date !== null && !Number.isNaN(date.getTime()) ? date : null;
  const stats = project.card;
  /* No clicks and no impressions: no data, not a measured 0. */
  const hasData =
    stats !== undefined &&
    (stats.clicks28 > 0 ||
      Number(project.clicks) > 0 ||
      Number(project.impressions) > 0);

  return {
    synced: synced !== null,
    chip: chipOf(synced, now, t),
    clicks: stats && hasData ? nf(stats.clicks28, locale) : "—",
    trend:
      stats && hasData
        ? trendOf(stats.clicks28, stats.clicksPrevious28, locale)
        : null,
    daily: stats?.dailyClicks ?? [],
    counts: (["keywords", "pages", "competitors"] as const).map((key) => ({
      key,
      text: countText(t, locale, key, stats?.[key]),
    })),
  };
}

const AREA_LABEL = {
  "search-console": "Search Console",
  serp: "SERP",
  onpage: "OnPage",
} as const;

/* Berlin time in both languages: the zone is the product's, not the reader's. */
const dayFmt = localeDate({
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Europe/Berlin",
});
const timeFmt = localeDate({
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Europe/Berlin",
});

/** "29.11.2026 · 05:02" or "29/11/2026 · 05:02", Berlin time. */
export const formatActivityTime = (iso: string, locale = "de") => {
  const date = new Date(iso);
  return `${dayFmt(date, locale)} · ${timeFmt(date, locale)}`;
};

export const activityAreaLabel = (area: keyof typeof AREA_LABEL) =>
  AREA_LABEL[area];

/*
 * The server names what happened in one German phrase (`what`). The page says
 * it in its own language; a phrase this list does not know is shown as sent.
 */
const ACTIVITY_WHAT: Record<string, string> = {
  "Verlauf abgerufen": "backfill",
  "Daten aktualisiert": "incremental",
  "Rankings aktualisiert": "serpDone",
  "Messung fehlgeschlagen": "serpFailed",
  "Seiten erfasst": "discovery",
  "Seiten geprüft": "statusCheck",
  "Core Web Vitals gemessen": "cwv",
};

export const activityWhatLabel = (what: string, t: Translate) => {
  const key = ACTIVITY_WHAT[what];
  return key ? t(`dashboard.activity.what.${key}`) : what;
};

/** The domain search field is only worth its space past this many cards. */
export const SEARCH_FROM_PROPERTIES = 8;
