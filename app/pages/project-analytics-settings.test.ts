import { describe, expect, it, vi } from "vitest";

import {
  apiFailure,
  flush,
  mountScreen,
  type Fetch,
} from "../test/analytics-screen";

const PAGE = "app/pages/project/[project]/settings/analytics.vue";
const SETUP = "app/components/app/integrations/AnalyticsSetup.vue";
const CONNECTED = "app/components/app/integrations/AnalyticsConnected.vue";

const provider = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id === "google" ? "Google Analytics" : "Matomo",
  configured: true,
  auth: id === "google" ? "oauth" : "token",
  hosting: ["own"],
  siteSelection: { own: "list" },
  needsTimeZone: false,
  ...over,
});
const providers = [provider("google"), provider("matomo")];

const property = (over: Record<string, unknown> = {}) => ({
  cuid: "a1",
  siteId: "3",
  siteName: "beispiel-studio.de",
  currency: "EUR",
  timeZone: "Europe/Berlin",
  connectionId: 7,
  baseUrl: "https://stats.example.test",
  tokenStoredAt: "2026-12-02T09:00:00.000Z",
  backfillMonths: 14,
  backfillStatus: "completed",
  lastSyncAt: "2026-12-10T03:00:00.000Z",
  lastSyncStatus: "completed",
  lastSyncNotes: null,
  disconnectedAt: null,
  reauthRequiredAt: null,
  dataFrom: "2025-10-10",
  dataTo: "2026-12-10",
  unmatchedLandingPages: 0,
  unmatchedShare: 0,
  ...over,
});
const connected = (over: Record<string, unknown> = {}, status = "ok") => ({
  access: { visible: true, canConnect: true, connected: true },
  configured: true,
  status,
  provider: "matomo",
  providerName: "Matomo",
  property: property(over),
});

const page = (status: unknown): Fetch => {
  return async (url) => (url.endsWith("/providers") ? { providers } : status);
};

describe("analytics settings page", () => {
  it("offers the sources while nothing is connected", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: page({
        access: { visible: true, canConnect: true, connected: false },
        status: "missing",
        property: null,
        providerName: null,
      }),
      children: ["AppIntegrationsAnalyticsSetup"],
    });

    expect(screen.has("x-AppIntegrationsAnalyticsSetup")).toBe(true);
  });

  it("shows the connected source instead of the setup", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: page(connected()),
      children: [
        "AppIntegrationsAnalyticsSetup",
        "AppIntegrationsAnalyticsConnected",
      ],
    });

    expect(screen.has("x-AppIntegrationsAnalyticsConnected")).toBe(true);
    expect(screen.has("x-AppIntegrationsAnalyticsSetup")).toBe(false);
  });

  it("keeps the days of a disconnected source and deletes them on request", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: page(
        connected({ disconnectedAt: "2026-12-02T09:00:00.000Z" }, "missing"),
      ),
      children: ["AppIntegrationsAnalyticsSetup"],
    });

    expect(screen.text()).toContain("Getrennt seit 02.12.2026");
    expect(screen.text()).toContain("Die 427 gespeicherten Tage");
    expect(screen.has("x-AppIntegrationsAnalyticsSetup")).toBe(false);

    await screen.click("Gespeicherte Daten löschen");
    expect(screen.fetch).toHaveBeenCalledWith(
      "/api/projects/p1/analytics-connect",
      { method: "DELETE", body: { deleteData: true } },
    );
  });

  it("keeps the source on screen when a reload fails", async () => {
    let down = false;
    const screen = await mountScreen(PAGE, {
      fetch: async (url, options) => {
        if (down) throw apiFailure(500);
        return page(connected({ backfillStatus: "running" }))(url, options);
      },
      children: ["AppIntegrationsAnalyticsConnected"],
    });

    down = true;
    screen.emit("x-AppIntegrationsAnalyticsConnected", "onRefresh");
    await flush();

    expect(screen.text()).toContain("Der Status konnte nicht geladen werden.");
    expect(screen.has("x-AppIntegrationsAnalyticsConnected")).toBe(true);
  });

  it("says when the status could not be loaded", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: async () => {
        throw apiFailure(500);
      },
    });

    expect(screen.text()).toContain("Der Status konnte nicht geladen werden.");
    expect(screen.button("Erneut versuchen")).toBeDefined();
  });
});

