import { describe, expect, it } from "vitest";

import {
  apiFailure,
  flush,
  mountScreen,
  type Fetch,
} from "../test/analytics-screen";

const PAGE = "app/pages/project/[project]/analytics.vue";
const CARD = "app/components/app/OverviewAnalyticsCard.vue";

const yes = { day: true, landingPage: true };
const figures = (sessions: number) => ({
  sessions,
  activeUsers: 9870,
  engagementRate: 0.58,
  keyEvents: 412,
  revenue: 3280,
});
const summary = (over: Record<string, unknown> = {}) => ({
  access: { visible: true, canConnect: true, connected: true },
  provider: "google",
  providerName: "Google Analytics",
  configured: true,
  status: "ok",
  siteName: "Beispiel Studio",
  capabilities: {
    activeUsers: yes,
    engagedSessions: yes,
    keyEvents: yes,
    revenue: yes,
  },
  currency: "EUR",
  showRevenue: true,
  backfillStatus: "completed",
  disconnectedAt: null,
  lastSyncAt: "2026-12-10T03:00:00.000Z",
  stale: false,
  notes: null,
  hasData: true,
  dataFrom: "2025-10-10",
  dataThrough: "2026-12-10",
  range: { startDate: "2026-11-13", endDate: "2026-12-10" },
  previousRange: { startDate: "2026-10-16", endDate: "2026-11-12" },
  current: figures(12_480),
  previous: figures(11_429),
  series: [{ date: "2026-12-10", sessions: 500 }],
  ...over,
});

const answers =
  (value: unknown): Fetch =>
  async (url) => {
    if (url.endsWith("/summary")) return value;
    if (url.endsWith("/landing_pages")) {
      return {
        total: 214,
        rows: [
          {
            host: "h",
            landingPath: "/preise",
            sessions: 1204,
            activeUsers: 900,
            engagementRate: 0.61,
            keyEvents: 38,
          },
        ],
      };
    }
    if (url.endsWith("/key_events")) return { total: 6, rows: [] };
    if (url.endsWith("/measurement_health")) {
      return {
        total: 1,
        rows: [
          {
            receivesData: true,
            keyEventsConfigured: false,
            notSetLandingShare: 0,
          },
        ],
      };
    }
    if (url.endsWith("/site_search")) {
      throw apiFailure(429, { code: "analytics_quota_exceeded" });
    }
    return { total: 0, rows: [] };
  };

describe("analytics report page", () => {
  it("shows the figures, the landing pages and the other reports", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: answers(summary()),
      children: ["AppAnalyticsExtraReport"],
    });
    const text = screen.text();

    expect(text).toContain("Google Analytics, organische Suche · Stand 10.12.");
    expect(text).toContain("Sitzungen 12.480");
    expect(text).toContain("/preise");
    expect(text).toContain("Alle 214 ansehen");
    expect(text).toContain("6 Ereignisse");
    expect(text).toContain("1 Hinweis");
    expect(screen.fetch).toHaveBeenCalledWith(
      "/api/projects/p1/analytics/reports/landing_pages",
      {
        method: "POST",
        body: {
          startDate: "2026-11-13",
          endDate: "2026-12-10",
          limit: 5,
          offset: 0,
        },
      },
    );
  });

  it("ignores a landing page answer that a newer request overtook", async () => {
    const rows = (landingPath: string) => ({
      total: 214,
      rows: [{ host: "h", landingPath, sessions: 1 }],
    });
    let late: (value: unknown) => void = () => {};
    const screen = await mountScreen(PAGE, {
      fetch: async (url, options) => {
        if (!url.endsWith("/landing_pages")) {
          return answers(summary())(url, options);
        }
        const { limit } = options!.body as { limit: number };
        if (limit === 5) return rows("/top");
        return new Promise((resolve) => (late = resolve));
      },
    });

    await screen.click("Alle 214 ansehen");
    await screen.click("Nur die ersten ansehen");
    late(rows("/alle"));
    await flush();

    expect(screen.text()).toContain("/top");
    expect(screen.text()).not.toContain("/alle");
  });

  it("ignores rail counts that a newer period overtook", async () => {
    const earlier = { startDate: "2025-12-11", endDate: "2026-12-10" };
    let late: (value: unknown) => void = () => {};
    const screen = await mountScreen(PAGE, {
      fetch: async (url, options) => {
        if (url.endsWith("/summary")) {
          const { days } = options!.query as { days: number };
          return summary(days === 365 ? { range: earlier } : {});
        }
        if (url.endsWith("/key_events")) {
          const { startDate } = options!.body as { startDate: string };
          if (startDate === earlier.startDate) return { total: 9, rows: [] };
          return new Promise((resolve) => (late = resolve));
        }
        return answers(summary())(url, options);
      },
    });

    await screen.fill("div-segmented", 0, "365");
    late({ total: 3, rows: [] });
    await flush();

    expect(screen.text()).toContain("9 Ereignisse");
    expect(screen.text()).not.toContain("3 Ereignisse");
  });

  it("names the link to the settings after their page", async () => {
    const screen = await mountScreen(PAGE, { fetch: answers(summary()) });

    expect(screen.link("/project/p1/settings/analytics")).toBe("Analytics");
  });

  it("asks for another period", async () => {
    const screen = await mountScreen(PAGE, { fetch: answers(summary()) });

    await screen.fill("div-segmented", 0, "365");

    expect(screen.fetch).toHaveBeenCalledWith(
      "/api/projects/p1/analytics/summary",
      expect.objectContaining({ query: { days: 365 } }),
    );
  });

  it("has no other reports for a token source and keeps revenue on top", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: answers(summary({ provider: "matomo", providerName: "Matomo" })),
    });

    expect(screen.text()).not.toContain("Weitere Berichte");
    expect(screen.text()).toContain("Umsatz");
    expect(screen.text()).toContain("nach Besuchen");
  });

  it.each([
    [
      "without a source",
      {
        access: { visible: true, canConnect: true, connected: false },
        provider: null,
      },
      "Analytics ist nicht verbunden.",
    ],
    ["without data", summary({ hasData: false }), "Keine Daten."],
  ])("says so %s", async (_name, value, words) => {
    const screen = await mountScreen(PAGE, { fetch: answers(value) });

    expect(screen.text()).toContain(words);
  });

  it("says when loading failed", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: async () => {
        throw apiFailure(500);
      },
    });

    expect(screen.text()).toContain("Konnte nicht geladen werden.");
    expect(screen.button("Erneut versuchen")).toBeDefined();
  });
});

