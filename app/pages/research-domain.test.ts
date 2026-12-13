/* Domain research: its states, and which bodies the paid requests get. */
import { afterEach, describe, expect, it } from "vitest";

import {
  cleanupPages,
  mountPage,
  refusal,
  settle,
  type Call,
} from "../test/domain-page";
import { findAll, textOf } from "../test/mount";

const market = {
  locationCode: 2276,
  locationName: "Germany",
  languageCode: "de",
};
const overview = {
  target: {
    host: "example.org",
    path: "/blog/",
    scope: "folder",
    display: "example.org/blog/",
  },
  market,
  estimatedTraffic: 18400,
  organicKeywords: 9730,
  hasData: true,
  isOwnDomain: false,
  isCompetitor: false,
  stale: false,
  fetchedAt: "2026-12-01T10:00:00.000Z",
};
const keywords = {
  target: overview.target,
  market,
  rows: [
    {
      keyword: "blog ideen",
      rank: 3,
      volume: 1900,
      estimatedTraffic: 612,
      cpc: 1.42,
      rankingUrl: "https://example.org/blog/ideen/",
      difficulty: 38,
      tracked: true,
      saved: false,
    },
  ],
  total: 1,
  page: 1,
  pageSize: 100,
  stale: false,
  fetchedAt: "2026-12-01T10:00:00.000Z",
};
const PRICE = { expectedUsd: 0.009, maxUsd: 0.015, units: 1, cached: false };

type Overrides = {
  estimate?: Record<string, unknown>;
  run?: (call: Call) => unknown;
};

const routes =
  ({ estimate = PRICE, run }: Overrides = {}) =>
  (call: Call) => {
    if (call.url.endsWith("/domain/estimate")) return estimate;
    if (/\/domain\/(overview|keywords)$/.test(call.url)) {
      if (run) return run(call);
      return call.url.endsWith("overview") ? overview : keywords;
    }
    return undefined;
  };

async function search(overrides?: Overrides) {
  const page = await mountPage("domain", routes(overrides));
  await page.type(page.one("data-target-input"), "example.org/blog/");
  await page.submit();
  return page;
}

afterEach(cleanupPages);

