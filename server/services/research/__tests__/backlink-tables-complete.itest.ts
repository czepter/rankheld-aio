/**
 * What a paid backlink table must not get wrong (RANKH-55): rows that are
 * missing or doubled, a file that says complete and is not, a jump from a
 * referring domain that finds only one host of it, and a saved view that no
 * longer matches what was paid for.
 */
import { afterEach, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  providerCostEntries,
  researchSearches,
  user,
} from "#server/db/schema.postgres";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import { makePage, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { clearProviderRedis } from "#server/test/backlinks-fake-provider";
import {
  createTablesFakeProvider,
  linksFrom,
  makeLink,
} from "#server/test/backlink-tables-fake-provider";

const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const tables = await import("../backlink-tables");
const exporter = await import("../backlink-tables-export");

const fake = createTablesFakeProvider();

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

async function setup() {
  await db
    .insert(user)
    .values({
      id: "admin-1",
      name: "Admin",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
  await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: "https://example.com",
  });
  return { owner, project };
}

const failure = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error as { statusCode: number; data?: Record<string, unknown> };
  }
  throw new Error("expected the call to fail");
};

const TARGET = { target: "example.com", scope: "subdomains" as const };

const ALL = {
  ...TARGET,
  table: "links" as const,
  load: "all" as const,
  format: "csv" as const,
  locale: "en" as const,
  mode: "all",
  maxCostUsd: 10,
};

/** `count` links that all tie on every sort key except their own address. */
function tiedLinks(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const n = String(i).padStart(5, "0");
    return makeLink({
      domain_from: `d${n}.example.org`,
      url_from: `https://d${n}.example.org/p`,
    });
  });
}

/** The data lines of a CSV export: no header, no note. */
function dataLines(body: string): string[] {
  return body
    .replace("﻿", "")
    .split("\r\n")
    .filter(Boolean)
    .slice(1)
    .filter((line) => !/^"?(Incomplete|Cut short)/.test(line));
}

const sourceUrls = (body: string) =>
  dataLines(body).map((line) => /https:\/\/d\d+\.[^,]+/.exec(line)![0]);

beforeEach(async () => {
  fake.reset();
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(fake.transport);
  await clearProviderRedis();
});

afterEach(() => {
  setDataForSeoTransport(null);
  for (const [name, value] of [
    ["DATAFORSEO_LOGIN", savedEnv.login],
    ["DATAFORSEO_PASSWORD", savedEnv.password],
  ] as const) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
});

describeIntegration("from a referring domain to its links", () => {
  it("finds the links of every host below the main domain, and a row expansion keeps the exact host", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = [
        ...linksFrom("semrush.com", 1),
        ...linksFrom("blog.semrush.com", 5),
        ...linksFrom("de.blog.semrush.com", 3),
        ...linksFrom("notsemrush.com", 2),
        ...linksFrom("semrush.com.evil.org", 1),
      ];
      const domains = await tables.listReferringDomains(
        owner.id,
        project.cuid,
        TARGET,
      );
      const row = domains.rows.find((r) => r.domain === "semrush.com")!;
      expect(row.backlinks).toBe(9);

      const jump = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        sourceRootDomain: row.domainKey!,
      });
      expect(jump.total).toBe(9);
      expect(jump.rows).toHaveLength(9);

      const expansion = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        sourceDomain: "blog.semrush.com",
      });
      expect(expansion.total).toBe(5);
      expect(fake.refused).toHaveLength(0);
    });
  });

  it("finds an international main domain under both spellings, and takes one of the two fields only", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = [
        ...linksFrom("blog.müller.de", 2),
        ...linksFrom("shop.xn--mller-kva.de", 3),
        ...linksFrom("muller.de", 4),
      ];
      const jump = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        sourceRootDomain: "Müller.de",
      });
      expect(jump.total).toBe(5);
      expect(
        await failure(() =>
          tables.listBacklinks(owner.id, project.cuid, {
            ...TARGET,
            sourceRootDomain: "müller.de",
            sourceDomain: "muller.de",
          }),
        ),
      ).toMatchObject({ statusCode: 400 });
    });
  });
});

