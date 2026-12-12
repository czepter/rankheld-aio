import { afterEach, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  providerCostEntries,
  providerResponseCache,
  researchSearches,
  user,
} from "#server/db/schema.postgres";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import { ageAnswers, storedFetchTimes } from "#server/test/age-answers";
import { BACKLINK_TABLE_LIMITS } from "~~/shared/utils/backlink-table-limits";
import { makePage, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { clearProviderRedis } from "#server/test/backlinks-fake-provider";
import {
  createTablesFakeProvider,
  linksFrom,
  makeLink,
} from "#server/test/backlink-tables-fake-provider";

const { setProjectSpendLimit } =
  await import("#server/services/spend/project-spend");
const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const { runDailyMaintenance } =
  await import("#server/services/provider/maintenance");
const tables = await import("../backlink-tables");
const backlinks = await import("../backlinks");
const exporter = await import("../backlink-tables-export");

const fake = createTablesFakeProvider();

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

async function setup(rootUrl = "https://example.com") {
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
  const project = await makeProject({ userId: owner.id, rootUrl });
  return { owner, project };
}

async function ledgerSum(): Promise<number> {
  const rows = await db.select().from(providerCostEntries);
  return rows.reduce((sum, row) => sum + Number(row.costUsd), 0);
}

async function ledgerCount(): Promise<number> {
  return (await db.select().from(providerCostEntries)).length;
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

/** `count` links from as many distinct domains, strongest first. */
function manyDomains(count: number) {
  return Array.from({ length: count }, (_, i) =>
    makeLink({
      domain_from: `d${String(i).padStart(5, "0")}.example.org`,
      url_from: `https://d${String(i).padStart(5, "0")}.example.org/p`,
      domain_from_rank: 100 - (i % 100),
      rank: 100 - (i % 100),
    }),
  );
}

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

describeIntegration("backlink links table", () => {
  it("sends the filter, the sort and page 2 of size 100 to the provider, and a repeat is a cache hit", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = manyDomains(300);
      const input = {
        ...TARGET,
        sort: { key: "sourceDomainRank", dir: "asc" as const },
        filters: { include: ["Org"], sourceDomainRank: { min: 10 } },
        page: 2,
        pageSize: 100,
      };

      const first = await tables.listBacklinks(owner.id, project.cuid, input);

      expect(fake.sent).toHaveLength(1);
      expect(fake.sent[0]!.path).toBe("/v3/backlinks/backlinks/live");
      expect(fake.sent[0]!.body).toMatchObject({
        target: "example.com",
        mode: "one_per_domain",
        include_subdomains: true,
        order_by: ["domain_from_rank,asc", "url_from,asc", "url_to,asc"],
        limit: 100,
        offset: 100,
        filters: [
          ["backlink_spam_score", "<", 40],
          "and",
          ["url_from", "regex", "(?i)org"],
          "and",
          ["domain_from_rank", ">=", 10],
        ],
      });
      expect(fake.refused).toHaveLength(0);
      expect(first.rows).toHaveLength(100);
      expect(first.total).toBe(273); // ranks 10..100, three links each
      expect(first).toMatchObject({
        page: 2,
        pageSize: 100,
        cached: false,
        spamFiltered: true,
      });
      const ranks = first.rows.map((row) => row.sourceDomainRank!);
      expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);

      const again = await tables.listBacklinks(owner.id, project.cuid, input);
      expect(fake.sent).toHaveLength(1);
      expect(again.cached).toBe(true);
      expect(again.costUsd).toBe(0);
      expect(again.rows).toEqual(first.rows);
      expect(await ledgerSum()).toBeCloseTo(first.costUsd!, 8);
    });
  });

  it("shows one row for a domain with 14 links, and the expansion lists the same 14", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = [
        ...linksFrom("big.org", 14, { domain_from_rank: 80 }),
        ...linksFrom("small.org", 1, { domain_from_rank: 20 }),
      ];

      const overview = await tables.listBacklinks(
        owner.id,
        project.cuid,
        TARGET,
      );
      expect(overview.mode).toBe("one_per_domain");
      expect(overview.rows).toHaveLength(2);
      expect(overview.rows[0]).toMatchObject({
        sourceDomain: "big.org",
        domainLinks: 14,
      });

      const expansion = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        sourceDomain: "big.org",
      });
      expect(fake.sent[1]!.body).toMatchObject({
        mode: "as_is",
        filters: expect.arrayContaining([["domain_from", "=", "big.org"]]),
      });
      expect(expansion.rows).toHaveLength(14);
      expect(expansion.total).toBe(14);

      const all = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        mode: "all",
      });
      expect(all.total).toBe(15);
      expect(
        all.rows.filter((row) => row.sourceDomain === "big.org"),
      ).toHaveLength(14);
    });
  });

  it("hides spam links by default and shows them when the switch is on", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const hidden = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        mode: "all",
      });
      const shown = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        mode: "all",
        includeSpam: true,
      });
      expect(hidden.spamFiltered).toBe(true);
      expect(hidden.rows.some((r) => r.sourceDomain === "spam.biz")).toBe(
        false,
      );
      expect(shown.spamFiltered).toBe(false);
      expect(
        shown.rows.filter((r) => r.sourceDomain === "spam.biz"),
      ).toHaveLength(3);
      expect(shown.total).toBe(hidden.total! + 3);
    });
  });

  it("applies lost, broken and follow filters at the provider", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = [
        makeLink({ url_from: "https://a.org/1", domain_from: "a.org" }),
        makeLink({
          url_from: "https://b.org/1",
          domain_from: "b.org",
          is_lost: true,
        }),
        makeLink({
          url_from: "https://c.org/1",
          domain_from: "c.org",
          is_broken: true,
        }),
        makeLink({
          url_from: "https://d.org/1",
          domain_from: "d.org",
          dofollow: false,
        }),
      ];
      const rowsOf = async (filters: object) =>
        (
          await tables.listBacklinks(owner.id, project.cuid, {
            ...TARGET,
            mode: "all",
            filters,
          })
        ).rows.map((r) => r.sourceDomain);

      expect(await rowsOf({})).toEqual(
        expect.arrayContaining(["a.org", "b.org", "c.org", "d.org"]),
      );
      expect(await rowsOf({ hideLost: true })).not.toContain("b.org");
      expect(await rowsOf({ hideBroken: true })).not.toContain("c.org");
      expect(await rowsOf({ follow: "nofollow" })).toEqual(["d.org"]);
      expect(await rowsOf({ follow: "follow" })).not.toContain("d.org");
      expect(fake.refused).toHaveLength(0);
    });
  });

  it("flags lost, new and broken links on the rows", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = [makeLink({ is_lost: true, is_new: false, links_count: 3 })];
      const result = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        mode: "all",
      });
      expect(result.rows[0]).toMatchObject({
        isLost: true,
        isNew: false,
        linksCount: 3,
      });
    });
  });

  it("refuses a folder, and a page beyond the offset limit, before any call", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      expect(
        await failure(() =>
          tables.listBacklinks(owner.id, project.cuid, {
            target: "example.com/blog/",
            scope: "folder",
          }),
        ),
      ).toMatchObject({ statusCode: 400 });
      expect(
        await failure(() =>
          tables.listBacklinks(owner.id, project.cuid, {
            ...TARGET,
            page: 402,
            pageSize: 50,
          }),
        ),
      ).toMatchObject({ statusCode: 400, data: { code: "page_too_deep" } });
      // The last page the offset limit reaches is allowed.
      await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        page: 401,
        pageSize: 50,
      });
      expect(fake.sent).toHaveLength(1);
      expect(fake.sent[0]!.body.offset).toBe(20_000);
      expect(fake.refused).toHaveLength(0);
    });
  });

  it("answers 400 for every invalid parameter and sends nothing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const bad: Record<string, object> = {
        tooManyTerms: {
          filters: { include: Array.from({ length: 11 }, (_, i) => `t${i}`) },
        },
        tooManyConditions: {
          filters: {
            include: ["a", "b", "c", "d", "g"],
            exclude: ["e", "f"],
            sourceDomainRank: { min: 1, max: 9 },
          },
        },
        longTerm: { filters: { include: ["x".repeat(201)] } },
        controlChar: { filters: { include: ["a\u0000b"] } },
        loneSurrogate: { filters: { exclude: ["a\uD800"] } },
        badSort: { sort: { key: "nope", dir: "asc" } },
        badDir: { sort: { key: "firstSeen", dir: "up" } },
        badPageSize: { pageSize: 25 },
        badPage: { page: 0 },
        fractionPage: { page: 1.5 },
        badMode: { mode: "one_per_anchor" },
        badRange: { filters: { spamScore: { min: "x" } } },
        badFollow: { filters: { follow: "maybe" } },
        badDomain: { sourceDomain: "https://x.org/path" },
        notAnObject: { filters: "none" },
      };
      for (const [name, extra] of Object.entries(bad)) {
        const error = await failure(() =>
          tables.listBacklinks(owner.id, project.cuid, { ...TARGET, ...extra }),
        );
        expect({ name, status: error.statusCode }).toEqual({
          name,
          status: 400,
        });
      }
      expect(fake.sent).toHaveLength(0);
      expect(fake.refused).toHaveLength(0);
      expect(await ledgerCount()).toBe(0);
    });
  });

  it("refuses a request above maxCostUsd without a call", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      expect(
        await failure(() =>
          tables.listBacklinks(owner.id, project.cuid, TARGET, {
            maxCostUsd: 0.001,
          }),
        ),
      ).toMatchObject({ statusCode: 422, data: { code: "cost_above_max" } });
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("keeps a 5 MB block readable from the cache", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = manyDomains(1000).map((l) => ({
        ...l,
        url_from: `${l.url_from}/${"p".repeat(2000)}`,
        anchor: "é".repeat(1000),
      }));
      fake.bloatBytes = 12_000;
      const first = await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        pageSize: 200,
      });
      expect(first.rows).toHaveLength(200);
      const hit = await tables.reopenBacklinkTable(
        owner.id,
        project.cuid,
        "links",
        { ...TARGET, pageSize: 200 },
      );
      expect(hit.rows).toEqual(first.rows);
      expect(fake.sent).toHaveLength(1);
    });
  });

  it("records the view in the history without making a second search", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        sort: { key: "spamScore", dir: "asc" },
        filters: { follow: "follow" },
        pageSize: 100,
      });
      await tables.listReferringDomains(owner.id, project.cuid, TARGET);
      const rows = await db
        .select()
        .from(researchSearches)
        .where(eq(researchSearches.projectId, project.id));
      expect(rows).toHaveLength(1);
      const params = rows[0]!.params as { view?: { tab: string } };
      expect(params.view?.tab).toBe("referring_domains");
    });
  });

  it("does not show amounts to an owner when the instance hides them", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await updateInstanceSettings("admin-1", {
        "spend.ownersSeeAmounts": false,
      });
      const result = await tables.listBacklinks(owner.id, project.cuid, TARGET);
      expect(result.costUsd).toBeNull();
      const estimate = await tables.estimateBacklinkTableRequest(
        owner.id,
        project.cuid,
        {
          ...TARGET,
          kind: "referring_domains",
        },
      );
      expect(estimate).toBeDefined();
    });
  });
});