describe("domain research", () => {
  it("says that nothing was searched yet", async () => {
    const page = await mountPage("domain", routes());

    expect(page.text()).toContain("Noch keine Suche");
    expect(page.text()).toContain(
      "Gib eine Domain, einen Ordner oder eine URL ein.",
    );
  });

  it("is replaced while the data provider is not set up", async () => {
    const page = await mountPage("domain", (call) =>
      call.url.endsWith("/research/searches")
        ? { searches: [], providerConfigured: false }
        : undefined,
    );

    expect(page.text()).toContain("Der Datenanbieter ist nicht eingerichtet");
    expect(page.byAttribute("data-target-input")).toHaveLength(0);
  });

  it("shows the price of both calls and buys nothing before it is confirmed", async () => {
    const page = await search();

    expect(page.text()).toContain("Gesucht wird: example.org/blog/");
    expect(page.text()).toContain("und alles darunter");
    expect(page.text()).toContain("2 Abrufe · 100 Zeilen");
    expect(page.text()).toContain("Für 0,03 $ abrufen");
    expect(page.sent("/domain/overview")).toBeUndefined();
  });

  it("sends each call with its own ceiling and shows the answer", async () => {
    const page = await search();

    await page.press(page.one("data-paid-confirm-button"));

    const base = {
      target: "example.org/blog/",
      scope: "folder",
      locationCode: 2276,
      languageCode: "de",
    };
    expect(page.sent("/domain/overview")).toEqual({
      ...base,
      maxCostUsd: 0.015,
    });
    expect(page.sent("/domain/keywords")).toEqual({
      ...base,
      sort: { key: "traffic", dir: "desc" },
      filters: {},
      page: 1,
      pageSize: 100,
      maxCostUsd: 0.015,
    });
    expect(page.text()).toContain("18.400 pro Monat");
    expect(page.text()).toContain("Werte für die ganze Domain");
    expect(page.text()).toContain("blog ideen Getrackt");
    expect(page.text()).toContain("/blog/ideen/");
    expect(page.text()).toContain("1–1 von 1");
  });

  it("names no amount and sends no ceiling while amounts are hidden", async () => {
    const page = await search({
      estimate: {
        expectedUsd: null,
        maxUsd: null,
        units: 1,
        cached: false,
      },
    });

    expect(page.text()).not.toContain("$");
    await page.press(page.one("data-paid-confirm-button"));

    expect(page.sent("/domain/overview")).not.toHaveProperty("maxCostUsd");
    expect(page.sent("/domain/keywords")).not.toHaveProperty("maxCostUsd");
    expect(page.text()).toContain("blog ideen");
  });

  it("tracks the selection in the research tracking dialog", async () => {
    const page = await search();
    await page.press(page.one("data-paid-confirm-button"));

    await page.change(page.one("data-select-row"));
    await page.press(
      findAll(
        page.root,
        (node) => node.tag === "button" && textOf(node).trim() === "Tracken",
      )[0]!,
    );

    const [dialog] = findAll(
      page.root,
      (node) => node.tag === "AppResearchTrackDialog",
    );
    expect(dialog!.props).toMatchObject({
      keywords: ["blog ideen"],
      "location-code": 2276,
      "language-code": "de",
    });
  });

  it("opens a cached search at once, also without visible amounts", async () => {
    const page = await search({
      estimate: { expectedUsd: null, maxUsd: null, units: 1, cached: true },
    });

    expect(page.byAttribute("data-paid-confirm")).toHaveLength(0);
    expect(page.sent("/domain/overview")).toBeDefined();
    expect(page.text()).toContain("blog ideen");
  });

  it("shows that data is being fetched", async () => {
    const page = await search({ run: () => new Promise(() => {}) });

    await page.press(page.one("data-paid-confirm-button"));

    expect(page.byAttribute("data-table-skeleton")).toHaveLength(1);
    expect(page.text()).toContain("Daten werden abgerufen");
  });

  it("offers another try after a failed fetch", async () => {
    const page = await search({
      run: () => {
        throw refusal(503, { code: "provider_failed" });
      },
    });

    await page.press(page.one("data-paid-confirm-button"));

    expect(page.byAttribute("data-paid-retry")).toHaveLength(1);
    expect(page.text()).toContain("Noch keine Suche");
  });

  it("says plainly that a market is not covered, before any payment", async () => {
    const page = await mountPage("domain", (call) => {
      if (call.url.endsWith("/domain/estimate")) {
        throw refusal(422, { code: "market_not_covered" });
      }
      return undefined;
    });
    await page.type(page.one("data-target-input"), "example.org");
    await page.submit();

    expect(page.text()).toContain(
      "Für diesen Markt hat der Datenanbieter keine Daten.",
    );
    expect(page.sent("/domain/overview")).toBeUndefined();
  });

  it("refuses an IP address before asking for a price", async () => {
    const page = await mountPage("domain", routes());
    await page.type(page.one("data-target-input"), "192.168.0.1");
    await page.submit();
    await settle();

    expect(page.text()).toContain("Das ist eine IP-Adresse.");
    expect(page.calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("opens the stored answer of the address for free, with its date when stale", async () => {
    const page = await mountPage(
      "domain",
      (call) => {
        if (call.url.endsWith("/domain/estimate")) return PRICE;
        if (!call.url.endsWith("/domain/reopen")) return undefined;
        return call.body!.kind === "overview"
          ? { ...overview, stale: true }
          : { ...keywords, stale: true };
      },
      { target: "example.org/blog/", scope: "folder" },
    );

    expect(page.text()).toContain("blog ideen");
    expect(page.text()).toContain("Stand 01.12.2026.");
    expect(page.text()).toContain("Erneut abrufen");
    expect(page.byAttribute("data-paid-confirm")).toHaveLength(0);

    await page.type(page.one("data-target-input"), "other.example");
    await page.press(page.one("data-refetch"));

    expect(page.sent("/domain/estimate")).toMatchObject({
      target: "example.org/blog/",
      scope: "folder",
    });
    expect(page.text()).toContain("Für 0,03 $ abrufen");
  });
});
