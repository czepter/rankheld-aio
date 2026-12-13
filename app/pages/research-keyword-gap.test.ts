/* Keyword gap: its states, the paid bodies and the free work on the rows. */
import { afterEach, describe, expect, it } from "vitest";

import {
  cleanupPages,
  mountPage,
  refusal,
  type Call,
} from "../test/domain-page";
import { findAll, textOf } from "../test/mount";

const gapRow = (keyword: string, patch: Record<string, unknown> = {}) => ({
  keyword,
  normalizedKeyword: keyword,
  volume: 500,
  difficulty: 30,
  cpc: 1,
  state: "missing",
  weak: false,
  certain: true,
  ownSource: null,
  ownRank: null,
  ownUrl: null,
  ownEstimatedTraffic: null,
  competitors: [{ rank: 3, url: null, estimatedTraffic: null }],
  bestCompetitorRank: 3,
  gsc: null,
  tracked: false,
  saved: false,
  ...patch,
});
const domain = (name: string, role: string, truncated: boolean) => ({
  domain: name,
  role,
  status: "complete",
  loadedRows: 1000,
  totalRows: truncated ? 2104 : 1000,
  truncated,
  missingBlocks: 0,
  fetchedAt: "2026-12-01T10:00:00.000Z",
  stale: false,
});
const result = {
  market: {
    locationCode: 2276,
    locationName: "Germany",
    languageCode: "de",
  },
  rowsPerDomain: 1000,
  domains: [
    domain("own.example", "own", false),
    domain("rival.example", "competitor", true),
  ],
  rows: [
    gapRow("alpha"),
    gapRow("beta", { certain: false, volume: 100 }),
    gapRow("gamma", {
      state: "shared",
      ownRank: 12,
      ownUrl: "https://own.example/gamma/",
      gsc: { impressions: 240, clicks: 2, position: 14.2 },
    }),
  ],
  complete: true,
  missing: [],
  undecided: 0,
  gscConnected: true,
  suggestedBrandTerms: [],
  view: null,
  stale: false,
  fetchedAt: "2026-12-01T10:00:00.000Z",
  searchCuid: "s1",
};
const PRICE = {
  expectedUsd: 0.07,
  maxUsd: 0.12,
  units: 2,
  cached: false,
  domains: [
    { domain: "own.example", role: "own", blocks: 2, cachedBlocks: 0 },
    { domain: "rival.example", role: "competitor", blocks: 2, cachedBlocks: 1 },
  ],
};

type Overrides = {
  estimate?: Record<string, unknown>;
  run?: () => unknown;
};

const routes =
  ({ estimate = PRICE, run }: Overrides = {}) =>
  (call: Call) => {
    if (call.url.endsWith("/keyword-gap/estimate")) return estimate;
    if (call.url.endsWith("/research/keyword-gap")) {
      return run ? run() : result;
    }
    return undefined;
  };

/* The competitor comes preselected, as from the competitor's page. */
async function search(overrides?: Overrides) {
  const page = await mountPage("keyword-gap", routes(overrides), {
    competitor: "rival.example",
  });
  await page.submit();
  return page;
}
async function loaded(overrides?: Overrides) {
  const page = await search(overrides);
  await page.press(page.one("data-paid-confirm-button"));
  return page;
}

afterEach(cleanupPages);

describe("keyword gap", () => {
  it("shows the own domain and waits for competitors", async () => {
    const page = await mountPage("keyword-gap", routes());

    expect(page.text()).toContain("own.example Du gegen");
    expect(page.text()).toContain("Noch keine Suche");
    expect(page.one("data-search-submit").props.disabled).toBe(true);
  });

  it("asks for the price first and then buys with that ceiling", async () => {
    const page = await search();

    expect(page.text()).toContain("Für 0,12 $ laden");
    expect(page.sent("/research/keyword-gap")).toBeUndefined();

    await page.press(page.one("data-paid-confirm-button"));

    expect(page.sent("/research/keyword-gap")).toMatchObject({
      competitors: ["rival.example"],
      locationCode: 2276,
      languageCode: "de",
      rowsPerDomain: 1000,
      maxCostUsd: 0.12,
    });
    expect(page.text()).toContain("own.example 1.000 von 1.000");
    expect(page.text()).toContain("rival.example 1.000 von 2.104");
  });

  it("marks incomplete rows and hides them on request without a request", async () => {
    const page = await loaded();

    expect(page.text()).toContain("Fehlend 2");
    expect(page.text()).toContain("Liste nicht vollständig geladen");
    const before = page.calls.length;

    const [hideIncomplete] = findAll(page.root, (n) => n.tag === "Switch");
    await page.type(hideIncomplete!, true);

    expect(page.text()).toContain("Fehlend 1");
    expect(page.text()).not.toContain("beta");
    expect(page.calls).toHaveLength(before);
  });

  it("tracks the selection in the research tracking dialog", async () => {
    const page = await loaded();

    const [box] = findAll(page.root, (node) => node.props.type === "checkbox");
    await page.change(box!);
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
    expect(dialog!.props.keywords).not.toHaveLength(0);
  });

  it("offers the longer lists with their price per domain", async () => {
    const page = await loaded();

    expect(page.text()).toContain("Je Domain sind 1.000 Keywords geladen.");
    await page.press(page.one("data-deepen"));

    expect(page.text()).toContain("Blöcke: 2, im Cache: 1");
    expect(page.sent("/keyword-gap/estimate")).toMatchObject({
      competitors: ["rival.example"],
      rowsPerDomain: 3000,
    });
    await page.press(page.one("data-paid-confirm-button"));
    expect(page.sent("/research/keyword-gap")).toMatchObject({
      rowsPerDomain: 3000,
      maxCostUsd: 0.12,
    });
  });

  it("warns about an incomplete result without a named domain", async () => {
    const page = await loaded({
      run: () => ({ ...result, complete: false }),
    });

    expect(page.text()).toContain(
      "Die Listen stammen aus verschiedenen Abrufen.",
    );
    expect(page.text()).toContain("Erneut abrufen");
  });

  it("names the domains that are missing and a missing Search Console", async () => {
    const page = await loaded({
      run: () => ({
        ...result,
        complete: false,
        gscConnected: false,
        missing: [{ domain: "rival.example", reason: "partial" }],
      }),
    });

    expect(page.text()).toContain("Nicht vollständig geladen: rival.example.");
    expect(page.text()).toContain("Search Console ist nicht verbunden.");
  });

  it("names no amount and sends no ceiling while amounts are hidden", async () => {
    const page = await loaded({
      estimate: { ...PRICE, expectedUsd: null, maxUsd: null },
    });

    expect(page.sent("/research/keyword-gap")).not.toHaveProperty("maxCostUsd");
    expect(page.text()).not.toContain("Für 0");
  });

  it("shows loading, and a retry after a failure", async () => {
    const waiting = await loaded({ run: () => new Promise(() => {}) });
    expect(waiting.byAttribute("data-table-skeleton")).toHaveLength(1);
    cleanupPages();

    const failed = await loaded({
      run: () => {
        throw refusal(503, { code: "provider_failed" });
      },
    });
    expect(failed.byAttribute("data-paid-retry")).toHaveLength(1);
  });
});

describe("keyword gap view", () => {
  it("is not sent with the first search, so brand suggestions apply", async () => {
    const page = await loaded();

    expect(page.sent("/research/keyword-gap")).not.toHaveProperty("view");
  });
});