describe("overview analytics card", () => {
  const card = (fetch: Fetch) =>
    mountScreen(CARD, { fetch, props: { projectId: "p1" } });

  it("shows the figures of the last 28 days", async () => {
    const screen = await card(answers(summary()));
    const text = screen.text();

    expect(text).toContain("organische Suche, 28 Tage gegenüber den 28 davor");
    expect(text).toContain("Stand 10.12.");
    expect(text).toContain("+9,2 %");
    expect(text).toContain("Umsatz");
  });

  it("offers to connect, and hides where no source is set up", async () => {
    const offered = await card(
      answers({
        access: { visible: true, canConnect: true, connected: false },
        provider: null,
        configured: true,
      }),
    );
    expect(offered.text()).toContain("Analytics ist nicht verbunden.");

    const hidden = await card(
      answers({
        access: { visible: true, canConnect: true, connected: false },
        provider: null,
        configured: false,
      }),
    );
    expect(hidden.text()).toBe("");
  });

  it("keeps the values and their date once access expired", async () => {
    const screen = await card(answers(summary({ status: "reauth" })));

    expect(screen.text()).toContain("Zugriff abgelaufen.");
    expect(screen.text()).toContain("Stand 10.12.");
    expect(screen.text()).toContain("12.480");
  });

  it("leaves the change out until the earlier days are stored", async () => {
    const screen = await card(answers(summary({ dataFrom: "2026-11-01" })));

    expect(screen.text()).toContain("Vergleich folgt");
    expect(screen.text()).not.toContain("+9,2 %");
  });

  it("says when it could not be loaded", async () => {
    const screen = await card(async () => {
      throw apiFailure(500);
    });

    expect(screen.text()).toContain("Konnte nicht geladen werden.");
  });
});

describe("a user who may not connect", () => {
  const closed = { visible: true, canConnect: false, connected: true };
  const existing = (over: Record<string, unknown> = {}) =>
    summary({ access: closed, ...over });
  const hidden = { visible: false, canConnect: false, connected: false };

  it("keeps the figures of an existing connection without a reconnect link", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: answers(existing({ status: "reauth" })),
      children: ["AppAnalyticsExtraReport"],
    });

    expect(screen.text()).toContain("Sitzungen 12.480");
    expect(screen.text()).toContain("Zugriff abgelaufen.");
    expect(screen.text()).not.toContain("Neu verbinden");
    expect(screen.navigateTo).not.toHaveBeenCalled();
  });

  it("is sent to the overview where there is nothing to see", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: answers({ access: hidden, provider: null }),
    });

    expect(screen.navigateTo).toHaveBeenCalledWith("/project/p1", {
      replace: true,
    });
    expect(screen.text()).toBe("");
  });

  it("keeps the overview card, without a reconnect link", async () => {
    const screen = await mountScreen(CARD, {
      fetch: answers(existing({ status: "reauth" })),
      props: { projectId: "p1" },
      access: closed,
    });

    expect(screen.text()).toContain("Zugriff abgelaufen.");
    expect(screen.text()).not.toContain("Neu verbinden");
  });

  it("draws no card and asks for no summary where the areas are hidden", async () => {
    const screen = await mountScreen(CARD, {
      fetch: answers({}),
      props: { projectId: "p1" },
      access: hidden,
    });

    expect(screen.text()).toBe("");
    expect(screen.fetch).not.toHaveBeenCalled();
  });
});
