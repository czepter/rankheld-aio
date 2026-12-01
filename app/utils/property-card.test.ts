import { describe, expect, it } from "vitest";
import type { ProjectSummary } from "~/composables/useProjectData";
import { NO_DATA_30_DAYS, propertyCard } from "./property-card";

const project = (extra: Partial<ProjectSummary> = {}): ProjectSummary => ({
  id: "p",
  name: "Beispiel",
  domain: "https://example.com/",
  clicks: 1234,
  impressions: 5000,
  avgPosition: 8,
  avgCtr: 2,
  verifiedAt: "2026-01-01",
  lastSyncAt: "2026-11-29T04:00:00.000Z",
  signals: null,
  ...extra,
});

const signals = {
  httpErrors: 0,
  cwvPoor: 0,
  sitemapMissing: 0,
  asOf: "2026-11-29",
};

describe("property card", () => {
  it("names the day of the last sync and the clicks", () => {
    expect(propertyCard(project())).toMatchObject({
      synced: true,
      chip: "Letzter Sync 29.11.2026",
      clicks: "1.234",
      clicksNote: null,
    });
  });

  it("does not show 0 clicks when there is no data at all", () => {
    expect(propertyCard(project({ clicks: 0, impressions: 0 }))).toMatchObject({
      clicks: "—",
      clicksNote: NO_DATA_30_DAYS,
    });
    expect(propertyCard(project({ clicks: 0 })).clicks).toBe("0");
  });

  it("shows no metric without a sync", () => {
    expect(propertyCard(project({ lastSyncAt: null }))).toMatchObject({
      synced: false,
      chip: "Noch kein Sync",
      clicks: null,
      clicksNote: null,
    });
  });

  it("says nothing is open only when signals were read and are all 0", () => {
    expect(propertyCard(project()).allClear).toBe(false);
    expect(propertyCard(project({ signals })).allClear).toBe(true);

    const flagged = propertyCard(
      project({ signals: { ...signals, httpErrors: 3 }, lastSyncAt: null }),
    );
    expect(flagged.allClear).toBe(false);
    expect(flagged.flags).toEqual([
      { key: "http", count: 3, label: "HTTP-Fehler", tone: "bad" },
    ]);
  });
});
