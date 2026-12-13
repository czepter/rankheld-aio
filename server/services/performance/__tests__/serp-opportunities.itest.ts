// The SERP side of Striking Distance against a real Postgres: the tracked
// keywords of the "SERP-Keywords" tab (band 4 to 20 on the better device,
// paused and foreign trackings out), the join of a Search Console query to its
// tracked keyword, and the panel reads.
import { expect, it } from "vitest";

import { ServiceError } from "#server/services/errors";
import {
  getProjectSerpOpportunities,
  getSerpOpportunityDetail,
} from "#server/services/performance/serp-opportunities";
import { getProjectStrikingDistance } from "#server/services/performance/striking-distance";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  FIXED_NOW,
  makeDaily,
  makeDailyQuery,
  makeDailyQueryPage,
  makeGscProperty,
  makeKeywordSearchVolume,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeTrackedKeywordGroup,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const DOMAIN = "site.example.com";

/** `YYYY-MM-DD`, `ago` days before the real clock: the listing reads the last 90 days of it. */
const day = (ago: number) =>
  new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

type Device = "desktop" | "mobile";

/**
 * A tracked keyword on one device with its measured days: `ranks[0]` is today,
 * `ranks[1]` yesterday, a null rank is a measured day the site did not rank.
 */
const track = async (
  projectId: number,
  keyword: string,
  device: Device,
  ranks: (number | null)[],
  extra: {
    url?: string;
    volume?: number;
    active?: boolean;
    locationCode?: number;
    groupId?: number;
    cuid?: string;
    /** The unit another project already tracks. */
    unit?: { id: number };
  } = {},
) => {
  const normalized = keyword.trim().toLowerCase();
  const locationCode = extra.locationCode ?? 2276;
  const unit =
    extra.unit ??
    (await makeSerpKeyword({
      keyword,
      normalizedKeyword: normalized,
      device,
      locationCode,
    }));
  await makeTrackedKeyword({
    projectId,
    serpKeywordId: unit.id,
    keyword,
    normalizedKeyword: normalized,
    active: extra.active ?? true,
    groupId: extra.groupId ?? null,
    fetchFrequency: "high",
    ...(extra.cuid ? { cuid: extra.cuid } : {}),
  });
  if (extra.volume !== undefined) {
    await makeKeywordSearchVolume({
      normalizedKeyword: normalized,
      locationCode,
      searchVolume: extra.volume,
    });
  }
  for (const [index, rank] of ranks.entries()) {
    await makeSerpRanking({
      serpKeywordId: unit.id,
      date: day(index),
      items:
        rank === null
          ? [
              {
                rank: 1,
                url: "https://other.test/",
                domain: "other.test",
                title: "o",
              },
            ]
          : [
              {
                rank,
                url: `https://${DOMAIN}${extra.url ?? "/a/"}`,
                domain: DOMAIN,
                title: "t",
              },
            ],
      fetchedAt: new Date(Date.now() - index * 86_400_000),
    });
  }
  return unit;
};

