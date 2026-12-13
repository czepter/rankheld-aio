// The audit's checks against a page's keyword and place (RANKH-85 to 87).
// TEST_DATABASE_URL only; the site is a fake.

import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { auditFindings, auditRuns } from "#server/db/schema.postgres";
import * as brandRuleRepo from "#server/repositories/project-brand-rule.repo";
import { getPageCheck } from "#server/services/website-check/page-detail";
import { savePageTarget } from "#server/services/website-check/targets";
import {
  makeGscProperty,
  makePage,
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { fakeSite, type Route, type Routes } from "#server/test/fake-site";
import { describeIntegration, truncateAll } from "#server/test/harness";

const google = vi.hoisted(() => ({ fetchSites: vi.fn() }));
vi.mock("#server/services/gsc/connections", () => google);

const queue = vi.hoisted(() => ({
  enqueueRun: vi.fn(async () => {}),
  removeRunJob: vi.fn(async () => {}),
  hasRunJob: vi.fn(async () => false),
}));
vi.mock("#server/services/audit/queue", () => queue);

const { runAudit } = await import("#server/services/audit/crawler");
const runs = await import("#server/services/audit/runs");

const url = (path: string) => `https://www.example.com${path}`;

function page(args: {
  title: string;
  description?: string;
  body: string;
  links?: string[];
}): Route {
  const anchors = (args.links ?? [])
    .map((link) => `<a href="${link}">${link}</a>`)
    .join("");
  const meta = args.description
    ? `<meta name="description" content="${args.description}">`
    : "";
  return {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: `<!doctype html><html><head><title>${args.title}</title>${meta}</head><body>${args.body}${anchors}</body></html>`,
  };
}

const ROUTES: Routes = {
  [url("/")]: page({
    title: "Studio Sonnenschein",
    body: "<h1>Momente, die bleiben</h1><p>Willkommen im Studio.</p>",
    links: ["/hochzeit", "/trauung"],
  }),
  [url("/hochzeit")]: page({
    title: "Hochzeitsfotografie in Jena",
    description: "Dein Hochzeitsfotograf in Jena.",
    body: "<h1>Hochzeitsfotograf in Jena</h1><h2>Preise</h2><p>Reportagen vom ganzen Tag.</p>",
    links: ["/"],
  }),
  [url("/trauung")]: page({
    title: "Trauungen",
    body: `<h1>Hochzeitsfotograf</h1><p>${"Hochzeitsfotograf Jena. ".repeat(8)}</p>`,
    links: ["/"],
  }),
};

let userId: string;
let projectId: number;
let projectCuid: string;

async function crawl() {
  const view = await runs.startAuditRun(
    userId,
    projectCuid,
    {},
    { renderAvailable: false },
  );
  const [row] = await db
    .select()
    .from(auditRuns)
    .where(eq(auditRuns.cuid, view.cuid));
  const run = (await runAudit(row!.id, {
    fetch: fakeSite(ROUTES).fetch,
    waitForSlot: async () => {},
    sleep: async () => {},
    publish: async () => {},
  }))!;
  const findings = await db
    .select()
    .from(auditFindings)
    .where(eq(auditFindings.runId, run.id));
  return (path: string, checkId: string) =>
    findings.find((f) => f.url === url(path) && f.checkId === checkId)?.value;
}

async function target(path: string, keyword: string, place = "Jena") {
  const stored = await makePage({ projectId, url: url(path), statusCode: 200 });
  await savePageTarget(userId, projectCuid, stored.cuid, { keyword, place });
}

describeIntegration("checks against keyword and place", () => {
  beforeEach(async () => {
    await truncateAll();
    userId = (await makeUser()).id;
    const project = await makeProject({ userId, rootUrl: url("/") });
    projectId = project.id;
    projectCuid = project.cuid;
    await makeGscProperty({
      projectId,
      userId,
      propertyUrl: "sc-domain:example.com",
    });
    google.fetchSites.mockResolvedValue([
      { siteUrl: "sc-domain:example.com", verified: true },
    ]);
  });

  it("holds nothing against pages without a keyword", async () => {
    const found = await crawl();

    for (const path of ["/", "/hochzeit", "/trauung"]) {
      expect(found(path, "target-title")).toBeUndefined();
      expect(found(path, "target-h1")).toBeUndefined();
    }
  });

  it("names the text and what is missing", async () => {
    await target("/", "Fotograf");
    await target("/hochzeit", "Hochzeitsfotograf");

    const found = await crawl();

    expect(found("/", "target-title")).toEqual({
      title: "Studio Sonnenschein",
      keyword: "Fotograf",
      place: "Jena",
      missing: ["keyword", "place"],
    });
    expect(found("/", "target-h1")).toEqual({
      texts: ["Momente, die bleiben"],
      keyword: "Fotograf",
    });
    expect(found("/", "target-headings")).toMatchObject({
      missing: ["keyword", "place"],
      headings: 1,
    });
    for (const check of [
      "target-title",
      "target-description",
      "target-h1",
      "target-headings",
      "target-shared-keyword",
    ]) {
      expect(found("/hochzeit", check), check).toBeUndefined();
    }
  });

  it("shows one page with its headings and each check's reason", async () => {
    await target("/hochzeit", "Hochzeitsfotograf");
    await crawl();

    const detail = await getPageCheck(userId, projectCuid, url("/hochzeit"));

    expect(detail.headings).toEqual([
      {
        level: 1,
        text: "Hochzeitsfotograf in Jena",
        namesKeyword: true,
        namesPlace: true,
      },
      { level: 2, text: "Preise", namesKeyword: false, namesPlace: false },
    ]);
    expect(
      detail.checks.find((check) => check.checkId === "target-title"),
    ).toEqual({ checkId: "target-title", state: "green", value: null });
    expect(
      detail.checks.find((check) => check.checkId === "thin-content"),
    ).toEqual({
      checkId: "thin-content",
      state: "yellow",
      value: { words: 8 },
    });
    await expect(
      getPageCheck(userId, projectCuid, url("/nirgends")),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("flags a title of nothing but the brand once the brand is named", async () => {
    expect((await crawl())("/", "title-brand-only")).toBeUndefined();
    await brandRuleRepo.replaceForProject(projectId, [
      {
        effect: "brand",
        mode: "contains",
        term: "Studio Sonnenschein",
        normalizedTerm: "studio sonnenschein",
      },
    ]);

    expect((await crawl())("/", "title-brand-only")).toEqual({
      title: "Studio Sonnenschein",
    });
  });

  it("flags stuffing with its threshold and a keyword two pages share", async () => {
    await target("/hochzeit", "Hochzeitsfotograf");
    await target("/trauung", "hochzeitsfotograf", "jena");

    const found = await crawl();

    expect(found("/trauung", "target-keyword-stuffing")).toMatchObject({
      hits: 9,
      threshold: 3,
    });
    expect(found("/hochzeit", "target-keyword-stuffing")).toBeUndefined();
    expect(found("/hochzeit", "target-shared-keyword")).toMatchObject({
      others: [url("/trauung")],
    });
  });

  it("lists tracked keywords that have no page", async () => {
    for (const keyword of ["hochzeitsfotograf jena", "newborn fotos jena"]) {
      const serp = await makeSerpKeyword({
        keyword,
        normalizedKeyword: keyword,
      });
      await makeTrackedKeyword({
        projectId,
        serpKeywordId: serp.id,
        keyword,
        normalizedKeyword: keyword,
      });
    }
    await target("/hochzeit", "Hochzeitsfotograf");

    const found = await crawl();

    expect(found("/", "keyword-without-page")).toEqual({
      count: 1,
      keywords: ["newborn fotos jena"],
    });
  });
});
