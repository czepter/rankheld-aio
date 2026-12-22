import { describe, expect, it } from "vitest";

import {
  apiFailure,
  LockedGate,
  mountScreen,
  type Fetch,
} from "../test/analytics-screen";

const PAGE = "app/pages/project/[project]/settings/indexnow.vue";
const LOG = "app/components/app/integrations/IndexNowLog.vue";

const host = (name: string, over: Record<string, unknown> = {}) => ({
  host: name,
  verifiedAt: "2026-12-01T00:00:00.000Z",
  lastCheckedAt: "2026-12-12T03:12:00.000Z",
  lastError: null,
  fileUrl: null,
  ...over,
});
const overview = (over: Record<string, unknown> = {}) => ({
  configured: true,
  key: "4f9c2a71000000000000000000b0546f",
  fileName: "4f9c2a71000000000000000000b0546f.txt",
  fileContent: "4f9c2a71000000000000000000b0546f",
  hosts: [
    host("example.com"),
    host("www.example.com", { verifiedAt: null, lastError: "http_404" }),
  ],
  settings: { autoSubmit: false, autoDailyCap: 500 },
  pending: { new: 10, changed: 4, sitemapHasLastmod: true },
  limits: { maxUrlsPerRequest: 10_000 },
  keyCreatedAt: "2026-12-02T09:00:00.000Z",
  lastSubmissionAt: "2026-12-10T04:05:00.000Z",
  urlsLast7Days: 471,
  ...over,
});

const view = (value: unknown, submit?: () => unknown) => {
  const fetch: Fetch = async (url, options) => {
    if (url.endsWith("/submissions") && options?.method === "POST") {
      return submit?.();
    }
    return value;
  };
  return mountScreen(PAGE, {
    fetch,
    children: ["AppIntegrationsIndexNowLog"],
  });
};

describe("IndexNow settings page", () => {
  it("offers to create a key while there is none", async () => {
    const screen = await view(
      overview({ configured: false, key: null, lastSubmissionAt: null }),
    );

    expect(screen.button("Schlüssel erstellen")).toBeDefined();
    expect(screen.text()).not.toContain("URLs senden");
  });

  it("keeps sending greyed until a host is confirmed", async () => {
    const screen = await view(
      overview({
        hosts: [
          host("example.com", { verifiedAt: null, lastError: "http_404" }),
        ],
      }),
    );

    expect(screen.text()).toContain("Schlüsseldatei noch nicht bestätigt");
    expect(screen.button("An IndexNow senden")!.props.disabled).toBe(true);
    expect(screen.text()).toContain("Datei veröffentlichen");
  });

  it("shows the hosts, the key and what was sent lately", async () => {
    const screen = await view(overview());
    const text = screen.text();

    expect(text).toContain("471 URLs diese Woche");
    expect(text).toContain("4f9c2a71…0546f");
    expect(text).toContain("Datei nicht gefunden");
    expect(text).toContain("Nur Adressen von example.com und www.example.com");
    expect(text).toContain("Google nimmt nicht teil");
  });

  it("says what a submission did and what it skipped", async () => {
    const screen = await view(overview(), () => ({
      sent: 6,
      skippedCount: 1,
      skipped: [
        { url: "https://www.example.com/a", reason: "host_not_verified" },
      ],
      remaining: 0,
      submissions: [
        {
          cuid: "s1",
          host: "example.com",
          urlCount: 6,
          responseStatus: 200,
          fallbackUsed: false,
          result: "accepted",
          error: null,
        },
      ],
    }));
    /* Nothing is pasted yet, so there is nothing to send. */
    expect(screen.button("An IndexNow senden")!.props.disabled).toBe(true);

    /* The segmented control is a stand-in; its choice goes through v-model. */
    await screen.fill("div-segmented", 0, "sitemap");
    await screen.click("An IndexNow senden");

    expect(screen.fetch).toHaveBeenCalledWith(
      "/api/projects/p1/indexnow/submissions",
      {
        method: "POST",
        body: { source: "sitemap", sitemap: "new_and_changed" },
      },
    );
    const text = screen.text();
    expect(text).toContain(
      "6 URLs gesendet an example.com · Antwort 200, angenommen",
    );
    expect(text).toContain("1 übersprungen");
    expect(text).toContain("Host nicht bestätigt");
    expect(text).toContain("Für www.example.com fehlt");
  });

  it("leaves a viewer no empty send fields", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: async () => overview(),
      components: { AppCapabilityGate: LockedGate },
    });

    expect(screen.has("textarea")).toBe(false);
    expect(screen.has("div-segmented")).toBe(false);
    expect(screen.text()).toContain("10");
    expect(screen.text()).toContain("Nur Adressen von example.com");
  });

  it("says when the status could not be loaded", async () => {
    const screen = await mountScreen(PAGE, {
      fetch: async () => {
        throw apiFailure(500);
      },
    });

    expect(screen.text()).toContain("Der Status konnte nicht geladen werden.");
  });
});

describe("IndexNow log", () => {
  const entry = {
    id: "s1",
    createdAt: "2026-12-10T04:05:00.000Z",
    source: "auto",
    host: "example.com",
    urlCount: 312,
    skippedCount: 1,
    skipped: [{ url: "https://x.test/a", reason: "foreign_host" }],
    deferredCount: 188,
    dailyCap: 500,
    endpoint: "e",
    responseStatus: 200,
    fallbackUsed: false,
    result: "accepted",
    error: null,
  };
  const log = (fetch: Fetch) =>
    mountScreen(LOG, { fetch, props: { projectId: "p1", reload: 0 } });

  it("lists submissions and opens the details of one", async () => {
    const screen = await log(async () => ({ total: 38, items: [entry] }));

    expect(screen.text()).toContain("38 Sendungen in den letzten 12 Monaten");
    expect(screen.text()).toContain("1–1 von 38 Sendungen");
    expect(screen.text()).not.toContain("fremder Host");

    await screen.click("");
    expect(screen.text()).toContain(
      "312 gesendet, 188 auf morgen verschoben (Tageslimit 500).",
    );
    expect(screen.text()).toContain("fremder Host");
  });

  it("says when there are none and when loading failed", async () => {
    const empty = await log(async () => ({ total: 0, items: [] }));
    expect(empty.text()).toContain("Noch keine Sendungen.");

    const broken = await log(async () => {
      throw apiFailure(500);
    });
    expect(broken.text()).toContain(
      "Das Protokoll konnte nicht geladen werden.",
    );
  });
});
