// This test freezes server/api/dataforseo/languages.get.ts's current
// response contract exactly as it behaves today. Sub-project 5 moves this
// endpoint's query onto the service layer; this test is the gate that move
// must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeDataforseoLanguage, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("GET /api/dataforseo/languages characterization", () => {
  let handler: typeof import("#server/api/dataforseo/languages.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/dataforseo/languages.get")).default;
  });

  it("returns every cached language ordered by name, not by code", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "dfs-languages-owner" });

      // Inserted out of alphabetical order — proves the ORDER BY is on name,
      // not on insertion order or languageCode.
      await makeDataforseoLanguage({
        languageCode: "zh",
        languageName: "Zulu",
      });
      await makeDataforseoLanguage({
        languageCode: "en",
        languageName: "English",
      });
      await makeDataforseoLanguage({
        languageCode: "de",
        languageName: "German",
      });

      await mockSession(owner.id);
      const result = await callEndpoint<{
        languages: Array<{ languageCode: string; languageName: string }>;
      }>(handler);

      expect(result).toEqual({
        languages: [
          { languageCode: "en", languageName: "English" },
          { languageCode: "de", languageName: "German" },
          { languageCode: "zh", languageName: "Zulu" },
        ],
      });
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
});
