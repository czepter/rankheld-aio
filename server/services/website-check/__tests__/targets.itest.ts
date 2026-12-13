// Keyword and place per URL (RANKH-84). TEST_DATABASE_URL only.

import { beforeEach, expect, it } from "vitest";

import * as brandRuleRepo from "#server/repositories/project-brand-rule.repo";
import {
  getPageTarget,
  listPageTargets,
  removePageTarget,
  savePageTarget,
} from "#server/services/website-check/targets";
import {
  makeDailyQueryPage,
  makeGscProperty,
  makeKeywordQuery,
  makePage,
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";

const yesterday = () =>
  new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

describeIntegration("page targets", () => {
  let userId: string;
  let project: Awaited<ReturnType<typeof makeProject>>;

  beforeEach(async () => {
    await truncateAll();
    ({ id: userId } = await makeUser());
    project = await makeProject({ userId, name: "Studio Sonnenschein" });
  });

  const page = (path: string, extra: { statusCode?: number } = {}) =>
    makePage({
      projectId: project.id,
      url: `https://example.com${path}`,
      statusCode: extra.statusCode ?? 200,
    });

  const byUrl = async (path: string) => {
    const list = await listPageTargets(userId, project.cuid);
    return list.pages.find((row) => row.url === `https://example.com${path}`)!;
  };

  it("lists pages without a target and counts them", async () => {
    await page("/");
    await page("/hochzeit");
    await page("/weg", { statusCode: 404 });

    const list = await listPageTargets(userId, project.cuid);

    expect(list.pages.map((row) => row.url)).toEqual([
      "https://example.com/",
      "https://example.com/hochzeit",
    ]);
    expect(list.pages.every((row) => row.target === null)).toBe(true);
    expect(list.counts).toEqual({ total: 2, withTarget: 0 });
    expect(list.matching).toBe(2);
  });

  it("saves, replaces and removes a target", async () => {
    const wedding = await page("/hochzeit");

    await expect(
      savePageTarget(userId, project.cuid, wedding.cuid, {
        keyword: "  Hochzeitsfotograf   Jena ",
        place: "   ",
      }),
    ).resolves.toEqual({ keyword: "Hochzeitsfotograf Jena", place: null });
    await savePageTarget(userId, project.cuid, wedding.cuid, {
      keyword: "Hochzeitsfotograf",
      place: "Jena",
    });

    expect((await byUrl("/hochzeit")).target).toEqual({
      keyword: "Hochzeitsfotograf",
      place: "Jena",
    });
    expect(
      (await listPageTargets(userId, project.cuid, { filter: "unset" })).pages,
    ).toEqual([]);
    expect(
      (await listPageTargets(userId, project.cuid, { filter: "set" })).matching,
    ).toBe(1);

    await removePageTarget(userId, project.cuid, wedding.cuid);
    expect((await byUrl("/hochzeit")).target).toBeNull();
  });

  it("rejects an empty or oversized keyword and place", async () => {
    const wedding = await page("/hochzeit");
    const save = (keyword: string, place?: string) =>
      savePageTarget(userId, project.cuid, wedding.cuid, { keyword, place });

    await expect(save("   ")).rejects.toMatchObject({ statusCode: 400 });
    await expect(save("a".repeat(121))).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(save("Foto", "a".repeat(81))).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it("finds pages by URL and takes wildcards literally", async () => {
    await page("/hochzeit");
    await page("/portrait");

    const found = await listPageTargets(userId, project.cuid, {
      search: "hoch",
    });
    expect(found.pages.map((row) => row.url)).toEqual([
      "https://example.com/hochzeit",
    ]);
    expect(
      (await listPageTargets(userId, project.cuid, { search: "%" })).pages,
    ).toEqual([]);
  });

  it("suggests the assigned tracked keyword before search queries", async () => {
    const wedding = await page("/hochzeit");
    const serp = await makeSerpKeyword({
      keyword: "Hochzeitsfotograf Jena",
      normalizedKeyword: "hochzeitsfotograf jena",
    });
    await makeTrackedKeyword({
      projectId: project.id,
      serpKeywordId: serp.id,
      keyword: "Hochzeitsfotograf Jena",
      normalizedKeyword: "hochzeitsfotograf jena",
      targetPageId: wedding.id,
    });

    expect((await byUrl("/hochzeit")).suggestion).toEqual({
      keyword: "Hochzeitsfotograf Jena",
      source: "tracked",
    });
    expect((await byUrl("/hochzeit")).target).toBeNull();
  });

  it("suggests the strongest search query that is not the brand", async () => {
    await page("/hochzeit");
    await brandRuleRepo.replaceForProject(project.id, [
      {
        effect: "brand",
        mode: "contains",
        term: "Studio Sonnenschein",
        normalizedTerm: "studio sonnenschein",
      },
    ]);
    const property = await makeGscProperty({ projectId: project.id });
    const row = (query: string, clicks: number) =>
      makeDailyQueryPage({
        propertyId: property.id,
        date: yesterday(),
        query,
        pageUrl: "https://example.com/hochzeit",
        clicks,
        impressions: clicks * 10,
      });
    await row("studio sonnenschein", 50);
    await row("hochzeitsfotos jena", 7);
    await row("fotograf trauung", 3);

    expect((await byUrl("/hochzeit")).suggestion).toEqual({
      keyword: "hochzeitsfotos jena",
      source: "search",
      clicks: 7,
      impressions: 70,
    });
  });

  it("falls back to an assigned search query", async () => {
    const wedding = await page("/hochzeit");
    await makeKeywordQuery({
      projectId: project.id,
      query: "trauung fotografieren",
      normalizedQuery: "trauung fotografieren",
      targetPageId: wedding.id,
    });

    expect((await byUrl("/hochzeit")).suggestion).toEqual({
      keyword: "trauung fotografieren",
      source: "assigned",
    });
  });

  it("keeps another user out", async () => {
    const wedding = await page("/hochzeit");
    const { id: stranger } = await makeUser();

    await expect(listPageTargets(stranger, project.cuid)).rejects.toMatchObject(
      { statusCode: 404 },
    );
    await expect(
      savePageTarget(stranger, project.cuid, wedding.cuid, { keyword: "x" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("refuses a page of another project", async () => {
    const other = await makeProject({ userId });
    const foreign = await makePage({
      projectId: other.id,
      url: "https://other.example/",
    });

    await expect(
      savePageTarget(userId, project.cuid, foreign.cuid, { keyword: "x" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("answers one page with its target, else with what is proposed", async () => {
    const hochzeit = await page("/hochzeit");
    const serp = await makeSerpKeyword({
      keyword: "hochzeitsfotograf",
      normalizedKeyword: "hochzeitsfotograf",
    });
    await makeTrackedKeyword({
      projectId: project.id,
      serpKeywordId: serp.id,
      keyword: "hochzeitsfotograf",
      normalizedKeyword: "hochzeitsfotograf",
      targetPageId: hochzeit.id,
    });

    await expect(
      getPageTarget(userId, project.cuid, hochzeit.cuid),
    ).resolves.toEqual({
      target: null,
      suggestion: { keyword: "hochzeitsfotograf", source: "tracked" },
    });

    await savePageTarget(userId, project.cuid, hochzeit.cuid, {
      keyword: "Hochzeitsfotograf",
    });
    await expect(
      getPageTarget(userId, project.cuid, hochzeit.cuid),
    ).resolves.toEqual({
      target: { keyword: "Hochzeitsfotograf", place: null },
      suggestion: null,
    });
  });
});
