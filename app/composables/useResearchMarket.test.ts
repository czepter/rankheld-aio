import { afterEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";

import { useResearchMarket } from "./useResearchMarket";

afterEach(() => vi.unstubAllGlobals());

function setup(projectLocation: number) {
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith("/serp-defaults")) {
      return {
        defaultSerpLocationCode: projectLocation,
        defaultSerpLanguageCode: "de",
      };
    }
    if (url === "/api/dataforseo/locations/countries") {
      return {
        countries: [{ locationCode: 2276, countryIsoCode: "DE" }],
      };
    }
    return { location: { locationName: "Jena,Thuringia,Germany" } };
  });
  vi.stubGlobal("$fetch", fetch);
  vi.stubGlobal("useI18n", () => ({ locale: ref("de") }));
  vi.stubGlobal("useRequestHeaders", () => ({}));
  vi.stubGlobal(
    "useAsyncData",
    (_key: string, handler: () => Promise<unknown>) => {
      const data = ref<unknown>(null);
      void handler().then((value) => (data.value = value));
      return { data };
    },
  );
  return { market: useResearchMarket("p1"), fetch };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("useResearchMarket", () => {
  it("names a city market instead of showing its code", async () => {
    const { market, fetch } = setup(1004988);
    await settle();
    void market.label.value;
    await settle();

    expect(market.label.value).toBe("Jena · Deutsch");
    expect(fetch).toHaveBeenCalledWith("/api/dataforseo/locations/1004988");
  });

  it("asks for no name when the market is a country", async () => {
    const { market, fetch } = setup(2276);
    await settle();

    expect(market.label.value).toBe("Deutschland · Deutsch");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