describeIntegration("backlink referring domains and top pages", () => {
  it("lists the referring domains sorted and filtered at the provider", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const result = await tables.listReferringDomains(owner.id, project.cuid, {
        ...TARGET,
        sort: { key: "rank", dir: "desc" },
        filters: { rank: { min: 30 }, exclude: ["gamma"] },
      });
      expect(fake.sent[0]!.path).toBe("/v3/backlinks/referring_domains/live");
      expect(result.rows.map((r) => r.domain)).toEqual([
        "alpha.org",
        "beta.org",
        "delta.net",
      ]);
      expect(result.rows[0]).toMatchObject({
        backlinks: 3,
        referringPages: 3,
        rank: 60,
      });
      expect(fake.refused).toHaveLength(0);
    });
  });

  it("lists top pages with their status, only pages that have a link, and only broken ones on request", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.pageStatus = { "https://example.com/a": 404 };
      fake.pagesWithoutLinks = [
        { page: "https://example.com/never-linked", status: 200 },
      ];
      const all = await tables.listLinkedPages(owner.id, project.cuid, TARGET);
      expect(fake.sent[0]!.path).toBe("/v3/backlinks/domain_pages/live");
      expect(all.rows.map((r) => r.url)).not.toContain(
        "https://example.com/never-linked",
      );
      expect(
        all.rows.find((r) => r.url === "https://example.com/a"),
      ).toMatchObject({
        providerStatus: 404,
        backlinks: 5,
        referringDomains: 5,
      });
      expect(all.isOwnDomain).toBe(true);

      const broken = await tables.listLinkedPages(owner.id, project.cuid, {
        ...TARGET,
        filters: { onlyBroken: true },
      });
      expect(broken.rows.map((r) => r.url)).toEqual(["https://example.com/a"]);
    });
  });

  it("refuses a single address for the top pages", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      expect(
        await failure(() =>
          tables.listLinkedPages(owner.id, project.cuid, {
            target: "https://example.com/a",
            scope: "url",
          }),
        ),
      ).toMatchObject({
        statusCode: 400,
        data: { code: "scope_not_supported" },
      });
      expect(fake.sent).toHaveLength(0);
    });
  });
});

