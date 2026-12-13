import { beforeAll, expect, it, vi } from "vitest";

import type {
  GoogleBusinessNameResponse,
  SerpBlockOverview,
} from "~~/shared/types/serp-blocks";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const entry = (type: string, rank: number, extra: object) => ({
  type,
  rank,
  domain: null,
  url: null,
  title: null,
  blockRankAbsolute: rank,
  rating: null,
  phone: null,
  cid: null,
  ...extra,
});

const WINDOW = { startDate: "2026-07-01", endDate: "2026-07-31" };

describeIntegration("SERP block presence", () => {
  let blocks: typeof import("#server/api/projects/[cuid]/serp-blocks.get").default;
  let getName: typeof import("#server/api/projects/[cuid]/google-business-name.get").default;
  let putName: typeof import("#server/api/projects/[cuid]/google-business-name.put").default;

  beforeAll(async () => {
    blocks = (await import("#server/api/projects/[cuid]/serp-blocks.get"))
      .default;
    getName = (
      await import("#server/api/projects/[cuid]/google-business-name.get")
    ).default;
    putName = (
      await import("#server/api/projects/[cuid]/google-business-name.put")
    ).default;
  });

  it("counts the blocks we are in, and the local pack once it has a name", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "blocks-owner" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "blocks-project",
        rootUrl: "https://www.acme.de",
      });
      const keyword = await makeSerpKeyword({
        keyword: "acme",
        normalizedKeyword: "acme",
      });
      const tracked = await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: keyword.id,
        keyword: "acme",
        normalizedKeyword: "acme",
      });
      await makeSerpRanking({
        serpKeywordId: keyword.id,
        date: new Date().toISOString().slice(0, 10),
        items: [],
        features: ["images", "local_pack", "ai_overview"],
        featureItems: [
          entry("images", 3, { url: "https://acme.de/bild" }),
          entry("local_pack", 1, {
            domain: "www.google.com",
            title: "Acme Studio | Jena",
          }),
          entry("compare_sites", 2, {
            domain: "acme.de",
            title: "Acme Studio | Jena",
          }),
        ],
      });
      await mockSession(owner.id);
      const params = { cuid: project.cuid };

      const before = await callEndpoint<SerpBlockOverview>(blocks, {
        method: "GET",
        params,
      });
      expect(before.needsBusinessName).toBe(true);
      expect(before.keywords).toEqual([
        {
          id: tracked.cuid,
          states: {
            ai_overview: "unknown",
            local_pack: "unknown",
            images: "in",
            compare_sites: "in",
            video: "none",
            people_also_ask: "none",
          },
        },
      ]);

      expect(
        await callEndpoint<GoogleBusinessNameResponse>(getName, {
          method: "GET",
          params,
          query: { details: "1" },
        }),
      ).toEqual({ name: null, suggestion: "Acme Studio | Jena" });
      await callEndpoint(putName, {
        method: "PUT",
        params,
        body: { name: "  Acme Studio " },
      });

      const after = await callEndpoint<SerpBlockOverview>(blocks, {
        method: "GET",
        params,
      });
      expect(after.needsBusinessName).toBe(false);
      expect(
        after.blocks.find((row) => row.block === "local_pack"),
      ).toMatchObject({ shown: 1, own: 1, unknown: 0 });
    });
  });

  it("answers another user's project like a missing one", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "blocks-victim" });
      const other = await makeUser({ id: "blocks-other" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "blocks-foreign",
      });
      await mockSession(other.id);
      const params = { cuid: project.cuid };

      for (const call of [
        () => callEndpoint(blocks, { method: "GET", params, query: WINDOW }),
        () => callEndpoint(getName, { method: "GET", params }),
        () =>
          callEndpoint(putName, {
            method: "PUT",
            params,
            body: { name: "x" },
          }),
      ]) {
        await expect(call()).rejects.toMatchObject({ statusCode: 404 });
      }
    });
  });
});
