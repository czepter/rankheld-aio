import { describe, expect, it } from "vitest";

import { renderPageComponent, textOf } from "../../test/render-page-component";

const inspection = (over: Record<string, unknown> = {}) => ({
  pageId: "p1",
  url: "https://beispiel-studio.de/leistungen",
  inspectedAt: "2026-12-11T08:12:00.000Z",
  source: "user",
  verdict: "NEUTRAL",
  coverageState: "Duplicate, Google chose different canonical than user",
  indexingState: "INDEXING_ALLOWED",
  robotsTxtState: "ALLOWED",
  pageFetchState: "SUCCESSFUL",
  crawledAs: "MOBILE",
  lastCrawlAt: "2026-12-09T03:00:00.000Z",
  userCanonical: "https://beispiel-studio.de/leistungen",
  googleCanonical: "https://beispiel-studio.de/angebot",
  referringSitemaps: [],
  referringUrls: [],
  richResults: null,
  mobileUsability: null,
  inspectionLink: null,
  changedFields: [],
  ...over,
});

const render = async (over: Record<string, unknown> = {}) =>
  textOf(
    await renderPageComponent("app/components/app/PageDetailGoogleIndex.vue", {
      googleIndex: {
        latest: inspection(),
        inspectedAt: "2026-12-11T08:12:00.000Z",
      },
      connection: {
        state: "connected",
        propertyUrl: "https://beispiel-studio.de/",
      },
      quota: {
        dayRemaining: 1937,
        dayLimit: 2000,
        minuteRemaining: 600,
        minuteLimit: 600,
      },
      checking: false,
      failure: null,
      history: null,
      historyFailed: false,
      historyComplete: true,
      host: "beispiel-studio.de",
      settingsPath: "/settings",
      ...over,
    }),
  );

describe("PageDetailGoogleIndex", () => {
  it("shows the status, Google's canonical and the quota", async () => {
    const text = await render();
    expect(text).toContain("Nicht indexiert");
    expect(text).toContain("Duplikat, Google hat eine andere Seite gewählt");
    expect(text).toContain("/angebot Weicht ab");
    expect(text).toContain("Jetzt bei Google prüfen");
    expect(text).toContain("ungefähr 1.937 von 2.000 Prüfungen heute übrig");
  });

  it("says so when the page was never checked", async () => {
    const text = await render({ googleIndex: null });
    expect(text).toContain("Noch nicht bei Google geprüft");
    expect(text).not.toContain("Letzter Crawl");
  });

  it("keeps the old result when a check fails", async () => {
    const text = await render({
      failure: { problem: "timeout", at: "2026-12-11T08:40:00.000Z" },
    });
    expect(text).toContain(
      "Prüfung vom 11.12.2026, 09:40: Google hat nicht rechtzeitig geantwortet. Gezeigt wird die Prüfung vom 11.12.2026, 09:12.",
    );
    expect(text).toContain("Erneut prüfen");
    expect(text).toContain("Letzter Crawl");
  });

  it("offers no check for a page outside the property", async () => {
    const text = await render({
      googleIndex: null,
      failure: { problem: "outside", at: "2026-12-11T08:40:00.000Z" },
    });
    expect(text).toContain(
      "Diese Seite liegt nicht in der verbundenen Property https://beispiel-studio.de/.",
    );
    expect(text).not.toContain("Jetzt bei Google prüfen");
  });

  it("asks for a connection when Search Console is missing", async () => {
    const text = await render({
      googleIndex: null,
      connection: { state: "missing" },
      quota: null,
    });
    expect(text).toContain("Search Console ist nicht verbunden");
    expect(text).toContain("Search Console verbinden");
    expect(text).not.toContain("Mehr dazu");
    expect(text).not.toContain("Prüfungen heute übrig");
  });

  it("asks to reconnect when Google refused the connection", async () => {
    const text = await render({
      connection: {
        state: "reauth",
        propertyUrl: "https://beispiel-studio.de/",
      },
    });
    expect(text).toContain("Die Verbindung zur Search Console ist abgelaufen.");
    expect(text).toContain("Erneut verbinden");
    expect(text).not.toContain("Jetzt bei Google prüfen");
  });
});
