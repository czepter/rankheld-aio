import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { auditPages, auditRuns } from "#server/db/schema.postgres";
import * as pageRepo from "#server/repositories/audit-page.repo";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";

import {
  DEEP_PAGE_DEPTH,
  SLOW_RESPONSE_MS,
  THIN_CONTENT_WORDS,
} from "../checks/thresholds";
import { endRun } from "../finish";
import { pageFilters } from "../results";

import type { AuditPageQuery } from "~~/shared/types/audit";

const ORIGIN = "https://www.example.com";
const publish = vi.fn(async () => {});

let projectId: number;
let runId: number;

type NewPage = typeof auditPages.$inferInsert;

const page = (path: string, values: Partial<NewPage> = {}): NewPage => ({
  runId,
  url: `${ORIGIN}${path}`,
  source: "link",
  crawlResult: "fetched",
  statusCode: 200,
  title: "A title that is long enough",
  metaDescription: "A description",
  wordCount: 400,
  contentBytes: 10_000,
  responseTimeMs: 100,
  noindex: false,
  imagesMissingAlt: 0,
  inboundInternalLinks: 1,
  inSitemap: false,
  ...values,
});

async function setUp() {
  await truncateAll();
  vi.clearAllMocks();
  const { id: userId } = await makeUser();
  projectId = (await makeProject({ userId, rootUrl: `${ORIGIN}/` })).id;
  const [run] = await db
    .insert(auditRuns)
    .values({
      projectId,
      status: "running",
      trigger: "manual",
      options: {
        startUrl: `${ORIGIN}/`,
        maxPages: 500,
        lighthouse: "off",
        renderJavascript: false,
        excludePaths: [],
      },
      startUrl: `${ORIGIN}/`,
      startedAt: new Date("2026-07-15T10:00:00Z"),
    })
    .returning();
  runId = run!.id;
}

/** The start page comes first: it has the lowest id. */
async function seedPages() {
  await db.insert(auditPages).values([
    page("/", {
      source: "start",
      clickDepth: 0,
      inboundInternalLinks: 0,
      wordCount: 500,
      inSitemap: true,
    }),
    page("/a", {
      clickDepth: 1,
      title: null,
      metaDescription: "",
      wordCount: THIN_CONTENT_WORDS - 1,
      imagesMissingAlt: 2,
      noindex: true,
      responseTimeMs: 300,
      contentBytes: 20_000,
      inSitemap: true,
    }),
    page("/b", {
      clickDepth: 2,
      title: "   ",
      metaDescription: null,
      wordCount: THIN_CONTENT_WORDS,
      inboundInternalLinks: 0,
      responseTimeMs: 800,
      contentBytes: 30_000,
    }),
    page("/c", {
      clickDepth: 5,
      responseTimeMs: SLOW_RESPONSE_MS + 500,
      contentBytes: 40_000,
    }),
    // Nothing links here, but a redirect leads here.
    page("/d", {
      clickDepth: 7,
      inboundInternalLinks: 0,
      responseTimeMs: 150,
      contentBytes: 50_000,
    }),
    page("/r", {
      crawlResult: "redirected",
      statusCode: 301,
      redirectTo: `${ORIGIN}/d`,
      clickDepth: 3,
      title: null,
      metaDescription: null,
      wordCount: null,
      contentBytes: null,
      responseTimeMs: 50,
      noindex: null,
    }),
    page("/gone", {
      crawlResult: "error_http",
      statusCode: 404,
      clickDepth: null,
      title: null,
      metaDescription: null,
      wordCount: null,
      contentBytes: null,
      responseTimeMs: 5_000,
      inboundInternalLinks: 0,
      noindex: null,
    }),
    page("/file.pdf", {
      crawlResult: "non_html",
      title: null,
      metaDescription: null,
      wordCount: null,
      contentBytes: 999_999,
      responseTimeMs: 60,
      inboundInternalLinks: 0,
      noindex: null,
    }),
  ]);
}

const limits = {
  thinWords: THIN_CONTENT_WORDS,
  slowMs: SLOW_RESPONSE_MS,
  deepFrom: DEEP_PAGE_DEPTH,
  orphans: true,
};

/** The urls a page list shows under a filter, in crawl order. */
async function listed(query: AuditPageQuery, orphansKnown = true) {
  const rows = await pageRepo.search({
    runId,
    projectId,
    clicksSince: "2026-01-01",
    filters: pageFilters(query, undefined, orphansKnown),
    limit: 100,
  });
  return rows.map((row) => row.url.replace(ORIGIN, ""));
}

