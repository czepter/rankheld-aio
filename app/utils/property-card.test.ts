import { describe, expect, it } from "vitest";
import type { ProjectSummary } from "~/composables/useProjectData";
import {
  activityAreaLabel,
  formatActivityTime,
  propertyCard,
} from "./property-card";

const NOW = new Date("2026-12-01T10:00:00.000Z");

const project = (extra: Partial<ProjectSummary> = {}): ProjectSummary => ({
  id: "p",
  name: "Beispiel",
  domain: "https://example.com/",
  clicks: 1234,
  impressions: 5000,
  avgPosition: 8,
  avgCtr: 2,
  verifiedAt: "2026-01-01",
  lastSyncAt: "2026-12-01T04:00:00.000Z",
  signals: null,
  card: {
    dailyClicks: [1, 2, 3],
    clicks28: 34686,
    clicksPrevious28: 30860,
    keywords: 312,
    pages: 1284,
    competitors: 5,
  },
  ...extra,
});

describe("property card", () => {
  it("shows clicks, an up trend, the series and the counts", () => {
    expect(propertyCard(project(), NOW)).toMatchObject({
      synced: true,
      chip: { text: "Aktuell", tone: "ok" },
      clicks: "34.686",
      trend: { text: "+12,4 %", tone: "up" },
      daily: [1, 2, 3],
      counts: [
        { text: "312 Keywords" },
        { text: "1.284 Seiten" },
        { text: "5 Wettbewerber" },
      ],
    });
  });

  it("shows a down trend with a minus sign", () => {
    const card = propertyCard(
      project({
        card: {
          dailyClicks: [],
          clicks28: 8904,
          clicksPrevious28: 9284,
          keywords: 0,
          pages: 0,
          competitors: 0,
        },
      }),
      NOW,
    );
    expect(card.trend).toEqual({ text: "−4,1 %", tone: "down" });
  });

  it("omits the trend without previous data", () => {
    const base = project().card!;
    expect(
      propertyCard(project({ card: { ...base, clicksPrevious28: null } }), NOW)
        .trend,
    ).toBeNull();
  });

  it("calls out a stale sync and never invents a crawl state", () => {
    expect(
      propertyCard(project({ lastSyncAt: "2026-11-28T04:00:00.000Z" }), NOW)
        .chip,
    ).toEqual({ text: "Sync 3 Tage alt", tone: "warn" });
  });

  it("shows a dash when there is no data at all", () => {
    const card = propertyCard(
      project({
        clicks: 0,
        impressions: 0,
        card: {
          dailyClicks: [],
          clicks28: 0,
          clicksPrevious28: null,
          keywords: 0,
          pages: 0,
          competitors: 0,
        },
      }),
      NOW,
    );
    expect(card.clicks).toBe("—");
    expect(card.trend).toBeNull();
  });

  it("marks a property without a sync as in setup", () => {
    expect(propertyCard(project({ lastSyncAt: null }), NOW)).toMatchObject({
      synced: false,
      chip: { text: "Einrichtung", tone: "neutral" },
    });
  });
});

describe("activity formatting", () => {
  it("prints Berlin date and time", () => {
    expect(formatActivityTime("2026-11-29T04:02:00.000Z")).toBe(
      "29.11.2026 · 05:02",
    );
    expect(activityAreaLabel("serp")).toBe("SERP");
  });
});