describeIntegration("backlink estimate and reopen", () => {
  it("estimates a page at 0 once the cache holds it, and reopens it without a call or a ledger entry", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const before = await tables.estimateBacklinkTableRequest(
        owner.id,
        project.cuid,
        {
          ...TARGET,
          kind: "links",
        },
      );
      expect(before).toMatchObject({ cached: false });
      expect(before.maxUsd).toBeGreaterThan(0);
      expect(fake.sent).toHaveLength(0);

      await tables.listBacklinks(owner.id, project.cuid, TARGET);
      const spent = await ledgerSum();
      const after = await tables.estimateBacklinkTableRequest(
        owner.id,
        project.cuid,
        {
          ...TARGET,
          kind: "links",
        },
      );
      expect(after).toMatchObject({ cached: true, expectedUsd: 0, maxUsd: 0 });

      const reopened = await tables.reopenBacklinkTable(
        owner.id,
        project.cuid,
        "links",
        TARGET,
      );
      expect(reopened.cached).toBe(true);
      expect(reopened.costUsd).toBe(0);
      expect(fake.sent).toHaveLength(1);
      expect(await ledgerSum()).toBeCloseTo(spent, 10);
    });
  });

  it("answers an expired page with 409", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      expect(
        await failure(() =>
          tables.reopenBacklinkTable(owner.id, project.cuid, "pages", TARGET),
        ),
      ).toMatchObject({ statusCode: 409, data: { code: "result_expired" } });
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("prices 'Alle laden' by block, cut at the row cap and at the offset limit", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const links = await tables.estimateBacklinkTableRequest(
        owner.id,
        project.cuid,
        {
          ...TARGET,
          kind: "load_all",
          table: "links",
          rows: 60_000,
        },
      );
      expect(links).toMatchObject({
        rows: 50_000,
        blocks: 100,
        cut: true,
        cutReason: "row_cap",
        cachedBlocks: 0,
      });
      const pages = await tables.estimateBacklinkTableRequest(
        owner.id,
        project.cuid,
        {
          ...TARGET,
          kind: "load_all",
          table: "pages",
          rows: 40_000,
        },
      );
      expect(pages).toMatchObject({ cut: true, cutReason: "offset_limit" });
      expect(fake.sent).toHaveLength(0);
    });
  });
});

