import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeDaily,
  makeDailyQueryPage,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { spyOnStatements } from "#server/test/statement-spy";
import type {
  RecommendationsCountResponse,
  RecommendationsResponse,
} from "~~/shared/types/recommendations";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Handler = Parameters<typeof callEndpoint>[0];

describeIntegration("recommendations routes", () => {
  let listRoute: Handler;
  let countRoute: Handler;
  let ownerId: string;
  let projectCuid: string;

  beforeAll(async () => {
    listRoute = (
      await import("#server/api/projects/[cuid]/recommendations.get")
    ).default;
    countRoute = (
      await import("#server/api/projects/[cuid]/recommendations/count.get")
    ).default;
  });

  beforeEach(async () => {
    await truncateAll();
    ownerId = (await makeUser()).id;
    const project = await makeProject({
      userId: ownerId,
      rootUrl: "https://www.example.com/",
    });
    projectCuid = project.cuid;
    const property = await makeGscProperty({
      projectId: project.id,
      userId: ownerId,
    });
    await makeDaily({
      propertyId: property.id,
      date: "2026-12-09",
      clicks: 1,
      impressions: 50,
    });
    await makeDailyQueryPage({
      propertyId: property.id,
      date: "2026-12-09",
      query: "q",
      pageUrl: "https://www.example.com/a",
      impressions: 100,
      position: 8,
    });
    await mockSession(ownerId);

    const { computeProjectRecommendations } =
      await import("#server/services/recommendations/compute");
    await computeProjectRecommendations(
      project.id,
      new Date("2026-12-10T12:00:00Z"),
    );
  });

  it("rejects an anonymous request with 401", async () => {
    await mockSession(null);
    await expect(
      callEndpoint(listRoute, { params: { cuid: projectCuid } }),
    ).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      callEndpoint(countRoute, { params: { cuid: projectCuid } }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("answers 404 for a project of another user and for an unknown one", async () => {
    await mockSession((await makeUser()).id);
    await expect(
      callEndpoint(listRoute, { params: { cuid: projectCuid } }),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      callEndpoint(countRoute, { params: { cuid: projectCuid } }),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      callEndpoint(listRoute, { params: { cuid: "does-not-exist" } }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("returns what the job stored and counts fix rows plus open cards", async () => {
    const report = await callEndpoint<RecommendationsResponse>(listRoute, {
      params: { cuid: projectCuid },
    });
    expect(report.cards).toHaveLength(1);
    expect(report.cards[0]?.pageUrl).toBe("https://www.example.com/a");

    const { count } = await callEndpoint<RecommendationsCountResponse>(
      countRoute,
      {
        params: { cuid: projectCuid },
      },
    );
    expect(count).toBe(report.rules.fix.length + report.cards.length);
  });

  it("reads only the recommendation tables, the project and its properties", async () => {
    const spy = spyOnStatements();
    try {
      await callEndpoint(listRoute, { params: { cuid: projectCuid } });
      await callEndpoint(countRoute, { params: { cuid: projectCuid } });
    } finally {
      spy.stop();
    }

    expect(spy.statements.length).toBeGreaterThan(0);
    // project_members, team_members: the project door joins the memberships.
    const allowed =
      /^(recommendation_\w+|projects|project_members|team_members|project_gsc_properties)$/;
    for (const statement of spy.statements) {
      const tables = [
        ...statement.matchAll(/\b(?:from|join)\s+"?(\w+)"?/gi),
      ].map((match) => match[1]!);
      for (const table of tables) {
        expect(table, statement).toMatch(allowed);
      }
    }
  });
});
