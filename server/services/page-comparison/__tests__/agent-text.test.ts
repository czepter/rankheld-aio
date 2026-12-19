import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  comparisonOf,
  pageOf,
} from "../../../../app/test/page-comparison-fixture";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  positions: vi.fn(),
  measures: vi.fn(),
  location: vi.fn(),
  list: vi.fn(),
}));
vi.mock("#server/services/page-comparison/list", () => ({
  listPageComparisons: mocks.list,
}));
vi.mock("#server/services/page-comparison/get", () => ({
  getPageComparison: mocks.get,
}));
vi.mock("#server/services/page-comparison/positions", () => ({
  getComparisonPositionHistory: mocks.positions,
}));
vi.mock("#server/services/measures/read", () => ({
  listComparisonMeasures: mocks.measures,
}));
vi.mock("#server/services/dataforseo/reference-data", () => ({
  getLocationByCode: mocks.location,
}));

const { comparisonAppUrl, getComparisonAgentText } =
  await import("../agent-text");

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.get.mockResolvedValue(comparisonOf([pageOf(0), pageOf(1)]));
  mocks.positions.mockResolvedValue({
    weeks: ["2026-12-01"],
    series: [{ slot: 0, ranks: [4] }],
  });
  mocks.measures.mockResolvedValue({ measures: {} });
  mocks.list.mockResolvedValue({ items: [{ id: "c1" }], nextBefore: null });
  mocks.location.mockResolvedValue({
    locationCode: 2276,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
  });
});

describe("comparisonAppUrl", () => {
  it("is the page of the keyword, with the language prefix of English", () => {
    expect(
      comparisonAppUrl("p1", "k1", "de", undefined, "https://app.example/"),
    ).toBe(
      "https://app.example/project/p1/serp-tracking/rankings/k1/page-comparison",
    );
    expect(
      comparisonAppUrl("p1", "k1", "en", undefined, "https://app.example"),
    ).toBe(
      "https://app.example/en/project/p1/serp-tracking/rankings/k1/page-comparison",
    );
  });

  it("carries ?analysis= for an older analysis only", () => {
    expect(
      comparisonAppUrl("p1", "k1", "de", "c0", "https://app.example"),
    ).toBe(
      "https://app.example/project/p1/serp-tracking/rankings/k1/page-comparison?analysis=c0",
    );
  });

  it("is left out without an address of the app", () => {
    expect(comparisonAppUrl("p1", "k1", "de", undefined, "")).toBeUndefined();
  });
});

describe("getComparisonAgentText", () => {
  it("asks for every term and writes the market as the page shows it", async () => {
    const result = await getComparisonAgentText("u1", "p1", "c1");
    expect(mocks.get).toHaveBeenCalledWith("u1", "p1", "c1", {
      allTerms: true,
    });
    expect(mocks.positions).toHaveBeenCalledWith("u1", "p1", "c1");
    expect(result).toMatchObject({ id: "c1", status: "done" });
    expect(result.markdown).toContain("- Markt: Deutschland · Deutsch");
    expect(result.markdown).toContain("## Position");
  });

  it("links an older analysis with ?analysis= and the newest without", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://app.example");
    const newest = await getComparisonAgentText("u1", "p1", "c1");
    expect(newest.markdown).not.toContain("?analysis=");
    mocks.list.mockResolvedValue({ items: [{ id: "c2" }], nextBefore: null });
    const older = await getComparisonAgentText("u1", "p1", "c1");
    expect(older.markdown).toContain("page-comparison?analysis=c1");
    vi.unstubAllEnvs();
  });

  it("writes English on request, with the market in English", async () => {
    const result = await getComparisonAgentText("u1", "p1", "c1", "en");
    expect(result.markdown).toContain("Germany · German");
  });

  it("names a city by the provider's first name part", async () => {
    mocks.location.mockResolvedValue({
      locationCode: 1,
      locationName: "Jena,Thuringia,Germany",
      countryIsoCode: "DE",
      locationType: "City",
      defaultLanguageCode: "de",
    });
    const result = await getComparisonAgentText("u1", "p1", "c1");
    expect(result.markdown).toContain("- Markt: Jena · Deutsch");
  });
});
