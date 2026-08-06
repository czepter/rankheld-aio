// This test freezes server/api/dataforseo/locations/countries.get.ts's
// current response contract exactly as it behaves today. Sub-project 5 moves
// this endpoint's query onto the service layer; this test is the gate that
// move must reproduce byte-for-byte.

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
  "GET /api/dataforseo/locations/countries characterization",
  () => {
    let handler: typeof import("#server/api/dataforseo/locations/countries.get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/dataforseo/locations/countries.get"))
        .default;
    });

    it("returns only Country-typed locations, ordered by name", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "dfs-countries-owner" });

        await makeDataforseoLocation({
          locationCode: 2840,
          locationName: "United States",
          countryIsoCode: "US",
          locationType: "Country",
        });
        await makeDataforseoLocation({
          locationCode: 2276,
          locationName: "Germany",
          countryIsoCode: "DE",
          locationType: "Country",
        });
        // Non-country row referencing DE — must never appear in the result.
        await makeDataforseoLocation({
          locationCode: 1002276,
          locationName: "Berlin",
          countryIsoCode: "DE",
          locationType: "City",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          countries: Array<{ locationName: string }>;
        }>(handler);

        expect(result.countries.map((c) => c.locationName)).toEqual([
          "Germany",
          "United States",
        ]);
      });
    });

    it("401s an unauthenticated request", async () => {
      await withCleanDb(async () => {
        await mockSession(null);
        await expect(callEndpoint(handler)).rejects.toMatchObject({
          statusCode: 401,
        });
      });
    });
  },
);