describeIntegration("backlink 'Alle laden' and export", () => {
  const ALL = {
    ...TARGET,
    table: "links" as const,
    load: "all" as const,
    format: "csv" as const,
    locale: "en" as const,
    maxCostUsd: 10,
  };

  it("chains the blocks by token, reads the file back from the cache and bills what the ledger holds", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = manyDomains(1200);
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1200,
      });

      expect(file.rows).toBe(1200);
      expect(file.total).toBe(1200);
      expect(file.truncated).toBe(false);
      expect(fake.sent).toHaveLength(3);
      expect(fake.sent[0]!.body).not.toHaveProperty("search_after_token");
      expect(fake.sent[1]!.body.search_after_token).toEqual(expect.any(String));
      expect(fake.sent[1]!.body).toMatchObject({ limit: 500, offset: 0 });
      expect(fake.sent[2]!.body.search_after_token).toEqual(expect.any(String));
      expect(fake.refused).toHaveLength(0);
      expect(file.costUsd).toBeCloseTo(await ledgerSum(), 8);
      expect(file.body.split("\r\n").filter(Boolean)).toHaveLength(1201);

      // The token chain stays readable: the same export again pays nothing.
      const again = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1200,
      });
      expect(again.rows).toBe(1200);
      expect(fake.sent).toHaveLength(3);
      expect(again.costUsd).toBe(0);
    });
  });

  it("refuses a run above maxCostUsd before the first call", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = manyDomains(1200);
      expect(
        await failure(() =>
          exporter.exportBacklinkTable(owner.id, project.cuid, {
            ...ALL,
            rows: 1200,
            maxCostUsd: 0.05,
          }),
        ),
      ).toMatchObject({ statusCode: 422, data: { code: "cost_above_max" } });
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("stops at the first failed block, keeps the rows loaded, charges the failure and says what is missing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = manyDomains(1200);
      fake.failCall = { 1: 50000 };
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1200,
      });
      expect(file.rows).toBe(500);
      expect(file.truncated).toBe(true);
      expect(file.missing).toBe(700);
      expect(file.stop).toMatchObject({ block: 2 });
      expect(fake.sent).toHaveLength(2);
      expect(file.body).toContain(
        "Incomplete: 500 of 1200 rows loaded, 700 missing",
      );
      // The ledger holds the loaded block and the billed failure; the file's cost is the same.
      expect(file.costUsd).toBeCloseTo(await ledgerSum(), 8);
      expect(await ledgerSum()).toBeGreaterThan(0.024 * 2);

      // The failed block may have been billed: an identical retry does not call again.
      fake.failCall = {};
      const retry = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1200,
      });
      expect(retry.rows).toBe(500);
      expect(retry.stop).toMatchObject({ block: 2 });
      expect(fake.sent).toHaveLength(2);
      expect(await ledgerSum()).toBeCloseTo(file.costUsd!, 8);
    });
  });

  it("returns the loaded rows and says so when the spend limit is reached halfway", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = manyDomains(1200);
      await setProjectSpendLimit("admin-1", project.cuid, 0.07);
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1200,
      });
      expect(file.truncated).toBe(true);
      expect(file.rows).toBeGreaterThan(0);
      expect(file.rows).toBeLessThan(1200);
      expect(file.stop?.code).toBe("spend_limit_reached");
      expect(file.body).toContain("Incomplete");
      expect(await ledgerSum()).toBeLessThanOrEqual(0.07 + 1e-9);
    });
  });

  it("pays once for two identical runs started together", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = manyDomains(1200);
      fake.beforeAnswer = () =>
        new Promise((resolve) => setTimeout(resolve, 20));
      const [a, b] = await Promise.all([
        exporter.exportBacklinkTable(owner.id, project.cuid, {
          ...ALL,
          rows: 1200,
        }),
        exporter.exportBacklinkTable(owner.id, project.cuid, {
          ...ALL,
          rows: 1200,
        }),
      ]);
      expect(a.rows).toBe(1200);
      expect(b.rows).toBe(1200);
      expect(fake.sent).toHaveLength(3);
      const paid = (await db.select().from(providerCostEntries)).filter(
        (row) => Number(row.costUsd) > 0,
      );
      expect(paid).toHaveLength(3);
    });
  });

  it("does not pay twice for a timeout and does not buy the next block", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = manyDomains(1200);
      fake.timeoutCall = new Set([1]);
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 1200,
      });
      expect(file.rows).toBe(500);
      expect(file.stop).toMatchObject({ block: 2 });
      expect(fake.sent).toHaveLength(2);
    });
  });

  it("loads referring domains past one block by offset and stops at the offset limit", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      // Referring domains are main domains: each link needs its own.
      fake.links = manyDomains(2500).map((l, i) => ({
        ...l,
        domain_from: `d${i}.org`,
      }));
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...TARGET,
        table: "referring_domains",
        load: "all",
        format: "tsv",
        locale: "de",
        rows: 2500,
        maxCostUsd: 10,
      });
      expect(file.rows).toBe(2500);
      expect(fake.sent.map((s) => s.body.offset)).toEqual([0, 1000, 2000]);
      expect(fake.refused).toHaveLength(0);
    });
  });

  it("exports only the loaded pages from the cache: no call, no ledger entry", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.links = manyDomains(300);
      await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        page: 1,
        pageSize: 100,
      });
      await tables.listBacklinks(owner.id, project.cuid, {
        ...TARGET,
        page: 2,
        pageSize: 100,
      });
      const sent = fake.sent.length;
      const spent = await ledgerSum();
      const entries = await ledgerCount();
      delete process.env.DATAFORSEO_LOGIN;
      delete process.env.DATAFORSEO_PASSWORD;

      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...TARGET,
        pageSize: 100,
        table: "links",
        load: "loaded",
        pages: [1, 2],
        format: "csv",
        locale: "de",
      });
      expect(file.rows).toBe(200);
      expect(fake.sent).toHaveLength(sent);
      expect(await ledgerCount()).toBe(entries);
      expect(await ledgerSum()).toBeCloseTo(spent, 10);

      expect(
        await failure(() =>
          exporter.exportBacklinkTable(owner.id, project.cuid, {
            ...TARGET,
            pageSize: 100,
            table: "links",
            load: "loaded",
            pages: [3],
            format: "csv",
            locale: "de",
          }),
        ),
      ).toMatchObject({ statusCode: 409, data: { code: "result_expired" } });
    });
  });

  it("writes foreign text as data: formula guard, markup literal, full length", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const long = "z".repeat(600);
      fake.links = [
        makeLink({
          anchor: "=1+1",
          domain_from: "a.org",
          url_from: "https://a.org/1",
        }),
        makeLink({
          anchor: "<script>alert(1)</script>",
          domain_from: "b.org",
          url_from: "https://b.org/1",
        }),
        makeLink({
          anchor: long,
          domain_from: "c.org",
          url_from: "https://c.org/1",
        }),
        makeLink({
          anchor: "bi‮dden\u0000",
          domain_from: "d.org",
          url_from: "https://d.org/1",
        }),
      ];
      const file = await exporter.exportBacklinkTable(owner.id, project.cuid, {
        ...ALL,
        rows: 4,
      });
      expect(file.body).toContain("'=1+1");
      expect(file.body).toContain("<script>alert(1)</script>");
      expect(file.body).toContain(long);
      expect(file.body).toContain("bidden");
      expect(file.body).not.toContain("‮");
    });
  });
});

