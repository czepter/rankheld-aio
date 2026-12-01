/*
 * What a property card on the start page says. The project list knows the last
 * sync and the 28-day clicks; it knows nothing of a running crawl, so there is
 * no such state here.
 */
import type { ProjectSummary } from "~/composables/useProjectData";

export type CardChip = { text: string; tone: "ok" | "warn" | "neutral" };

/** A sync older than this many days is called out. */
export const STALE_AFTER_DAYS = 2;

const DAY_MS = 86_400_000;
const nf = new Intl.NumberFormat("de-DE");
const pct = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

function chipOf(synced: Date | null, now: Date): CardChip {
  if (synced === null) return { text: "Einrichtung", tone: "neutral" };
  const days = Math.floor((now.getTime() - synced.getTime()) / DAY_MS);
  if (days <= STALE_AFTER_DAYS) return { text: "Aktuell", tone: "ok" };
  return { text: `Sync ${days} Tage alt`, tone: "warn" };
}

function trendOf(clicks: number, previous: number | null | undefined) {
  if (previous === null || previous === undefined || previous <= 0) return null;
  const change = ((clicks - previous) / previous) * 100;
  const rounded = Math.round(change * 10) / 10;
  if (rounded === 0) return { text: "0,0 %", tone: "flat" as const };
  return rounded > 0
    ? { text: `+${pct.format(rounded)} %`, tone: "up" as const }
    : { text: `−${pct.format(-rounded)} %`, tone: "down" as const };
}

export function propertyCard(project: ProjectSummary, now = new Date()) {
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
    chip: chipOf(synced, now),
    clicks: stats && hasData ? nf.format(stats.clicks28) : "—",
    trend:
      stats && hasData ? trendOf(stats.clicks28, stats.clicksPrevious28) : null,
    daily: stats?.dailyClicks ?? [],
    counts: [
      { key: "keywords", text: `${nf.format(stats?.keywords ?? 0)} Keywords` },
      { key: "pages", text: `${nf.format(stats?.pages ?? 0)} Seiten` },
      {
        key: "competitors",
        text: `${nf.format(stats?.competitors ?? 0)} Wettbewerber`,
      },
    ],
  };
}

const AREA_LABEL = {
  "search-console": "Search Console",
  serp: "SERP",
  onpage: "OnPage",
} as const;

const dayFmt = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Europe/Berlin",
});
const timeFmt = new Intl.DateTimeFormat("de-DE", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Europe/Berlin",
});

/** "29.11.2026 · 05:02", Berlin time. */
export const formatActivityTime = (iso: string) => {
  const date = new Date(iso);
  return `${dayFmt.format(date)} · ${timeFmt.format(date)}`;
};

export const activityAreaLabel = (area: keyof typeof AREA_LABEL) =>
  AREA_LABEL[area];

/** The domain search field is only worth its space past this many cards. */
export const SEARCH_FROM_PROPERTIES = 8;
