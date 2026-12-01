import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makePage,
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { ProjectSearchResponse } from "~~/shared/types/project-search";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

/** A tracked keyword with a unit of its own, shared units reused by text. */
async function track(
  projectId: number,
  keyword: string,
  options: { cuid: string; device?: string; active?: boolean },
) {
  const unit = await makeSerpKeyword({
    keyword,
    normalizedKeyword: `${keyword} ${options.cuid}`.toLowerCase(),
    device: options.device ?? "desktop",
  });
  await makeTrackedKeyword({
    projectId,
    serpKeywordId: unit.id,
    keyword,
    normalizedKeyword: unit.normalizedKeyword,
    cuid: options.cuid,
    active: options.active ?? true,
  });
}

async function twoUsers() {
  const a = await makeUser({ id: "search-a" });
  const b = await makeUser({ id: "search-b" });
  const projectA = await makeProject({
    userId: a.id,
    cuid: "search-project-a",
  });
  const projectB = await makeProject({
    userId: b.id,
    cuid: "search-project-b",
  });
  /* A second project of A: a search stays inside one project. */
  const otherOfA = await makeProject({
    userId: a.id,
    cuid: "search-project-a2",
  });

  await track(projectA.id, "rank tracker", { cuid: "search-kw-a" });
  await track(projectB.id, "rank tracker of b", { cuid: "search-kw-b" });
  await track(otherOfA.id, "rank tracker elsewhere", { cuid: "search-kw-a2" });
  await makePage({
    projectId: projectA.id,
    cuid: "search-page-a",
    url: "https://a.example/rank-tracker",
  });
  await makePage({
    projectId: projectB.id,
    cuid: "search-page-b",
    url: "https://b.example/rank-tracker",
  });

  return { a, b, projectA };
}

describeIntegration("GET /api/projects/[cuid]/search", () => {
  let handler: typeof import("#server/api/projects/[cuid]/search.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/search.get")).default;
  });

  const search = (q: string, cuid = "search-project-a") =>
    callEndpoint(handler, {
      params: { cuid },
      query: { q },
    }) as unknown as Promise<ProjectSearchResponse>;

  it("returns only the project's own keywords and pages, by cuid", async () => {
    await withCleanDb(async () => {
      const { a } = await twoUsers();
      await mockSession(a.id);

      expect(await search("rank")).toEqual({
        keywords: [
          {
            id: "search-kw-a",
            keyword: "rank tracker",
            device: "desktop",
            languageCode: "de",
            locationCode: 2276,
            active: true,
          },
        ],
        keywordsMore: false,
        pages: [{ id: "search-page-a", url: "https://a.example/rank-tracker" }],
        pagesMore: false,
      });
    });
  });

  it("answers 401 without a session", async () => {
    await withCleanDb(async () => {
      await twoUsers();
      await mockSession(null);
      await expect(search("rank")).rejects.toMatchObject({ statusCode: 401 });
    });
  });

  it("answers 404 for a foreign and an unknown project, also with a bad term", async () => {
    await withCleanDb(async () => {
      const { b } = await twoUsers();
      await mockSession(b.id);
      for (const cuid of ["search-project-a", "search-unknown"]) {
        for (const q of ["rank", "r"]) {
          await expect(search(q, cuid), `${cuid} ${q}`).rejects.toMatchObject({
            statusCode: 404,
          });
        }
      }
    });
  });

  it("accepts one term of 2 to 100 characters", async () => {
    await withCleanDb(async () => {
      const { a } = await twoUsers();
      await mockSession(a.id);

      await expect(search("ra")).resolves.toBeDefined();
      await expect(search("a".repeat(100))).resolves.toMatchObject({
        keywords: [],
        pages: [],
      });
      for (const q of ["r", "a".repeat(101), "  a  ", "ra\u0000"]) {
        await expect(search(q), q).rejects.toMatchObject({ statusCode: 400 });
      }
      await expect(
        callEndpoint(handler, { params: { cuid: "search-project-a" } }),
      ).rejects.toMatchObject({ statusCode: 400 });
      /* ?q=ra&q=nk */
      await expect(
        callEndpoint(handler, {
          params: { cuid: "search-project-a" },
          query: [
            ["q", "ra"],
            ["q", "nk"],
          ] as unknown as Record<string, string>,
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("reads %, _ and \\ as characters", async () => {
    await withCleanDb(async () => {
      const { a, projectA } = await twoUsers();
      await track(projectA.id, "100% wool", { cuid: "search-kw-percent" });
      await track(projectA.id, "snake_case", { cuid: "search-kw-underscore" });
      await track(projectA.id, "back\\slash", { cuid: "search-kw-backslash" });
      await mockSession(a.id);

      const ids = async (q: string) =>
        (await search(q)).keywords.map((keyword) => keyword.id);

      expect(await ids("0%")).toEqual(["search-kw-percent"]);
      expect(await ids("%%")).toEqual([]);
      expect(await ids("e_c")).toEqual(["search-kw-underscore"]);
      /* As a wildcard "_" would match "rank tracker". */
      expect(await ids("r_nk")).toEqual([]);
      expect(await ids("k\\s")).toEqual(["search-kw-backslash"]);
    });
  });

  it("lists five per group, says when there are more and includes paused keywords", async () => {
    await withCleanDb(async () => {
      const { a, projectA } = await twoUsers();
      for (const number of [1, 2, 3, 4, 5]) {
        await track(projectA.id, `limit ${number}`, {
          cuid: `search-limit-${number}`,
          active: number !== 1,
        });
        await makePage({
          projectId: projectA.id,
          cuid: `search-limit-page-${number}`,
          url: `https://a.example/limit/${"x".repeat(number)}`,
        });
      }
      await mockSession(a.id);

      const five = await search("limit");
      expect(five.keywords.map((keyword) => keyword.keyword)).toEqual([
        "limit 1",
        "limit 2",
        "limit 3",
        "limit 4",
        "limit 5",
      ]);
      expect(five.keywords[0]!.active).toBe(false);
      expect(five.keywordsMore).toBe(false);
      expect(five.pagesMore).toBe(false);

      await track(projectA.id, "limit 6", { cuid: "search-limit-6" });
      await makePage({
        projectId: projectA.id,
        cuid: "search-limit-page-0",
        url: "https://a.example/limit",
      });

      const six = await search("LIMIT");
      expect(six.keywords).toHaveLength(5);
      expect(six.keywordsMore).toBe(true);
      expect(six.pages).toHaveLength(5);
      expect(six.pagesMore).toBe(true);
      /* Shortest URL first. */
      expect(six.pages[0]!.id).toBe("search-limit-page-0");
    });
  });
});
