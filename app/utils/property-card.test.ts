import { describe, expect, it } from "vitest";
import type { ProjectSummary } from "~/composables/useProjectData";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { englishT, germanT } from "../test/locale-t";
import {
  activityAreaLabel,
  activityWhatLabel,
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
    expect(propertyCard(project(), germanT, "de", NOW)).toMatchObject({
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
      germanT,
      "de",
      NOW,
    );
    expect(card.trend).toEqual({ text: "−4,1 %", tone: "down" });
  });

  it("omits the trend without previous data", () => {
    const base = project().card!;
    expect(
      propertyCard(
        project({ card: { ...base, clicksPrevious28: null } }),
        germanT,
        "de",
        NOW,
      ).trend,
    ).toBeNull();
  });

  it("calls out a stale sync and never invents a crawl state", () => {
    expect(
      propertyCard(
        project({ lastSyncAt: "2026-11-28T04:00:00.000Z" }),
        germanT,
        "de",
        NOW,
      ).chip,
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
      germanT,
      "de",
      NOW,
    );
    expect(card.clicks).toBe("—");
    expect(card.trend).toBeNull();
  });

  it("marks a property without a sync as in setup", () => {
    expect(
      propertyCard(project({ lastSyncAt: null }), germanT, "de", NOW),
    ).toMatchObject({
      synced: false,
      chip: { text: "Einrichtung", tone: "neutral" },
    });
  });
});

describe("property card in English", () => {
  const card = (extra: Partial<ProjectSummary> = {}) =>
    propertyCard(project(extra), englishT, "en", NOW);

  it("writes numbers, trend and counts the English way", () => {
    expect(card()).toMatchObject({
      chip: { text: "Up to date", tone: "ok" },
      clicks: "34,686",
      trend: { text: "+12.4%", tone: "up" },
      counts: [
        { text: "312 keywords" },
        { text: "1,284 pages" },
        { text: "5 competitors" },
      ],
    });
  });

  it("uses the singular for one", () => {
    const base = project().card!;
    expect(
      card({ card: { ...base, keywords: 1, pages: 1, competitors: 1 } }).counts,
    ).toEqual([
      { key: "keywords", text: "1 keyword" },
      { key: "pages", text: "1 page" },
      { key: "competitors", text: "1 competitor" },
    ]);
  });

  it("names setup and a stale sync", () => {
    expect(card({ lastSyncAt: null }).chip).toEqual({
      text: "Setup",
      tone: "neutral",
    });
    expect(card({ lastSyncAt: "2026-11-28T04:00:00.000Z" }).chip).toEqual({
      text: "Synced 3 days ago",
      tone: "warn",
    });
  });

  it("keeps the sign of a drop and a flat trend", () => {
    const base = project().card!;
    expect(
      card({ card: { ...base, clicks28: 8904, clicksPrevious28: 9284 } }).trend,
    ).toEqual({ text: "−4.1%", tone: "down" });
    expect(
      card({ card: { ...base, clicks28: 5, clicksPrevious28: 5 } }).trend,
    ).toEqual({ text: "0.0%", tone: "flat" });
  });
});

describe("activity formatting", () => {
  it("prints Berlin date and time", () => {
    expect(formatActivityTime("2026-11-29T04:02:00.000Z")).toBe(
      "29.11.2026 · 05:02",
    );
    expect(activityAreaLabel("serp")).toBe("SERP");
  });

  it("prints it the English way, still in Berlin time", () => {
    expect(formatActivityTime("2026-11-29T04:02:00.000Z", "en")).toBe(
      "29/11/2026 · 05:02",
    );
  });

  it("says each phrase of the server in the page's language", () => {
    const phrases = [
      "Verlauf abgerufen",
      "Daten aktualisiert",
      "Rankings aktualisiert",
      "Messung fehlgeschlagen",
      "Seiten erfasst",
      "Seiten geprüft",
      "Core Web Vitals gemessen",
    ];
    expect(phrases.map((what) => activityWhatLabel(what, germanT))).toEqual(
      phrases,
    );
    expect(phrases.map((what) => activityWhatLabel(what, englishT))).toEqual([
      "History retrieved",
      "Data updated",
      "Rankings updated",
      "Measurement failed",
      "Pages found",
      "Pages checked",
      "Core Web Vitals measured",
    ]);
  });

  it("knows every phrase the server can send", () => {
    const server = readFileSync(
      resolve(process.cwd(), "server/services/users/activity.ts"),
      "utf8",
    );
    const sent = [...server.matchAll(/what:\s*"([^"]+)"/g)].map((m) => m[1]!);
    expect(sent.length).toBeGreaterThan(0);
    for (const what of sent) {
      expect(activityWhatLabel(what, englishT)).not.toBe(what);
    }
  });

  it("shows a phrase it does not know as sent", () => {
    expect(activityWhatLabel("Etwas Neues", englishT)).toBe("Etwas Neues");
  });
});
