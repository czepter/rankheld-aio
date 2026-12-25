import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import { projects, user as users } from "#server/db/schema.postgres";
import type { RankingSummaryProps } from "#server/emails/templates/rankingSummary";
import {
  loadFirstThisWeek,
  runRankingSummaryForProject,
} from "#server/services/notifications/ranking-summary";
import { computeProjectRecommendations } from "#server/services/recommendations/compute";
import {
  makeDaily,
  makeDailyQueryPage,
  makeGscProperty,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { McpRequestAuth } from "#server/utils/mcp/auth";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { eq } from "drizzle-orm";

const NOW = new Date("2026-12-10T12:00:00.000Z");
const PAGE = "https://meinshop.de/schuhe";

async function seed(withCandidate: boolean) {
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: "https://meinshop.de/",
  });
  const property = await makeGscProperty({
    projectId: project.id,
    userId: owner.id,
  });
  await makeDaily({
    propertyId: property.id,
    date: "2026-12-09",
    clicks: 3,
    impressions: 90,
  });
  if (withCandidate) {
    await makeDailyQueryPage({
      propertyId: property.id,
      date: "2026-12-09",
      query: "laufschuhe damen",
      pageUrl: PAGE,
      impressions: 400,
      position: 9,
    });
  }

  // A tracked keyword measured in the reported week (30 Nov – 6 Dec) and the one before.
  const unit = await makeSerpKeyword({
    keyword: "laufschuhe",
    normalizedKeyword: "laufschuhe",
  });
  const item = (rank: number) => ({
    rank,
    url: PAGE,
    domain: "meinshop.de",
    title: "Schuhe",
  });
  await makeSerpRanking({
    serpKeywordId: unit.id,
    date: "2026-11-26",
    items: [item(9)],
  });
  await makeSerpRanking({
    serpKeywordId: unit.id,
    date: "2026-12-03",
    items: [item(6)],
  });
  await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword: "laufschuhe",
    normalizedKeyword: "laufschuhe",
  });

  await computeProjectRecommendations(project.id, NOW);

  const [context] = await db
    .select({
      projectId: projects.id,
      projectCuid: projects.cuid,
      projectName: projects.name,
      rootUrl: projects.rootUrl,
      ownerEmail: users.email,
      mailsEnabled: projects.mailsEnabled,
      weeklyReportEnabled: projects.weeklyReportEnabled,
      ownerName: users.name,
      ownerLocale: users.locale,
    })
    .from(projects)
    .innerJoin(users, eq(users.id, projects.userId))
    .where(eq(projects.id, project.id));

  return {
    owner,
    project,
    context: context! as Parameters<typeof loadFirstThisWeek>[0],
  };
}

async function sentProps(context: Parameters<typeof loadFirstThisWeek>[0]) {
  const send = vi.fn(async (_email: { props: unknown }) => undefined);
  const result = await runRankingSummaryForProject(context, {
    today: "2026-12-10",
    baseUrl: "https://aio.example.com",
    reserve: async () => true,
    release: async () => undefined,
    send: send as never,
  });
  return {
    result,
    props: send.mock.calls[0]?.[0].props as RankingSummaryProps | undefined,
  };
}

describeIntegration("weekly summary: first this week", () => {
  it("adds the stored top cards to the mail", async () => {
    await withCleanDb(async () => {
      const { context } = await seed(true);

      const { result, props } = await sentProps(context);

      expect(result).toEqual({ status: "sent" });
      expect(props?.firstThisWeek).toMatchObject({
        cards: [{ url: PAGE, step: expect.any(String) }],
        link: expect.stringMatching(/\/project\/.+\/recommendations$/),
      });
    });
  });

  it("links to Maßnahmen in the mail's language (RANKH-149)", async () => {
    await withCleanDb(async () => {
      const { context } = await seed(true);

      const de = await sentProps({ ...context, ownerLocale: "de" });
      const en = await sentProps({ ...context, ownerLocale: "en" });

      const path = `/project/${context.projectCuid}/recommendations`;
      expect(de.props?.firstThisWeek?.link).toBe(
        `https://aio.example.com${path}`,
      );
      expect(en.props?.firstThisWeek?.link).toBe(
        `https://aio.example.com/en${path}`,
      );
    });
  });

  it("leaves the section out when Maßnahmen has nothing", async () => {
    await withCleanDb(async () => {
      const { context } = await seed(false);

      const { result, props } = await sentProps(context);

      expect(result).toEqual({ status: "sent" });
      expect(props?.firstThisWeek).toBeNull();
      await expect(
        loadFirstThisWeek(context, "https://aio.example.com", "de"),
      ).resolves.toBeNull();
    });
  });
});

describeIntegration("MCP rankheld_list_recommendations", () => {
  const authFor = (userId: string): McpRequestAuth => ({
    userId,
    clientId: "client",
    scopes: ["rankheld:analysis:read"],
    resource: "https://example.com/mcp",
    tokenId: "token",
  });

  it("returns the stored result to the owner and 404 to anyone else", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed(true);
      const stranger = await makeUser();
      const handlers = createRankheldMcpToolHandlers();
      const call = (userId: string, cuid: string) =>
        handlers.rankheld_list_recommendations({
          input: { project_cuid: cuid },
          auth: authFor(userId),
        } as never);

      const result = (await call(owner.id, project.cuid)) as {
        externalDataNotice: string;
        cards: Array<{ pageUrl: string }>;
      };
      expect(result.externalDataNotice).toContain("external data");
      expect(result.cards.map((card) => card.pageUrl)).toEqual([PAGE]);

      await expect(call(stranger.id, project.cuid)).rejects.toMatchObject({
        statusCode: 404,
      });
    });
  });
});
