// This test freezes server/api/dataforseo/locations/[code].get.ts's current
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
  "GET /api/dataforseo/locations/:code characterization",
  () => {
    let handler: typeof import("#server/api/dataforseo/locations/[code].get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/dataforseo/locations/[code].get"))
        .default;
    });

    it("returns the matching location's dto shape", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "dfs-location-owner" });
        await makeDataforseoLocation({
          locationCode: 2276,
          locationName: "Germany",
          countryIsoCode: "DE",
          locationType: "Country",
          defaultLanguageCode: "de",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ location: unknown }>(handler, {
          params: { code: "2276" },
        });

        expect(result).toEqual({
          location: {
            locationCode: 2276,
            locationName: "Germany",
            countryIsoCode: "DE",
            locationType: "Country",
            defaultLanguageCode: "de",
          },
        });
      });
    });

    it("returns { location: null } for a code with no match", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "dfs-location-owner-2" });
        await mockSession(owner.id);

        const result = await callEndpoint<{ location: unknown }>(handler, {
          params: { code: "999999" },
        });

        expect(result).toEqual({ location: null });
      });
    });

    it("400s on a non-integer code", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "dfs-location-owner-3" });
        await mockSession(owner.id);

        await expect(
          callEndpoint(handler, { params: { code: "not-a-number" } }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("401s an unauthenticated request", async () => {
      await withCleanDb(async () => {
        await mockSession(null);
        await expect(
          callEndpoint(handler, { params: { code: "2276" } }),
        ).rejects.toMatchObject({ statusCode: 401 });
      });
    });
  },
);
