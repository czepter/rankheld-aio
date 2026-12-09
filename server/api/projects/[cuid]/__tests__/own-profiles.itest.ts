import { beforeAll, expect, it, vi } from "vitest";

import type { OwnProfilesResponse } from "~~/shared/types/own-profiles";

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

describeIntegration("GET/PUT /api/projects/:cuid/own-profiles", () => {
  let getHandler: typeof import("#server/api/projects/[cuid]/own-profiles.get").default;
  let putHandler: typeof import("#server/api/projects/[cuid]/own-profiles.put").default;

  beforeAll(async () => {
    getHandler = (await import("#server/api/projects/[cuid]/own-profiles.get"))
      .default;
    putHandler = (await import("#server/api/projects/[cuid]/own-profiles.put"))
      .default;
  });

  it("starts empty, stores the normalised list and reads it back", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "own-profiles-owner" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "own-profiles-project",
        rootUrl: "https://www.acme.de",
      });

      await mockSession(owner.id);
      expect(
        await callEndpoint(getHandler, {
          method: "GET",
          params: { cuid: project.cuid },
          query: { details: "1" },
        }),
      ).toEqual({ urls: [], stats: [], suggestions: [] });
      // Without details only the saved list comes back.
      expect(
        await callEndpoint(getHandler, {
          method: "GET",
          params: { cuid: project.cuid },
        }),
      ).toEqual({ urls: [] });

      const saved = await callEndpoint<{ urls: string[] }>(putHandler, {
        method: "PUT",
        params: { cuid: project.cuid },
        body: {
          urls: [
            "https://www.instagram.com/50mmfreunde/?hl=de",
            "instagram.com/50mmfreunde",
            "https://instagram.com",
            "https://shop.acme.de/profile",
            "m.facebook.com/brand/",
          ],
        },
      });
      expect(saved).toEqual({
        urls: ["instagram.com/50mmfreunde", "facebook.com/brand"],
      });

      expect(
        await callEndpoint(getHandler, {
          method: "GET",
          params: { cuid: project.cuid },
        }),
      ).toMatchObject(saved);

      // PUT replaces, an empty list clears.
      expect(
        await callEndpoint(putHandler, {
          method: "PUT",
          params: { cuid: project.cuid },
          body: { urls: [] },
        }),
      ).toEqual({ urls: [] });
    });
  });

  it("rejects a malformed body with 400", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "own-profiles-400" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "own-profiles-project-400",
      });
      await mockSession(owner.id);
      await expect(
        callEndpoint(putHandler, {
          method: "PUT",
          params: { cuid: project.cuid },
          body: { urls: "instagram.com/x" },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("returns 401 when unauthenticated", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "own-profiles-401" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "own-profiles-project-401",
      });
      await mockSession(null);
      await expect(
        callEndpoint(getHandler, {
          method: "GET",
          params: { cuid: project.cuid },
        }),
      ).rejects.toMatchObject({ statusCode: 401 });
    });
  });

  it("returns 404 for another user's project and writes nothing", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "own-profiles-owner-2" });
      const other = await makeUser({ id: "own-profiles-intruder" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "own-profiles-project-guarded",
      });

      await mockSession(other.id);
      await expect(
        callEndpoint(putHandler, {
          method: "PUT",
          params: { cuid: project.cuid },
          body: { urls: ["instagram.com/x"] },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        callEndpoint(getHandler, {
          method: "GET",
          params: { cuid: project.cuid },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });

      await mockSession(owner.id);
      expect(
        await callEndpoint(getHandler, {
          method: "GET",
          params: { cuid: project.cuid },
        }),
      ).toMatchObject({ urls: [] });
    });
  });

  it("reports stats per saved profile and suggests unsaved brand profiles", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "own-profiles-suggest" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "own-profiles-project-suggest",
        name: "50mm Freunde",
        rootUrl: "https://www.50mm-freunde.de",
      });
      const today = new Date().toISOString().slice(0, 10);
      const track = async (
        keyword: string,
        items: Array<{ rank: number; url: string; title: string }>,
        active = true,
      ) => {
        const unit = await makeSerpKeyword({
          keyword,
          normalizedKeyword: keyword,
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword,
          normalizedKeyword: keyword,
          active,
        });
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: today,
          items: items.map((i) => ({
            ...i,
            domain: new URL(i.url).hostname.replace(/^www\./, ""),
          })),
        });
      };

      await track("fotos", [
        { rank: 2, url: "https://www.instagram.com/50mmfreunde/", title: "x" },
        {
          rank: 4,
          url: "https://www.pinterest.de/50mmfreunde/",
          title: "Pins",
        },
        {
          rank: 6,
          url: "https://www.facebook.com/p123",
          title: "50mm freunde Bilder",
        },
        {
          rank: 7,
          url: "https://www.instagram.com/p/abc/",
          title: "50mm freunde",
        },
        {
          rank: 9,
          url: "https://www.50mm-freunde.de/blog",
          title: "50mm freunde",
        },
      ]);
      await track("kameras", [
        {
          rank: 5,
          url: "https://www.instagram.com/50mmfreunde/reel/1",
          title: "x",
        },
        {
          rank: 3,
          url: "https://www.pinterest.de/50mmfreunde/boards",
          title: "Pins",
        },
      ]);
      await track(
        "paused",
        [
          {
            rank: 1,
            url: "https://www.pinterest.de/50mmfreunde2/",
            title: "50mm freunde",
          },
        ],
        false,
      );

      await mockSession(owner.id);
      await callEndpoint(putHandler, {
        method: "PUT",
        params: { cuid: project.cuid },
        body: { urls: ["instagram.com/50mmfreunde", "tiktok.com/@nobody"] },
      });

      const result = await callEndpoint<OwnProfilesResponse>(getHandler, {
        method: "GET",
        params: { cuid: project.cuid },
        query: { details: "1" },
      });
      expect(result.stats).toEqual([
        { url: "instagram.com/50mmfreunde", serpCount: 2, bestRank: 2 },
        { url: "tiktok.com/@nobody", serpCount: 0, bestRank: null },
      ]);
      expect(result.suggestions).toEqual([
        {
          url: "pinterest.de/50mmfreunde",
          label: "Pinterest",
          serpCount: 2,
          bestRank: 3,
          matchedIn: "address",
          matchedText: "50mmfreunde",
        },
        {
          url: "facebook.com/p123",
          label: "Facebook",
          serpCount: 1,
          bestRank: 6,
          matchedIn: "title",
          matchedText: "50mm freunde",
        },
      ]);
    });
  });
});