describeIntegration("Striking Distance with SERP data", () => {
  const seed = async (suffix: string) => {
    const owner = await makeUser({ id: `serp-opp-${suffix}` });
    const project = await makeProject({
      userId: owner.id,
      cuid: `serp-opp-project-${suffix}`,
      rootUrl: `https://${DOMAIN}`,
    });
    return { owner, project };
  };

  it("lists tracked keywords on position 4 to 20 of the better device, with their devices, volume and URL", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("band");

      await track(project.id, "Alpha", "desktop", [5, 7, 7], {
        volume: 2400,
        url: "/preise/",
      });
      await track(project.id, "alpha", "mobile", [9, 9], { volume: 2400 });
      await track(project.id, "beta", "desktop", [12], { volume: 800 });
      // Desktop is out of the band, mobile is in: the better device counts.
      await track(project.id, "gamma", "desktop", [30], { volume: 100 });
      await track(project.id, "gamma", "mobile", [4], { volume: 100 });
      await track(project.id, "top three", "desktop", [2], { volume: 9000 });
      await track(project.id, "far away", "desktop", [40], { volume: 9000 });
      await track(project.id, "paused", "desktop", [6], { active: false });
      await track(project.id, "never ranks", "desktop", [null]);

      const response = await getProjectSerpOpportunities(
        owner.id,
        project.cuid,
      );

      expect(response.rows.map((row) => row.keyword).sort()).toEqual([
        "Alpha",
        "beta",
        "gamma",
      ]);
      expect(response.totalMatches).toBe(3);
      // Six active keywords in five markets... alpha, beta, gamma, top three, far away, never ranks.
      expect(response.trackedTotal).toBe(6);

      const alpha = response.rows.find((row) => row.keyword === "Alpha")!;
      expect(alpha).toMatchObject({
        bestPosition: 5,
        searchVolume: 2400,
        desktop: { position: 5, previousPosition: 7, change: 2 },
        mobile: { position: 9 },
        rankingUrl: `https://${DOMAIN}/preise/`,
        locationCode: 2276,
      });
      // Desktop is the better device: its three measured days, oldest first.
      expect(alpha.trend).toEqual([7, 7, 5]);

      const gamma = response.rows.find((row) => row.keyword === "gamma")!;
      expect(gamma.bestPosition).toBe(4);
      expect(gamma.mobile?.position).toBe(4);
      expect(response.lastMeasuredAt).not.toBeNull();
    });
  });

  it("scores with the search volume as demand and ranks the stronger keyword first", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("score");
      await track(project.id, "strong", "desktop", [5], { volume: 5000 });
      await track(project.id, "weak", "desktop", [19], { volume: 50 });

      const { rows, weights, valueBasis } = await getProjectSerpOpportunities(
        owner.id,
        project.cuid,
      );

      expect(rows.map((row) => row.keyword)).toEqual(["strong", "weak"]);
      expect(rows[0]!.score).toBeGreaterThan(rows[1]!.score);
      expect(rows[0]!.demand).toMatchObject({ raw: 5000, weight: 0.7 });
      expect(weights).toEqual({ demand: 0.7, value: 0, reach: 0.3 });
      expect(valueBasis).toBeNull();
      expect(rows[0]!.valueMissingReason).toBe("analytics_not_connected");
    });
  });

  it("filters by device, market and group, and pages the first 100 in the chosen order", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("filter");
      const group = await makeTrackedKeywordGroup({
        projectId: project.id,
        name: "Marke",
      });
      await track(project.id, "one", "desktop", [6], { volume: 100 });
      await track(project.id, "two", "mobile", [7], {
        volume: 300,
        groupId: group.id,
      });
      await track(project.id, "three", "desktop", [8], {
        volume: 200,
        locationCode: 2840,
      });

      const all = await getProjectSerpOpportunities(owner.id, project.cuid, {
        sort: "volume",
      });
      expect(all.rows.map((row) => row.keyword)).toEqual([
        "two",
        "three",
        "one",
      ]);
      expect(all.locations.map((entry) => entry.code)).toEqual([2276, 2840]);
      expect(all.groups).toEqual([{ id: expect.any(String), name: "Marke" }]);

      const mobile = await getProjectSerpOpportunities(owner.id, project.cuid, {
        device: "mobile",
      });
      expect(mobile.rows.map((row) => row.keyword)).toEqual(["two"]);

      const market = await getProjectSerpOpportunities(owner.id, project.cuid, {
        location: 2840,
      });
      expect(market.rows.map((row) => row.keyword)).toEqual(["three"]);

      const grouped = await getProjectSerpOpportunities(
        owner.id,
        project.cuid,
        {
          group: all.groups[0]!.id,
        },
      );
      expect(grouped.rows.map((row) => row.keyword)).toEqual(["two"]);

      const paged = await getProjectSerpOpportunities(owner.id, project.cuid, {
        sort: "position",
        limit: 1,
        offset: 1,
      });
      expect(paged.rows.map((row) => row.keyword)).toEqual(["two"]);
      expect(paged.totalMatches).toBe(3);
    });
  });

  it("answers an empty list for a project that tracks nothing, and never shows another project's keywords", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("own");
      const other = await seed("foreign");
      await track(other.project.id, "foreign keyword", "desktop", [6], {
        volume: 100,
      });

      const response = await getProjectSerpOpportunities(
        owner.id,
        project.cuid,
      );

      expect(response).toMatchObject({
        rows: [],
        totalMatches: 0,
        trackedTotal: 0,
        lastMeasuredAt: null,
      });
    });
  });

  it("refuses a project the user does not own with a 404", async () => {
    await withCleanDb(async () => {
      const { project } = await seed("owned");
      const stranger = await makeUser({ id: "serp-opp-stranger" });

      await expect(
        getProjectSerpOpportunities(stranger.id, project.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        getSerpOpportunityDetail(stranger.id, project.cuid, "alpha", undefined),
      ).rejects.toBeInstanceOf(ServiceError);
    });
  });

  it("reads the SERP positions of a keyword per device and the Search Console pages of the same text", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("detail");
      await track(project.id, "Alpha", "desktop", [5, 6, null]);
      await track(project.id, "alpha", "mobile", [9]);
      const property = await makeGscProperty({
        projectId: project.id,
        userId: owner.id,
        propertyUrl: `sc-domain:${DOMAIN}`,
      });
      await makeDailyQueryPage({
        propertyId: property.id,
        date: day(2),
        query: "alpha",
        pageUrl: `https://${DOMAIN}/preise/`,
        impressions: 120,
        clicks: 4,
        position: 7.5,
      });

      const detail = await getSerpOpportunityDetail(
        owner.id,
        project.cuid,
        "Alpha",
        undefined,
      );

      expect(detail.serpPositions.desktop).toEqual([
        { date: day(2), position: null },
        { date: day(1), position: 6 },
        { date: day(0), position: 5 },
      ]);
      expect(detail.serpPositions.mobile).toEqual([
        { date: day(0), position: 9 },
      ]);
      expect(detail.gsc).toMatchObject({
        hasProperty: true,
        pages: [
          {
            url: `https://${DOMAIN}/preise/`,
            impressions: 120,
            clicks: 4,
            position: 7.5,
          },
        ],
      });

      const elsewhere = await getSerpOpportunityDetail(
        owner.id,
        project.cuid,
        "Alpha",
        { locationCode: 2840, languageCode: "de" },
      );
      expect(elsewhere.serpPositions).toEqual({ desktop: null, mobile: null });
    });
  });

  it("matches a Search Console query to its tracked keyword on the list, the device and the SERP position", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("join");
      const property = await makeGscProperty({
        projectId: project.id,
        userId: owner.id,
        propertyUrl: `sc-domain:${DOMAIN}`,
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-28",
        impressions: 1,
      });
      for (const query of ["tracked query", "untracked query"]) {
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-10",
          query,
          position: 9,
          impressions: 400,
          clicks: 0,
          ctr: 0,
        });
      }
      await track(project.id, "Tracked  Query", "desktop", [6, 8], {
        volume: 700,
      });
      await track(project.id, "tracked query", "mobile", [null]);

      const { rows } = await getProjectStrikingDistance(
        owner.id,
        project.cuid,
        {
          country: "all",
          compare: "previous",
          startDate: "2026-07-01",
          endDate: "2026-07-28",
        },
        FIXED_NOW,
      );

      const tracked = rows.find((row) => row.query === "tracked query")!;
      expect(tracked.serp).toMatchObject({
        desktop: {
          position: 6,
          previousPosition: 8,
          change: 2,
          pending: false,
        },
        mobile: { position: null },
        searchVolume: 700,
      });
      expect(
        rows.find((row) => row.query === "untracked query")!.serp,
      ).toBeNull();
    });
  });
});

