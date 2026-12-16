/**
 * Stored "people also ask" lookups: kept per term, market and click depth,
 * readable after the cache time, and never another project's. The provider
 * cache is replaced; the research history and the ownership checks are real.
 */
import { beforeEach, expect, it, vi } from "vitest";

import { projects } from "#server/db/schema.postgres";
import { db } from "#server/db";
import { eq } from "drizzle-orm";
import { describeIntegration, withCleanDb } from "~~/server/test/harness";
import {
  seedIsolationWorld,
  type IsolationWorld,
} from "~~/server/test/mcp-isolation-matrix";
import { listPaaLookups, recordPaaLookup } from "../paa-lookups";

const mocks = vi.hoisted(() => ({ peek: vi.fn() }));

vi.mock("#server/services/provider/calls/serp", () => ({
  fetchPaaLive: Object.assign(vi.fn(), { peek: mocks.peek }),
}));

const params = {
  keyword: "hochzeitslocation",
  locationCode: 2276,
  languageCode: "de",
  device: "desktop" as const,
  clickDepth: 4,
};

const stored = {
  data: {
    featureItems: [
      {
        type: "people_also_ask",
        question: "Wer?",
        domain: "tenant-a1.example",
        url: "https://tenant-a1.example/a",
        title: "A",
        description: "Antworttext",
      },
      { type: "people_also_ask", question: "Wo?", domain: null, url: null },
    ],
  },
  costUsd: 0.0026,
  fetchedAt: new Date("2026-12-11T10:00:00.000Z"),
  expiresAt: new Date("2026-12-12T10:00:00.000Z"),
  answerKey: "key-1",
  stale: true,
};

describeIntegration("paa lookups", () => {
  let world: IsolationWorld;
  let projectId: number;

  beforeEach(async () => {
    world = await withCleanDb(seedIsolationWorld);
    const [row] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.cuid, world.A1.project));
    projectId = row!.id;
    mocks.peek.mockReset();
  });

  const record = (overrides: Partial<typeof params> = {}, costUsd = 0.0026) =>
    recordPaaLookup({
      projectId,
      userId: world.userA,
      params: { ...params, ...overrides },
      locationName: "Germany",
      questionCount: 2,
      costUsd,
      answerKey: null,
    });

  it("keeps one entry per search and adds up what it cost", async () => {
    const first = await record();
    const again = await record({}, 0);
    expect(again).toBe(first);

    const list = await listPaaLookups({
      userId: world.userA,
      projectCuid: world.A1.project,
      limit: 10,
    });
    expect(list).toMatchObject({ status: "ok" });
    const lookups = (list as { lookups: Record<string, unknown>[] }).lookups;
    const mine = lookups.find((row) => row.searchCuid === first);
    expect(mine).toMatchObject({
      keyword: "hochzeitslocation",
      clickDepth: 4,
      questionCount: 2,
      paidUsd: 0.0026,
    });
  });

  it("keeps every lookup instead of the newest 20", async () => {
    for (let index = 0; index < 25; index += 1) {
      await record({ keyword: `term ${index}` });
    }
    const list = await listPaaLookups({
      userId: world.userA,
      projectCuid: world.A1.project,
      limit: 500,
    });
    // 25 new ones and the entry the isolation world seeds.
    expect((list as { totalLookups: number }).totalLookups).toBe(26);
  });

  it("opens the stored answer past its cache time", async () => {
    const cuid = (await record())!;
    mocks.peek.mockResolvedValue(stored);
    const opened = await listPaaLookups({
      userId: world.userA,
      projectCuid: world.A1.project,
      searchCuid: cuid,
      limit: 10,
    });
    expect(opened).toMatchObject({
      status: "ok",
      cached: true,
      stale: true,
      locationName: "Germany",
      questions: [
        {
          question: "Wer?",
          ownSource: true,
          answer: "Antworttext",
          source: { domain: "tenant-a1.example" },
        },
        { question: "Wo?", source: null, ownSource: null, answer: null },
      ],
    });
    expect(mocks.peek).toHaveBeenCalledWith(
      expect.objectContaining({ feature: "paa_live" }),
      expect.objectContaining({ keyword: "hochzeitslocation", clickDepth: 4 }),
      { allowExpired: true },
    );
  });

  it("says so when the stored answer is gone, and never pays", async () => {
    const cuid = (await record())!;
    mocks.peek.mockResolvedValue(null);
    await expect(
      listPaaLookups({
        userId: world.userA,
        projectCuid: world.A1.project,
        searchCuid: cuid,
        limit: 10,
      }),
    ).resolves.toMatchObject({ status: "expired", searchCuid: cuid });
  });

  it("does not open a lookup of another project", async () => {
    const cuid = (await record())!;
    await expect(
      listPaaLookups({
        userId: world.userA,
        projectCuid: world.A2.project,
        searchCuid: cuid,
        limit: 10,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mocks.peek).not.toHaveBeenCalled();
  });
});
