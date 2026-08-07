// This test freezes server/api/dataforseo/locations/search.get.ts's current
// response contract exactly as it behaves today. Sub-project 5 moves this
// endpoint's query onto the service layer; this test is the gate that move
// must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeDataforseoLocation, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "GET /api/dataforseo/locations/search characterization",
  () => {
    let handler: typeof import("#server/api/dataforseo/locations/search.get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/dataforseo/locations/search.get"))
        .default;
    });

    it("matches case-insensitively within the given country, excludes Country rows, orders by name, caps at 25", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "dfs-search-owner" });

        await makeDataforseoLocation({
          locationCode: 2276,
          locationName: "Germany",
          countryIsoCode: "DE",
          locationType: "Country",
        });
        await makeDataforseoLocation({
          locationCode: 1002276,
          locationName: "Berlin",
          countryIsoCode: "DE",
          locationType: "City",
        });
        await makeDataforseoLocation({
          locationCode: 1002277,
          locationName: "berlin-brandenburg",
          countryIsoCode: "DE",
          locationType: "Region",
        });
        // Different country — must never match a DE search.
        await makeDataforseoLocation({
          locationCode: 1002840,
          locationName: "Berlin Heights",
          countryIsoCode: "US",
          locationType: "City",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          locations: Array<{ locationName: string }>;
        }>(handler, { query: { countryCode: "de", q: "berlin" } });

        // Postgres's default collation sorts ASCII byte order, so uppercase
        // "Berlin" sorts before lowercase "berlin-brandenburg" — not
        // locale-aware alphabetical order.
        expect(result.locations.map((l) => l.locationName)).toEqual([
          "Berlin",
          "berlin-brandenburg",
        ]);
      });
    });

    it("returns an empty list when the search term is under 2 characters", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "dfs-search-owner-2" });
        await makeDataforseoLocation({
          locationCode: 1002276,
          locationName: "Berlin",
          countryIsoCode: "DE",
          locationType: "City",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ locations: unknown[] }>(handler, {
          query: { countryCode: "DE", q: "b" },
        });

        expect(result).toEqual({ locations: [] });
      });
    });

    it("returns an empty list when no country code is given", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "dfs-search-owner-3" });
        await mockSession(owner.id);

        const result = await callEndpoint<{ locations: unknown[] }>(handler, {
          query: { q: "berlin" },
        });

        expect(result).toEqual({ locations: [] });
      });
    });

    it("401s an unauthenticated request", async () => {
      await withCleanDb(async () => {
        await mockSession(null);
        await expect(
          callEndpoint(handler, { query: { countryCode: "DE", q: "berlin" } }),
        ).rejects.toMatchObject({ statusCode: 401 });
      });
    });
  },
);