describe("analytics setup", () => {
  const setup = (fetch: Fetch) =>
    mountScreen(SETUP, {
      fetch,
      props: {
        projectId: "p1",
        providers,
        initialProvider: "matomo",
        storedSource: "Plausible",
      },
    });

  async function checkMatomo(screen: Awaited<ReturnType<typeof setup>>) {
    await screen.fill("x-input", 0, "https://stats.example.test");
    await screen.fill("x-input", 1, "token-12345678");
    await screen.submit();
  }

  const checked = {
    id: 7,
    sites: [{ siteId: "3", siteName: "beispiel-studio.de" }],
  };

  it("lists what Google is asked for before the sign-in", async () => {
    const screen = await mountScreen(SETUP, {
      fetch: async () => ({}),
      props: { projectId: "p1", providers },
    });

    expect(screen.text()).toContain("Gelesen werden Sitzungen");
    expect(screen.text()).toContain("Keine Nutzer-, Geräte- oder");
    expect(screen.text()).toContain("Mit Google verbinden");
  });

  it("asks for https before sending a token anywhere", async () => {
    const screen = await setup(async () => checked);
    await screen.fill("x-input", 0, "http://stats.example.test");
    await screen.submit();

    expect(screen.text()).toContain("Die Adresse braucht https.");
    expect(screen.fetch).not.toHaveBeenCalled();
  });

  it("asks before stored days are replaced, then sends the confirmation", async () => {
    const screen = await setup(async (url, options) => {
      if (url.endsWith("token-connections")) return checked;
      const body = options?.body as { replaceStoredData?: boolean };
      if (!body.replaceStoredData) {
        throw apiFailure(409, {
          code: "analytics_data_exists",
          from: "2025-10-10",
          to: "2026-12-10",
        });
      }
      return {};
    });
    await checkMatomo(screen);
    await screen.click("Website verbinden");

    expect(screen.text()).toContain(
      "427 Tage aus Plausible sind noch gespeichert, vom 10.10.2025 bis 10.12.2026. Beim Verbinden mit Matomo werden sie gelöscht.",
    );
    await screen.click("Ersetzen und verbinden");
    expect(screen.fetch).toHaveBeenLastCalledWith(
      "/api/projects/p1/analytics-connect",
      {
        method: "POST",
        body: {
          provider: "matomo",
          connectionId: 7,
          siteId: "3",
          replaceStoredData: true,
        },
      },
    );
  });

  it("offers the redirect target of a moved installation", async () => {
    let calls = 0;
    const screen = await setup(async () => {
      if (calls++ === 0) {
        throw apiFailure(422, {
          code: "analytics_base_url_redirects",
          targetHost: "new.example.test",
        });
      }
      return checked;
    });
    await checkMatomo(screen);
    await screen.click("Adresse übernehmen");

    expect(screen.fetch.mock.calls.at(-1)![1]).toMatchObject({
      body: { baseUrl: "https://new.example.test" },
    });
  });
});

