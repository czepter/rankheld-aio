/*
 * What a property card on the start page may say. `lastSyncAt` is the only
 * state the project list knows: there is no verification or crawl state.
 */
import type { ProjectSummary } from "~/composables/useProjectData";

export type PropertyFlag = {
  key: "http" | "cwv" | "sitemap";
  count: number;
  label: string;
  tone: "bad" | "warn" | "neutral";
};

const syncDay = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Europe/Berlin",
});

export const NO_DATA_30_DAYS = "Keine Search-Console-Daten in 30 Tagen";

function flagsOf(project: ProjectSummary): PropertyFlag[] {
  const signals = project.signals;
  if (!signals) return [];

  const flags: PropertyFlag[] = [
    {
      key: "http",
      count: signals.httpErrors,
      label: "HTTP-Fehler",
      tone: "bad",
    },
    { key: "cwv", count: signals.cwvPoor, label: "CWV schlecht", tone: "warn" },
    {
      key: "sitemap",
      count: signals.sitemapMissing,
      label: "nicht in Sitemap",
      tone: "neutral",
    },
  ];
  return flags.filter((flag) => flag.count > 0);
}

export function propertyCard(project: ProjectSummary) {
  const flags = flagsOf(project);
  const synced = project.lastSyncAt ? new Date(project.lastSyncAt) : null;
  const hasSync = synced !== null && !Number.isNaN(synced.getTime());
  /* Zero clicks and zero impressions: there is no data, not a measured 0. */
  const hasData = Number(project.clicks) > 0 || Number(project.impressions) > 0;

  return {
    synced: hasSync,
    chip: hasSync ? `Letzter Sync ${syncDay.format(synced)}` : "Noch kein Sync",
    /* Null: a card without a sync shows no metric at all. */
    clicks: !hasSync
      ? null
      : hasData
        ? Number(project.clicks).toLocaleString("de-DE")
        : "—",
    clicksNote: hasSync && !hasData ? NO_DATA_30_DAYS : null,
    flags,
    /* Without signals nothing was checked, so nothing is "clear". */
    allClear: Boolean(project.signals) && flags.length === 0,
  };
}