describeIntegration("backlink fix list", () => {
  const FIX = {
    ...TARGET,
    table: "broken_pages" as const,
    load: "all" as const,
    format: "csv" as const,
    locale: "en" as const,
    rows: 100,
    maxCostUsd: 10,
  };

  it("joins the broken pages with the project's own status despite scheme, www, slash and encoding", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const checked = new Date("2026-12-01T10:00:00.000Z");
      await makePage({
        projectId: project.id,
        url: "http://www.example.com/gone/",
        statusCode: 410,
        lastStatusCheckAt: checked,
      });
      await makePage({
        projectId: project.id,
        url: "https://example.com/café",
        statusCode: 200,
        lastStatusCheckAt: new Date("2026-12-02T10:00:00.000Z"),
      });
      fake.links = [
        ...linksFrom("a.org", 12, {}, ["https://example.com/gone"]),
        ...linksFrom("b.org", 5, {}, ["https://example.com/caf%C3%A9"]),
        ...linksFrom("c.org", 2, {}, ["https://example.com/unknown"]),
        ...linksFrom("d.org", 9, {}, ["https://example.com/healthy"]),
      ];
      fake.pageStatus = {
        "https://example.com/gone": 404,
        "https://example.com/caf%C3%A9": 404,
        "https://example.com/unknown": 500,
      };
      const file = await exporter.exportBacklinkTable(
        owner.id,
        project.cuid,
        FIX,
      );
      const lines = file.body.replace("﻿", "").split("\r\n").filter(Boolean);
      expect(lines).toHaveLength(4); // header and three broken pages, not the healthy one
      const gone = lines.find((l) => l.includes("/gone"))!;
      expect(gone).toContain("404");
      expect(gone).toContain("410");
      expect(gone).toContain("2026-12-01");
      expect(gone).toContain(",12,");
      const cafe = lines.find((l) => l.includes("caf"))!;
      expect(cafe).toContain("200");
      expect(cafe).toContain("2026-12-02");
      const unknown = lines.find((l) => l.includes("/unknown"))!;
      expect(unknown).toContain("500");
      expect(unknown).not.toContain("2026");
    });
  });

  it("exists only for the project's own domain", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      expect(
        await failure(() =>
          exporter.exportBacklinkTable(owner.id, project.cuid, {
            ...FIX,
            target: "other.org",
          }),
        ),
      ).toMatchObject({ statusCode: 400, data: { code: "not_own_domain" } });
      expect(fake.sent).toHaveLength(0);
    });
  });

  describe("old results stay viewable", () => {
    it("reopens every table page after the cache time, stale, without a call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const first = {
          links: await tables.listBacklinks(owner.id, project.cuid, TARGET),
          referring_domains: await tables.listReferringDomains(
            owner.id,
            project.cuid,
            TARGET,
          ),
          pages: await tables.listLinkedPages(owner.id, project.cuid, TARGET),
        };
        await ageAnswers();
        const [oldest] = await storedFetchTimes();
        const calls = fake.sent.length;
        const spent = await ledgerSum();

        for (const table of ["links", "referring_domains", "pages"] as const) {
          expect(first[table].stale, table).toBe(false);
          const opened = await tables.reopenBacklinkTable(
            owner.id,
            project.cuid,
            table,
            TARGET,
          );
          expect(opened, table).toMatchObject({
            stale: true,
            cached: true,
            costUsd: 0,
            rows: first[table].rows,
            total: first[table].total,
            searchCuid: first[table].searchCuid,
          });
          expect(opened.fetchedAt >= oldest!, table).toBe(true);
        }
        expect(fake.sent).toHaveLength(calls);
        expect(await ledgerSum()).toBe(spent);
      });
    });

    it("never prices an expired page at zero, pays it again and then shows it fresh", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await tables.listBacklinks(owner.id, project.cuid, TARGET);
        await ageAnswers();
        const calls = fake.sent.length;

        const estimate = await tables.estimateBacklinkTableRequest(
          owner.id,
          project.cuid,
          { ...TARGET, kind: "links" },
        );
        expect(estimate).toMatchObject({ cached: false });
        const loadAll = await tables.estimateBacklinkTableRequest(
          owner.id,
          project.cuid,
          {
            ...TARGET,
            kind: "load_all",
            table: "links",
            rows: 100,
          },
        );
        expect(loadAll).toMatchObject({ cached: false, cachedBlocks: 0 });
        const again = await tables.listBacklinks(
          owner.id,
          project.cuid,
          TARGET,
        );

        expect(again).toMatchObject({ cached: false, stale: false });
        expect(fake.sent).toHaveLength(calls + 1);
        expect(
          await tables.reopenBacklinkTable(
            owner.id,
            project.cuid,
            "links",
            TARGET,
          ),
        ).toMatchObject({ stale: false });
      });
    });

    it("exports the loaded pages of an old result with the date of the data", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const first = await tables.listBacklinks(
          owner.id,
          project.cuid,
          TARGET,
        );
        await ageAnswers();
        const [oldest] = await storedFetchTimes();
        const calls = fake.sent.length;

        const file = await exporter.exportBacklinkTable(
          owner.id,
          project.cuid,
          {
            ...TARGET,
            table: "links",
            load: "loaded",
            pages: [1],
            format: "csv",
            locale: "en",
          },
        );

        expect(file.rows).toBe(first.rows.length);
        expect(file.fileName).toContain(`-${oldest!.slice(0, 10)}.csv`);
        expect(fake.sent).toHaveLength(calls);
      });
    });

    it("keeps summary, history and the viewed page readable after 'Alle laden' with more blocks than a search keeps", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.links = manyDomains(65);
        const overview = await backlinks.getBacklinkOverview(
          owner.id,
          project.cuid,
          TARGET,
        );
        const page = await tables.listBacklinks(owner.id, project.cuid, TARGET);
        const before = fake.sent.length;
        const rows = BACKLINK_TABLE_LIMITS.blockRows.links;
        // One row per block: many blocks without tens of thousands of rows.
        BACKLINK_TABLE_LIMITS.blockRows.links = 1;
        try {
          await exporter.exportBacklinkTable(owner.id, project.cuid, {
            ...TARGET,
            table: "links",
            load: "all",
            rows: 65,
            maxCostUsd: 100,
            format: "csv",
            locale: "en",
          });
        } finally {
          BACKLINK_TABLE_LIMITS.blockRows.links = rows;
        }
        expect(fake.sent.length - before).toBeGreaterThan(60);

        await ageAnswers();
        await runDailyMaintenance(new Date());
        // Nothing is left that no one can open: summary, history and the page.
        expect(await db.select().from(providerResponseCache)).toHaveLength(3);
        const calls = fake.sent.length;
        const spent = await ledgerSum();

        const reopened = await backlinks.reopenBacklinkOverview(
          owner.id,
          project.cuid,
          TARGET,
        );
        expect(reopened.missing).toEqual([]);
        expect(reopened.summary).toMatchObject({ stale: true });
        expect(reopened.history).toMatchObject({ stale: true });
        expect(overview.summary).not.toBeNull();
        expect(
          await tables.reopenBacklinkTable(
            owner.id,
            project.cuid,
            "links",
            TARGET,
          ),
        ).toMatchObject({ rows: page.rows, stale: true, costUsd: 0 });
        expect(fake.sent).toHaveLength(calls);
        expect(await ledgerSum()).toBe(spent);
      });
    });
  });
});