describeIntegration("rows that tie on the sort", () => {
  it("loads every link once when all have the same rank", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = tiedLinks(1200);
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        sort: { key: "sourceDomainRank", dir: "desc" },
        rows: 1200,
      });
      expect(file.truncated).toBe(false);
      expect(file.rows).toBe(1200);
      expect(new Set(sourceUrls(file.body)).size).toBe(1200);
      expect(fake.refused).toHaveLength(0);
    });
  });

  it("pages referring domains and top pages without gaps or repeats", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = tiedLinks(2500).map((l, i) => ({
        ...l,
        url_to: `https://example.com/p${i % 1200}`,
      }));
      const domains = await exporter.exportBacklinkTable(
        owner.id,
        project.cuid,
        {
          ...ALL,
          table: "referring_domains",
          mode: undefined,
          sort: { key: "rank", dir: "asc" },
          rows: 2500,
        },
      );
      const names = dataLines(domains.body).map((line) => line.split(",")[0]);
      expect(new Set(names).size).toBe(1);
      fake.links = tiedLinks(2500).map((l, i) => ({
        ...l,
        domain_from: `d${String(i).padStart(5, "0")}.org`,
      }));
      await clearProviderRedis();
      const many = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        table: "referring_domains",
        mode: undefined,
        sort: { key: "rank", dir: "desc" },
        rows: 2500,
      });
      expect(
        new Set(dataLines(many.body).map((line) => line.split(",")[0])).size,
      ).toBe(2500);

      fake.links = tiedLinks(1200).map((l, i) => ({
        ...l,
        url_to: `https://example.com/p${String(i).padStart(5, "0")}`,
      }));
      await clearProviderRedis();
      const pages = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        table: "pages",
        mode: undefined,
        rows: 1200,
      });
      expect(
        new Set(dataLines(pages.body).map((line) => line.split(",")[0])).size,
      ).toBe(1200);
      expect(pages.truncated).toBe(false);
    });
  });

  it("drops a row a later block repeats and counts the missing from distinct rows", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = tiedLinks(1200);
      fake.shiftRows = 10;
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1200,
      });
      expect(file.rows).toBe(1200);
      expect(new Set(sourceUrls(file.body)).size).toBe(1200);
      expect(file.missing).toBe(0);
    });
  });
});

describeIntegration("a file never claims to be complete when it is not", () => {
  it("stops at an empty block before the end and keeps the highest total", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = tiedLinks(1200);
      fake.emptyCall = new Set([2]);
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1200,
      });
      expect(file.rows).toBe(1000);
      expect(file.total).toBe(1200);
      expect(file.missing).toBe(200);
      expect(file.truncated).toBe(true);
      expect(file.stop).toEqual({ code: "empty_block", block: 3 });
      expect(file.body).toContain("Incomplete: 1000 of 1200 rows loaded");
    });
  });

  it("keeps the first total when a chained answer counts only the rest", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = tiedLinks(1200);
      fake.totalCountReportsRest = true;
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1000,
      });
      expect(file.total).toBe(1200);
      expect(file.missing).toBe(200);
      expect(file.truncated).toBe(true);
    });
  });

  it("keeps every paid row when the confirmed number is smaller than a block", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = tiedLinks(1200);
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 100,
      });
      expect(fake.sent).toHaveLength(1);
      expect(file.rows).toBe(500);
      expect(file.missing).toBe(700);
    });
  });
});

describeIntegration("terms, spam and linking domains", () => {
  it("finds and excludes a punycode name by its international spelling", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = [
        ...linksFrom("xn--mller-kva.de", 2),
        ...linksFrom("other.org", 3),
      ];
      const found = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        mode: "all",
        filters: { include: ["müller.de"] },
      });
      expect(found.total).toBe(2);
      const without = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        mode: "all",
        filters: { exclude: ["Müller"] },
      });
      expect(without.total).toBe(3);
      const domains = await tables.listReferringDomains(
        owner.id,
        project.cuid,
        {
          ...TARGET,
          filters: { include: ["müller"] },
        },
      );
      expect(domains.rows.map((r) => r.domain)).toEqual(["xn--mller-kva.de"]);
    });
  });

  it("takes ten exclusions as one condition and refuses too long a pattern before the call", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const result = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        mode: "all",
        filters: {
          exclude: Array.from({ length: 10 }, (_, i) => `nothing${i}`),
          include: ["https", "page"],
          follow: "follow",
        },
      });
      expect(result.rows.length).toBeGreaterThan(0);
      expect(fake.refused).toHaveLength(0);
      expect(
        await failure(() =>
          tables.listBacklinks(owner.id, project.cuid, {
            ...TARGET,
            filters: {
              exclude: Array.from(
                { length: 10 },
                (_, i) => `${i}${"x".repeat(150)}`,
              ),
            },
          }),
        ),
      ).toMatchObject({
        statusCode: 400,
        data: { code: "condition_too_long" },
      });
      expect(fake.sent).toHaveLength(1);
    });
  });

  it("refuses a spam minimum that the spam switch empties, and a number as linking domain", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      for (const run of [
        () =>
          tables.listBacklinks(owner.id, project.cuid, {
            ...TARGET,
            filters: { spamScore: { min: 40 } },
          }),
        () =>
          tables.listReferringDomains(owner.id, project.cuid, {
            ...TARGET,
            filters: { spamScore: { min: 55 } },
          }),
        () =>
          tables.listBacklinks(owner.id, project.cuid, {
            ...TARGET,
            sourceDomain: "1",
          }),
      ]) {
        expect(await failure(run)).toMatchObject({ statusCode: 400 });
      }
      expect(fake.sent).toHaveLength(0);
      await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        includeSpam: true,
        filters: { spamScore: { min: 40 } },
      });
      expect(fake.sent).toHaveLength(1);
    });
  });
});