describeIntegration(
  "tracked-keyword.repo listActiveUnitsByNormalizedKeyword",
  () => {
    it("returns the active trackings of one text of one project, newest first, with device and market", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "units-owner" });
        const project = await makeProject({ userId: user.id });
        const other = await makeProject({ userId: user.id });
        const shared = await track(project.id, "Foto", "desktop", [], {
          cuid: "tk-desktop",
        });
        await track(project.id, "foto", "mobile", [], {
          cuid: "tk-mobile",
          locationCode: 2840,
        });
        await track(project.id, "foto", "desktop", [], {
          active: false,
          locationCode: 2840,
        });
        await track(other.id, "foto", "desktop", [], {
          cuid: "tk-other",
          unit: shared,
        });

        const rows =
          await trackedKeywordRepo.listActiveUnitsByNormalizedKeyword(
            project.id,
            "foto",
          );

        expect(rows.map((row) => row.id).sort()).toEqual([
          "tk-desktop",
          "tk-mobile",
        ]);
        expect(rows.find((row) => row.id === "tk-mobile")).toMatchObject({
          device: "mobile",
          locationCode: 2840,
          languageCode: "de",
        });
        expect(
          await trackedKeywordRepo.listActiveUnitsByNormalizedKeyword(
            project.id,
            "unknown",
          ),
        ).toEqual([]);
      });
    });
  },
);