describe("connected analytics", () => {
  const view = (status: unknown, fetch?: Fetch) =>
    mountScreen(CONNECTED, {
      props: { projectId: "p1", status },
      fetch:
        fetch ??
        (async (url) =>
          url.endsWith("/events")
            ? {
                total: 61,
                nextCursor: 3,
                items: [
                  {
                    id: 4,
                    type: "ga-incremental-complete",
                    createdAt: "2026-12-10T03:00:00.000Z",
                    dailyRows: 4,
                  },
                ],
              }
            : {
                total: 1,
                totalSessions: 100,
                pageSize: 100,
                page: 1,
                rows: [{ host: "h", landingPath: "/alt", sessions: 4 }],
              }),
      children: ["AppIntegrationsAnalyticsDisconnectDialog"],
    });

  it("lists the connection, the fetches and the unmatched pages", async () => {
    const screen = await view(
      connected({ unmatchedLandingPages: 1, unmatchedShare: 0.04 }),
    );
    const text = screen.text();

    expect(text).toContain("Adresse: stats.example.test");
    expect(text).toContain("Zugriffstoken: hinterlegt am 02.12.");
    expect(text).toContain("Gezählt: Besuche über Suchmaschinen");
    expect(text).toContain("Täglicher Abruf abgeschlossen");
    expect(text).toContain("1 von 61 Ereignissen");
    expect(text).toContain("1 Seiten, 4 % der Besuche");
    expect(text).toContain("/alt");
  });

  it("asks for a new token once the old one is refused", async () => {
    const screen = await view(
      connected({ reauthRequiredAt: "2026-12-07T00:00:00.000Z" }, "reauth"),
    );
    expect(screen.text()).toContain(
      "Matomo nimmt das Zugriffstoken nicht mehr an.",
    );

    await screen.fill("x-input", 0, "new-token-12345");
    await screen.submit();
    expect(screen.fetch).toHaveBeenCalledWith(
      "/api/analytics/token-connections/7/token",
      { method: "POST", body: { token: "new-token-12345" } },
    );
  });

  it("keeps reading a running backfill without a new status", async () => {
    vi.useFakeTimers();
    const onRefresh = vi.fn();
    await mountScreen(CONNECTED, {
      props: {
        projectId: "p1",
        status: connected({ backfillStatus: "running" }),
        onRefresh,
      },
      fetch: async () => ({ total: 0, nextCursor: null, items: [] }),
      children: ["AppIntegrationsAnalyticsDisconnectDialog"],
    });

    await vi.advanceTimersByTimeAsync(45_000);
    vi.useRealTimers();

    expect(onRefresh).toHaveBeenCalledTimes(3);
  });

  it("shows how far a running backfill is", async () => {
    const screen = await view(connected({ backfillStatus: "running" }));

    expect(screen.text()).toContain("Abruf läuft");
    expect(screen.text()).toContain("von 14 Monaten geladen");
  });

  it("says when the fetches could not be loaded", async () => {
    const screen = await view(connected(), async () => {
      throw apiFailure(500);
    });

    expect(screen.text()).toContain("Konnte nicht geladen werden.");
  });
});

describe("settings of a user who may not connect", () => {
  const access = (visible = true) => ({
    visible,
    canConnect: false,
    connected: false,
  });
  const gone = { disconnectedAt: "2026-12-02T09:00:00.000Z" };
  const children = [
    "AppIntegrationsAnalyticsSetup",
    "AppIntegrationsAnalyticsConnected",
  ];

  it("keeps the stored days deletable and offers no reconnect or setup", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: page({ ...connected(gone, "missing"), access: access() }),
      query: { ga: "missing-scope" },
      children,
    });

    expect(screen.text()).toContain("Getrennt seit 02.12.2026");
    expect(screen.button("Neu verbinden")).toBeUndefined();
    expect(screen.button("Gespeicherte Daten löschen")).toBeDefined();
    expect(screen.has("x-AppIntegrationsAnalyticsSetup")).toBe(false);

    await screen.click("Gespeicherte Daten löschen");
    expect(screen.refreshNuxtData).toHaveBeenCalledWith("projects");
  });

  it("goes to the Search Console settings, keeping the sign-in's answer", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: page({
        access: access(false),
        status: "missing",
        property: null,
        providerName: null,
      }),
      query: { ga: "disabled" },
      children,
    });

    expect(screen.navigateTo).toHaveBeenCalledWith(
      {
        path: "/project/p1/settings/search-console",
        query: { ga: "disabled" },
      },
      { replace: true },
    );
    expect(screen.has("x-AppIntegrationsAnalyticsSetup")).toBe(false);
  });

  const view = (over: Record<string, unknown>, status = "ok") =>
    mountScreen(CONNECTED, {
      props: {
        projectId: "p1",
        status: { ...connected(over, status), access: access() },
      },
      fetch: async () => ({ total: 0, nextCursor: null, items: [] }),
      children: ["AppIntegrationsAnalyticsDisconnectDialog"],
    });

  it("hides every change of an existing connection but disconnecting", async () => {
    const screen = await view({ lastSyncStatus: "failed" });

    for (const label of [
      "Token ersetzen",
      "Website wechseln",
      "Quelle wechseln",
    ]) {
      expect(screen.button(label)).toBeUndefined();
    }
    expect(screen.button("Trennen")).toBeDefined();
    expect(screen.button("Erneut abrufen")).toBeDefined();
  });

  it("says that access expired without asking for a new token", async () => {
    const screen = await view(
      { reauthRequiredAt: "2026-12-07T00:00:00.000Z" },
      "reauth",
    );

    expect(screen.text()).toContain(
      "Matomo nimmt das Zugriffstoken nicht mehr an.",
    );
    expect(screen.text()).not.toContain("neues Token");
    expect(screen.has("form")).toBe(false);
  });
});