describeIntegration("the saved view", () => {
  it("is not replaced by an expansion, a fix list or 'Alle laden', so reopening still works", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.pageStatus = { "https://example.com/a": 404 };
      const main = {
        ...TARGET,
        sort: { key: "spamScore", dir: "asc" as const },
        pageSize: 100,
      };
      await tables.listBacklinks(owner.id, project.cuid, main);
      const saved = async () => {
        const [row] = await db
          .select()
          .from(researchSearches)
          .where(eq(researchSearches.projectId, project.id));
        return row!;
      };
      const before = await saved();

      await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        sourceDomain: "alpha.org",
      });
      await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        table: "broken_pages",
        mode: undefined,
        rows: 10,
      });
      await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 18,
      });
      const after = await saved();

      expect(after.params).toEqual(before.params);
      expect(after.resultRows).toBe(before.resultRows);
      // What they cost is still counted on the search.
      expect(Number(after.costUsd)).toBeGreaterThan(Number(before.costUsd));
      const view = (
        after.params as { view: { sort: typeof main.sort; pageSize: number } }
      ).view;
      const reopened = await tables.reopenBacklinkTable(
        owner.id,
        project.cuid,
        "links",
        { ...TARGET, sort: view.sort, pageSize: view.pageSize },
      );
      expect(reopened.rows.length).toBeGreaterThan(0);
    });
  });
});

describeIntegration("the fix list's own status", () => {
  it("takes the exact address before a normalised one, and reads the query in any encoding", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const own = async (url: string, statusCode: number, day: string) =>
        makePage({
          projectId: project.id,
          url,
          statusCode,
          lastStatusCheckAt: new Date(`${day}T10:00:00.000Z`),
        });
      await own("https://example.com/alt/", 410, "2026-12-01");
      await own("https://example.com/alt", 200, "2026-12-05");
      await own("https://example.com/s?q=caf%C3%A9", 302, "2026-12-03");
      fake.links = [
        ...linksFrom("a.org", 3, {}, ["https://example.com/alt/"]),
        ...linksFrom("b.org", 2, {}, ["https://example.com/s?q=caf%c3%a9"]),
      ];
      fake.pageStatus = {
        "https://example.com/alt/": 404,
        "https://example.com/s?q=caf%c3%a9": 404,
      };
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        table: "broken_pages",
        mode: undefined,
        rows: 10,
      });
      const lines = dataLines(file.body);
      expect(lines.find((l) => l.includes("/alt/"))).toContain(",410,");
      expect(lines.find((l) => l.includes("/s?q="))).toContain(",302,");
    });
  });
});

describeIntegration("'Alle laden' only runs when confirmed and watched", () => {
  it("asks for maxCostUsd with the estimate and calls nothing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = tiedLinks(1200);
      const error = await failure(() =>
        exporter.exportBacklinkTable(owner.id, project.cuid, {
          ...ALL,
          maxCostUsd: undefined,
          rows: 1200,
        }),
      );
      expect(error).toMatchObject({
        statusCode: 400,
        data: { code: "confirm_required" },
      });
      expect(error.data!.maxUsd).toBeGreaterThan(0);
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("buys no further block once the client has gone, and keeps the paid ones", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = tiedLinks(1200);
      const file = await exporter.exportBacklinkTable(
        owner.id,
        project.cuid,
        { ...ALL, rows: 1200 },
        { clientGone: () => fake.sent.length >= 1 },
      );
      expect(fake.sent).toHaveLength(1);
      expect(file.stop).toEqual({ code: "client_gone", block: 2 });
      expect(await db.select().from(providerCostEntries)).toHaveLength(1);

      const again = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1200,
      });
      expect(again.rows).toBe(1200);
      expect(fake.sent).toHaveLength(3);
    });
  });
});

describeIntegration("a retry the gateway holds back", () => {
  const held = { key: "retryBlocked" };

  it("is marked on the estimate of a page and of 'Alle laden'", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = tiedLinks(1200);
      const page = { ...TARGET, kind: "links" as const };
      const all = {
        ...TARGET,
        kind: "load_all" as const,
        table: "links" as const,
        rows: 1200,
        mode: "all",
      };
      const estimate = (input: typeof page | typeof all) =>
        tables.estimateBacklinkTableRequest(owner.id, project.cuid, input);
      expect((await estimate(page)).assumptions).not.toContainEqual(held);
      expect((await estimate(all)).assumptions).not.toContainEqual(held);

      // The first page fails after being billed.
      fake.failCall = { 0: 50000 };
      await failure(() => tables.listBacklinks(owner.id, project.cuid, TARGET));
      expect((await estimate(page)).assumptions).toContainEqual(held);

      // So does the second block of a run.
      fake.failCall = { 2: 50000 };
      await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1200,
      });
      expect((await estimate(all)).assumptions).toContainEqual(held);
    });
  });
});