describeIntegration("audit run profile", () => {
  beforeEach(setUp);

  it("counts what the pages of a run look like", async () => {
    await seedPages();

    expect(await pageRepo.profileOf(runId, limits)).toEqual({
      thin: 1,
      missingAlt: 1,
      noindex: 1,
      missingTitle: 1,
      missingDescription: 2,
      under200: 3,
      under500: 1,
      under1000: 1,
      atLeast1000: 1,
      slow: 1,
      avgBytes: 30_000,
      d0: 1,
      d1: 1,
      d2: 1,
      d3: 1,
      d4: 0,
      d5plus: 2,
      orphans: 1,
      inSitemap: 2,
      sitemapCompared: 5,
    });
  });

  it("compares with a sitemap only when the run read one", async () => {
    await db
      .insert(auditPages)
      .values([page("/", { source: "start" }), page("/a")]);

    expect(await pageRepo.profileOf(runId, limits)).toMatchObject({
      inSitemap: 0,
      sitemapCompared: 0,
    });
    expect(await listed({ notInSitemap: true })).toEqual([]);
  });

  it("compares with a sitemap whose pages were not fetched", async () => {
    await db.insert(auditPages).values([
      page("/", { source: "start" }),
      page("/a"),
      page("/listed", {
        crawlResult: "error_http",
        statusCode: 404,
        inSitemap: true,
      }),
    ]);

    expect(await pageRepo.profileOf(runId, limits)).toMatchObject({
      inSitemap: 0,
      sitemapCompared: 2,
    });
    expect(await listed({ notInSitemap: true })).toEqual(["/", "/a"]);
  });

  it("leaves orphans out for a run that does not know every link", async () => {
    await seedPages();

    expect(
      (await pageRepo.profileOf(runId, { ...limits, orphans: false })).orphans,
    ).toBeNull();
    expect(await listed({ orphan: true }, false)).toEqual([]);
  });

  it("has nothing to say about a run without pages", async () => {
    expect(await pageRepo.profileOf(runId, limits)).toMatchObject({
      thin: 0,
      avgBytes: null,
      d5plus: 0,
      sitemapCompared: 0,
    });
  });

  it("shows under each page filter exactly the pages the profile counts", async () => {
    await seedPages();
    const profile = await pageRepo.profileOf(runId, limits);
    const count = (query: AuditPageQuery) =>
      pageRepo.countMatching(runId, pageFilters(query));

    expect(await count({ words: "thin" })).toBe(profile.thin);
    expect(await count({ missingAlt: true })).toBe(profile.missingAlt);
    expect(await count({ slow: true })).toBe(profile.slow);
    expect(await count({ noindex: true })).toBe(profile.noindex);
    expect(await count({ missingTitle: true })).toBe(profile.missingTitle);
    expect(await count({ missingDescription: true })).toBe(
      profile.missingDescription,
    );
    expect(await count({ orphan: true })).toBe(profile.orphans);
    expect(await count({ depth: 0 })).toBe(profile.d0);
    expect(await count({ depth: 1 })).toBe(profile.d1);
    expect(await count({ depth: 2 })).toBe(profile.d2);
    expect(await count({ depth: 3 })).toBe(profile.d3);
    expect(await count({ depth: 4 })).toBe(profile.d4);
    expect(await count({ depth: 5 })).toBe(profile.d5plus);
    expect(await count({ notInSitemap: true })).toBe(
      profile.sitemapCompared - profile.inSitemap,
    );
  });

  it("names the pages behind each new filter", async () => {
    await seedPages();

    expect(await listed({ noindex: true })).toEqual(["/a"]);
    expect(await listed({ missingTitle: true })).toEqual(["/a"]);
    expect(await listed({ missingDescription: true })).toEqual(["/a", "/b"]);
    expect(await listed({ orphan: true })).toEqual(["/b"]);
    expect(await listed({ depth: 5 })).toEqual(["/c", "/d"]);
    expect(await listed({ depth: 3 })).toEqual(["/r"]);
    expect(await listed({ notInSitemap: true })).toEqual(["/b", "/c", "/d"]);
    expect(await listed({ slow: true })).toEqual(["/c"]);
    // Filters combine.
    expect(
      await listed({ noindex: true, missingTitle: true, depth: 1 }),
    ).toEqual(["/a"]);
    expect(await listed({ noindex: true, depth: 2 })).toEqual([]);
  });

  it("writes the profile into the summary of a finished run", async () => {
    await seedPages();

    const ended = await endRun(
      runId,
      { status: "completed", stopReason: "finished" },
      { publish },
    );

    // The link graph is built from the links; there are none here, so only
    // the start page has a depth.
    const [stored] = await db
      .select()
      .from(auditRuns)
      .where(eq(auditRuns.id, runId));
    expect(ended?.summary?.profile).toEqual(stored!.summary?.profile);
    expect(stored!.summary?.profile).toEqual({
      content: {
        thin: 1,
        missingAlt: 1,
        noindex: 1,
        missingTitle: 1,
        missingDescription: 2,
      },
      speed: {
        responseBuckets: {
          under200: 3,
          under500: 1,
          under1000: 1,
          atLeast1000: 1,
        },
        slow: 1,
        slowMs: 1_500,
        avgBytes: 30_000,
      },
      structure: {
        depth: { d0: 1, d1: 0, d2: 0, d3: 0, d4: 0, d5plus: 0 },
        orphans: 1,
        inSitemap: 2,
        sitemapCompared: 5,
      },
    });
  });

  it("stores no orphan count for a run that stopped at its page limit", async () => {
    await seedPages();
    await db
      .update(auditRuns)
      .set({ urlsDropped: 4 })
      .where(eq(auditRuns.id, runId));

    const ended = await endRun(
      runId,
      { status: "completed", stopReason: "finished" },
      { publish },
    );

    expect(ended?.isComplete).toBe(false);
    expect(ended?.summary?.profile?.structure.orphans).toBeNull();
    expect(ended?.summary?.profile?.structure.inSitemap).toBe(2);
  });
});
