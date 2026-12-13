import { and, asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  indexnowKeys,
  indexnowSubmissions,
  indexnowUrlState,
} from "#server/db/schema.postgres";
import { asSystem } from "#server/services/context";
import type { ServiceError } from "#server/services/errors";
import { makePage, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  INDEXNOW_ENDPOINT,
  INDEXNOW_FALLBACK_ENDPOINT,
} from "~~/shared/utils/indexnow";

import { runAutoSubmit, pruneOldSubmissions } from "../auto-submit";
import {
  createKey,
  deleteKey,
  getOverview,
  listSubmissions,
  updateSettings,
  verifyHosts,
} from "../key";
import { recordSitemapCrawl } from "../sitemap-state";
import { previewSubmission, submitUrls, type IndexNowDeps } from "../submit";
import type { IndexNowTransportResult } from "../transport";
import type { KeyFileCheck } from "../verify";
import { recordSuccessfulSitemapCrawl } from "#server/services/sitemaps/write";

const queueMocks = vi.hoisted(() => ({ add: vi.fn(async () => undefined) }));
vi.mock("#server/workers/queues", () => ({
  queues: { indexnowAutoSubmit: { add: queueMocks.add } },
}));

type Call = {
  endpoint: string;
  body: { host: string; key: string; keyLocation: string; urlList: string[] };
};

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-12-01T10:00:00.000Z");

/** The two outside effects, recorded. Nothing here can reach a network. */
function fakes(start: Date = T0) {
  let clock = start;
  const calls: Call[] = [];
  const checks: string[] = [];
  const answers: Array<IndexNowTransportResult> = [];
  /** A host's key file is found unless it is listed here with its error. */
  const broken = new Map<string, KeyFileCheck>();

  const deps: IndexNowDeps = {
    transport: async (endpoint, body) => {
      calls.push({ endpoint, body });
      return answers.shift() ?? { status: 200, failure: null };
    },
    verifyKeyFile: async (host) => {
      checks.push(host);
      return broken.get(host) ?? { ok: true };
    },
    now: () => clock,
  };

  return {
    deps,
    calls,
    checks,
    answers,
    broken,
    setNow: (date: Date) => {
      clock = date;
    },
    advanceDays: (days: number) => {
      clock = new Date(clock.getTime() + days * DAY);
    },
  };
}

const urls = (count: number, host = "example.com", prefix = "p") =>
  Array.from({ length: count }, (_, i) => `https://${host}/${prefix}${i}`);

async function submissionsOf(projectId: number) {
  return db
    .select()
    .from(indexnowSubmissions)
    .where(eq(indexnowSubmissions.projectId, projectId))
    .orderBy(asc(indexnowSubmissions.id));
}

async function stateOf(projectId: number, url: string) {
  const [row] = await db
    .select()
    .from(indexnowUrlState)
    .where(
      and(
        eq(indexnowUrlState.projectId, projectId),
        eq(indexnowUrlState.url, url),
      ),
    );
  return row;
}

async function reject(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

describeIntegration("IndexNow", () => {
  let userA: string;
  let userB: string;
  let A: { id: number; cuid: string };
  let B: { id: number; cuid: string };

  beforeEach(async () => {
    queueMocks.add.mockClear();
    await withCleanDb(async () => {
      userA = (await makeUser({ id: "indexnow-user-a" })).id;
      userB = (await makeUser({ id: "indexnow-user-b" })).id;
      A = await makeProject({
        userId: userA,
        cuid: "indexnow-a",
        rootUrl: "https://example.com",
      });
      B = await makeProject({
        userId: userB,
        cuid: "indexnow-b",
        rootUrl: "https://other.example",
      });
    });
  });

  /** A key whose bare host is confirmed, and `www` too when asked. */
  async function readyProject(
    f: ReturnType<typeof fakes>,
    { www = false }: { www?: boolean } = {},
  ) {
    await createKey(userA, A.cuid);
    if (!www) f.broken.set("www.example.com", { ok: false, error: "http_404" });
    await verifyHosts(userA, A.cuid, f.deps);
    f.checks.length = 0;
  }

  describe("key and verification", () => {
    it("creates one key of 32 lower-case hex characters and refuses a second", async () => {
      const overview = await createKey(userA, A.cuid);

      expect(overview.key).toMatch(/^[a-f0-9]{32}$/);
      expect(overview.fileName).toBe(`${overview.key}.txt`);
      expect(overview.fileContent).toBe(overview.key);
      expect(overview.hosts.map((host) => host.host)).toEqual([
        "example.com",
        "www.example.com",
      ]);
      expect(overview.hosts[0]?.fileUrl).toBe(
        `https://example.com/${overview.key}.txt`,
      );

      const second = await reject(createKey(userA, A.cuid));
      expect(second.statusCode).toBe(409);
      const [row] = await db.select().from(indexnowKeys);
      expect(row?.key).toBe(overview.key);
    });

    it("gives every project its own key", async () => {
      const a = await createKey(userA, A.cuid);
      const b = await createKey(userB, B.cuid);

      expect(a.key).not.toBe(b.key);
    });

    it("verifies each host on its own", async () => {
      const f = fakes();
      await createKey(userA, A.cuid);
      f.broken.set("www.example.com", { ok: false, error: "http_404" });

      const overview = await verifyHosts(userA, A.cuid, f.deps);

      expect(f.checks).toEqual(["example.com", "www.example.com"]);
      expect(overview.hosts).toMatchObject([
        {
          host: "example.com",
          verifiedAt: T0.toISOString(),
          lastCheckedAt: T0.toISOString(),
          lastError: null,
        },
        {
          host: "www.example.com",
          verifiedAt: null,
          lastCheckedAt: T0.toISOString(),
          lastError: "http_404",
        },
      ]);
    });

    it("keeps the first verification time when a host is verified again", async () => {
      const f = fakes();
      await createKey(userA, A.cuid);
      await verifyHosts(userA, A.cuid, f.deps);
      f.advanceDays(2);

      const overview = await verifyHosts(userA, A.cuid, f.deps);

      expect(overview.hosts[0]?.verifiedAt).toBe(T0.toISOString());
      expect(overview.hosts[0]?.lastCheckedAt).toBe(
        new Date(T0.getTime() + 2 * DAY).toISOString(),
      );
    });

    it("removes the key and the URL state but keeps the log", async () => {
      const f = fakes();
      await readyProject(f);
      await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(2) },
        f.deps,
      );

      await deleteKey(userA, A.cuid);

      expect(await db.select().from(indexnowKeys)).toHaveLength(0);
      expect(await db.select().from(indexnowUrlState)).toHaveLength(0);
      expect(await submissionsOf(A.id)).toHaveLength(1);
      expect((await reject(deleteKey(userA, A.cuid))).statusCode).toBe(404);
    });

    it("says when the key was made and what was sent lately", async () => {
      const f = fakes();
      await readyProject(f);
      expect(await getOverview(userA, A.cuid, f.deps)).toMatchObject({
        keyCreatedAt: expect.any(String),
        lastSubmissionAt: null,
        urlsLast7Days: 0,
      });

      await submitUrls(
        userA,
        A.cuid,
        {
          source: "pasted",
          urls: ["https://example.com/a", "https://example.com/b"],
        },
        f.deps,
      );
      const after = await getOverview(userA, A.cuid, f.deps);
      expect(after.urlsLast7Days).toBe(2);
      expect(after.lastSubmissionAt).not.toBeNull();
    });

    it("reports an unconfigured project without a key", async () => {
      const overview = await getOverview(userA, A.cuid);

      expect(overview).toMatchObject({
        configured: false,
        key: null,
        fileName: null,
        settings: { autoSubmit: false, autoDailyCap: 500 },
      });
      expect(overview.hosts.map((host) => host.host)).toEqual([
        "example.com",
        "www.example.com",
      ]);
    });
  });

  describe("submitting needs a confirmed key file", () => {
    it("refuses with 409 and sends nothing while no host is verified", async () => {
      const f = fakes();
      await createKey(userA, A.cuid);

      const error = await reject(
        submitUrls(userA, A.cuid, { source: "pasted", urls: urls(3) }, f.deps),
      );

      expect(error.statusCode).toBe(409);
      expect(error.data).toMatchObject({ reason: "no_verified_host" });
      expect(f.calls).toHaveLength(0);
      expect(f.checks).toHaveLength(0);
      expect(await submissionsOf(A.id)).toHaveLength(0);
    });

    it("refuses with 409 and sends nothing without a key", async () => {
      const f = fakes();

      const error = await reject(
        submitUrls(userA, A.cuid, { source: "pasted", urls: urls(1) }, f.deps),
      );

      expect(error.statusCode).toBe(409);
      expect(error.data).toMatchObject({ reason: "no_key" });
      expect(f.calls).toHaveLength(0);
    });

    it("drops a verification that no longer holds and refuses, after 24 hours", async () => {
      const f = fakes();
      await readyProject(f);
      f.advanceDays(2);
      f.broken.set("example.com", { ok: false, error: "key_mismatch" });

      const error = await reject(
        submitUrls(userA, A.cuid, { source: "pasted", urls: urls(1) }, f.deps),
      );

      expect(error.statusCode).toBe(409);
      expect(f.checks).toEqual(["example.com"]);
      expect(f.calls).toHaveLength(0);
      const overview = await getOverview(userA, A.cuid);
      expect(overview.hosts[0]).toMatchObject({
        verifiedAt: null,
        lastError: "key_mismatch",
      });
    });

    it.each([
      ["a timeout", "timeout"],
      ["a failed fetch", "fetch_failed"],
      ["a 5xx", "http_503"],
      ["too many requests", "http_429"],
    ])(
      "keeps a verification when the re-check meets %s, and tries again next time",
      async (_label, error) => {
        const f = fakes();
        await readyProject(f);
        f.advanceDays(2);
        f.broken.set("example.com", { ok: false, error } as KeyFileCheck);

        const result = await submitUrls(
          userA,
          A.cuid,
          { source: "pasted", urls: urls(1) },
          f.deps,
        );

        expect(result.sent).toBe(1);
        const host = (await getOverview(userA, A.cuid)).hosts[0];
        expect(host?.verifiedAt).not.toBeNull();
        expect(host?.lastError).toBe(error);

        // The check is still due: a file that is back clears the note.
        f.broken.clear();
        await submitUrls(
          userA,
          A.cuid,
          { source: "pasted", urls: urls(1, "example.com", "q") },
          f.deps,
        );
        expect(f.checks).toEqual(["example.com", "example.com"]);
        expect(
          (await getOverview(userA, A.cuid)).hosts[0]?.lastError,
        ).toBeNull();
      },
    );

    it.each(["http_404", "http_403", "key_mismatch", "not_text_plain"])(
      "drops a verification when the re-check finds %s",
      async (error) => {
        const f = fakes();
        await readyProject(f);
        f.advanceDays(2);
        f.broken.set("example.com", { ok: false, error } as KeyFileCheck);

        const refused = await reject(
          submitUrls(
            userA,
            A.cuid,
            { source: "pasted", urls: urls(1) },
            f.deps,
          ),
        );

        expect(refused.statusCode).toBe(409);
        expect(
          (await getOverview(userA, A.cuid)).hosts[0]?.verifiedAt,
        ).toBeNull();
      },
    );

    it("does not look at the key file again within 24 hours", async () => {
      const f = fakes();
      await readyProject(f);
      f.setNow(new Date(T0.getTime() + 23 * 60 * 60 * 1000));

      await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(1) },
        f.deps,
      );

      expect(f.checks).toHaveLength(0);
      expect(f.calls).toHaveLength(1);
    });

    it("looks again after 24 hours and sends when the file is still there", async () => {
      const f = fakes();
      await readyProject(f);
      f.advanceDays(2);

      const result = await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(1) },
        f.deps,
      );

      expect(f.checks).toEqual(["example.com"]);
      expect(result.sent).toBe(1);
    });
  });

  describe("which URLs are sent", () => {
    it("sends the verified host's URL and skips the www and the foreign one, with reasons", async () => {
      const f = fakes();
      await readyProject(f);

      const result = await submitUrls(
        userA,
        A.cuid,
        {
          source: "pasted",
          urls: [
            "https://example.com/a",
            "https://www.example.com/b",
            "https://other.example/c",
          ],
        },
        f.deps,
      );

      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]?.body.urlList).toEqual(["https://example.com/a"]);
      expect(result.sent).toBe(1);
      expect(result.skipped).toEqual([
        { url: "https://www.example.com/b", reason: "host_not_verified" },
        { url: "https://other.example/c", reason: "foreign_host" },
      ]);
      const [row] = await submissionsOf(A.id);
      expect(row).toMatchObject({
        urlCount: 1,
        skippedCount: 2,
        skipped: result.skipped,
      });
    });

    it("sends the key and its location from the project row, one request per host", async () => {
      const f = fakes();
      await readyProject(f, { www: true });
      const key = (await getOverview(userA, A.cuid)).key!;

      await submitUrls(
        userA,
        A.cuid,
        {
          source: "pasted",
          urls: ["https://example.com/a", "https://www.example.com/b"],
        },
        f.deps,
      );

      expect(f.calls).toHaveLength(2);
      expect(f.calls.map((call) => call.body)).toEqual([
        {
          host: "example.com",
          key,
          keyLocation: `https://example.com/${key}.txt`,
          urlList: ["https://example.com/a"],
        },
        {
          host: "www.example.com",
          key,
          keyLocation: `https://www.example.com/${key}.txt`,
          urlList: ["https://www.example.com/b"],
        },
      ]);
      expect(f.calls[0]?.endpoint).toBe(INDEXNOW_ENDPOINT);
    });

    it("deduplicates, drops fragments, and skips what is not an http(s) URL", async () => {
      const f = fakes();
      await readyProject(f);

      const result = await submitUrls(
        userA,
        A.cuid,
        {
          source: "pasted",
          urls: [
            "https://example.com/a",
            "https://example.com/a#top",
            "https://EXAMPLE.com/a",
            "ftp://example.com/b",
            "not a url",
            "https://example.com:8443/c",
          ],
        },
        f.deps,
      );

      expect(f.calls[0]?.body.urlList).toEqual(["https://example.com/a"]);
      expect(result.skipped).toEqual([
        { url: "ftp://example.com/b", reason: "invalid_url" },
        { url: "not a url", reason: "invalid_url" },
        { url: "https://example.com:8443/c", reason: "foreign_host" },
      ]);
    });

    it("sends 10,000 URLs in one request and refuses 10,001", async () => {
      const f = fakes();
      await readyProject(f);

      const ok = await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(10_000) },
        f.deps,
      );
      expect(ok.sent).toBe(10_000);
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]?.body.urlList).toHaveLength(10_000);

      const tooMany = await reject(
        submitUrls(
          userA,
          A.cuid,
          { source: "pasted", urls: urls(10_001, "example.com", "q") },
          f.deps,
        ),
      );
      expect(tooMany.statusCode).toBe(400);
      expect(tooMany.message).toContain("10000");
      expect(tooMany.data).toMatchObject({ limit: 10_000 });
      expect(f.calls).toHaveLength(1);
    });

    it("takes the URLs of selected pages, and only of this project's pages", async () => {
      const f = fakes();
      await readyProject(f);
      const mine = await makePage({
        projectId: A.id,
        url: "https://example.com/mine",
      });
      const theirs = await makePage({
        projectId: B.id,
        url: "https://example.com/theirs",
      });

      const result = await submitUrls(
        userA,
        A.cuid,
        { source: "selection", pageIds: [mine.id, theirs.id, 987_654] },
        f.deps,
      );

      expect(f.calls[0]?.body.urlList).toEqual(["https://example.com/mine"]);
      expect(result.sent).toBe(1);
    });

    it("refuses an empty submission", async () => {
      const f = fakes();
      await readyProject(f);

      const error = await reject(
        submitUrls(userA, A.cuid, { source: "pasted", urls: [] }, f.deps),
      );

      expect(error.statusCode).toBe(400);
      expect(f.calls).toHaveLength(0);
    });
  });

  describe("endpoints and the log", () => {
    it("logs an accepted request", async () => {
      const f = fakes();
      await readyProject(f);
      f.answers.push({ status: 202, failure: null });

      const result = await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(3) },
        f.deps,
      );

      expect(result.submissions).toMatchObject([
        { result: "accepted", responseStatus: 202, fallbackUsed: false },
      ]);
      const [row] = await submissionsOf(A.id);
      expect(row).toMatchObject({
        host: "example.com",
        source: "pasted",
        urlCount: 3,
        endpoint: INDEXNOW_ENDPOINT,
        responseStatus: 202,
        fallbackUsed: false,
        result: "accepted",
        error: null,
        requestedBy: userA,
      });
      const state = await stateOf(A.id, "https://example.com/p0");
      expect(state?.lastSubmittedAt?.toISOString()).toBe(T0.toISOString());
    });

    it("retries a 5xx exactly once at the fallback endpoint", async () => {
      const f = fakes();
      await readyProject(f);
      f.answers.push({ status: 503, failure: null });

      const result = await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(2) },
        f.deps,
      );

      expect(f.calls.map((call) => call.endpoint)).toEqual([
        INDEXNOW_ENDPOINT,
        INDEXNOW_FALLBACK_ENDPOINT,
      ]);
      expect(result.sent).toBe(2);
      const [row] = await submissionsOf(A.id);
      expect(row).toMatchObject({
        endpoint: INDEXNOW_FALLBACK_ENDPOINT,
        fallbackUsed: true,
        responseStatus: 200,
        result: "accepted",
      });
    });

    it("retries a network error and a timeout once, and logs the failure when both fail", async () => {
      const f = fakes();
      await readyProject(f);
      f.answers.push(
        { status: null, failure: "timeout" },
        { status: null, failure: "network_error" },
      );

      const result = await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(2) },
        f.deps,
      );

      expect(f.calls).toHaveLength(2);
      expect(result.sent).toBe(0);
      const [row] = await submissionsOf(A.id);
      expect(row).toMatchObject({
        responseStatus: null,
        fallbackUsed: true,
        result: "failed",
        error: "network_error",
      });
      // Nothing was accepted, so nothing is marked as sent.
      expect(await stateOf(A.id, "https://example.com/p0")).toBeUndefined();
    });

    it("logs a network failure of the first attempt that the fallback recovers from", async () => {
      const f = fakes();
      await readyProject(f);
      f.answers.push({ status: null, failure: "network_error" });

      await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(1) },
        f.deps,
      );

      const [row] = await submissionsOf(A.id);
      expect(row).toMatchObject({ result: "accepted", fallbackUsed: true });
    });

    it.each([
      [400, "bad_request"],
      [403, "key_invalid"],
      [422, "url_host_mismatch"],
      [429, "too_many_requests"],
    ])(
      "stores a %d as an answer with a reason and does not retry",
      async (status, error) => {
        const f = fakes();
        await readyProject(f);
        f.answers.push({ status, failure: null });

        const result = await submitUrls(
          userA,
          A.cuid,
          { source: "pasted", urls: urls(2) },
          f.deps,
        );

        expect(f.calls).toHaveLength(1);
        expect(result.sent).toBe(0);
        const [row] = await submissionsOf(A.id);
        expect(row).toMatchObject({
          responseStatus: status,
          fallbackUsed: false,
          result: "rejected",
          error,
        });
        expect(await stateOf(A.id, "https://example.com/p0")).toBeUndefined();
      },
    );

    it("pages the log, newest first, and expands the skipped list", async () => {
      const f = fakes();
      await readyProject(f);
      for (let i = 0; i < 3; i++) {
        f.advanceDays(0.01);
        await submitUrls(
          userA,
          A.cuid,
          {
            source: "pasted",
            urls: [`https://example.com/n${i}`, "https://foreign.test/x"],
          },
          f.deps,
        );
      }

      const first = await listSubmissions(userA, A.cuid, {
        limit: 2,
        offset: 0,
      });
      const rest = await listSubmissions(userA, A.cuid, {
        limit: 2,
        offset: 2,
      });

      expect(first.total).toBe(3);
      expect(first.items).toHaveLength(2);
      expect(rest.items).toHaveLength(1);
      expect(first.items[0]?.skipped).toEqual([
        { url: "https://foreign.test/x", reason: "foreign_host" },
      ]);
      const ids = [...first.items, ...rest.items].map((item) => item.id);
      expect(new Set(ids).size).toBe(3);
    });
  });

  describe("sitemap changes", () => {
    const entry = (path: string, lastmod: string | null = null) => ({
      url: `https://example.com/${path}`,
      lastmod,
    });

    /** What a daily crawl does with a project's sitemap. */
    async function crawl(
      f: ReturnType<typeof fakes>,
      entries: Array<{ url: string; lastmod: string | null; sitemap?: string }>,
      { complete = false }: { complete?: boolean } = {},
    ) {
      await recordSuccessfulSitemapCrawl(
        A.id,
        "https://example.com/sitemap.xml",
        entries,
      );
      return recordSitemapCrawl(asSystem("test"), A.id, entries, {
        now: f.deps.now(),
        complete,
      });
    }

    async function autoRun(f: ReturnType<typeof fakes>) {
      return runAutoSubmit(asSystem("test"), A.id, f.deps);
    }

    it("sends each new and changed URL once", async () => {
      const f = fakes();
      await readyProject(f);
      await updateSettings(userA, A.cuid, { autoSubmit: true });
      const base = [
        entry("a", "2026-11-01"),
        entry("b", "2026-11-01"),
        entry("c", "2026-11-01"),
      ];
      await crawl(f, base);
      // The three exist when automatic submit starts; they are the baseline.
      await updateSettings(userA, A.cuid, { autoSubmit: false });
      await updateSettings(userA, A.cuid, { autoSubmit: true });
      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 0 });
      expect(f.calls).toHaveLength(0);

      f.advanceDays(1);
      await crawl(f, [
        entry("a", "2026-12-02"), // changed
        entry("b", "2026-12-01"), // changed, older
        entry("c", "2026-11-01"),
        entry("n1"), // new
        entry("n2", "2026-12-01"),
        entry("n3"),
      ]);
      const outcome = await autoRun(f);

      expect(outcome).toMatchObject({ status: "done", sent: 5, deferred: 0 });
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]?.body.urlList.sort()).toEqual(
        ["a", "b", "n1", "n2", "n3"].map((p) => `https://example.com/${p}`),
      );
      const rows = await submissionsOf(A.id);
      expect(rows).toMatchObject([{ source: "auto", urlCount: 5 }]);
      expect(rows[0]?.requestedBy).toBeNull();

      // The same crawl again: nothing to say.
      f.advanceDays(1);
      await crawl(f, [
        entry("a", "2026-12-02"),
        entry("b", "2026-12-01"),
        entry("c", "2026-11-01"),
        entry("n1"),
        entry("n2", "2026-12-01"),
        entry("n3"),
      ]);
      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 0 });
      expect(f.calls).toHaveLength(1);
    });

    it("sends a URL again only when its date moves later", async () => {
      const f = fakes();
      await readyProject(f);
      await updateSettings(userA, A.cuid, { autoSubmit: true });
      await crawl(f, [entry("a", "2026-12-01")]); // the baseline
      await autoRun(f);
      expect(f.calls).toHaveLength(0);

      f.advanceDays(1);
      await crawl(f, [entry("a", "2026-12-01")]); // same date: no change
      await autoRun(f);
      f.advanceDays(1);
      await crawl(f, [entry("a", "2026-11-15")]); // earlier: no change
      await autoRun(f);
      expect(f.calls).toHaveLength(0);

      f.advanceDays(1);
      await crawl(f, [entry("a", "2026-12-05")]);
      await autoRun(f);
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]?.body.urlList).toEqual(["https://example.com/a"]);

      f.advanceDays(1);
      await crawl(f, [entry("a", "2026-12-05")]); // sent already
      await autoRun(f);
      f.advanceDays(1);
      await crawl(f, [entry("a", "2026-12-08")]);
      await autoRun(f);
      expect(f.calls).toHaveLength(2);
    });

    it("does not treat a sitemap that gains dates as all changed", async () => {
      const f = fakes();
      await readyProject(f);
      await crawl(f, [entry("a"), entry("b")]);
      await updateSettings(userA, A.cuid, { autoSubmit: true });

      f.advanceDays(1);
      await crawl(f, [entry("a", "2026-12-01"), entry("b", "2026-12-01")]);

      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 0 });
      expect(f.calls).toHaveLength(0);
    });

    it("sends only new URLs when the sitemap names no dates", async () => {
      const f = fakes();
      await readyProject(f);
      await updateSettings(userA, A.cuid, { autoSubmit: true });
      await crawl(f, [entry("a")]); // the baseline
      await autoRun(f);
      f.advanceDays(1);
      await crawl(f, [entry("a"), entry("b")]);
      await autoRun(f);

      expect(f.calls.map((call) => call.body.urlList)).toEqual([
        ["https://example.com/b"],
      ]);
      const overview = await getOverview(userA, A.cuid, f.deps);
      expect(overview.pending.sitemapHasLastmod).toBe(false);
    });

    it("sends nothing on the first run after automatic submit is switched on for 800 URLs", async () => {
      const f = fakes();
      await readyProject(f);
      const all = Array.from({ length: 800 }, (_, i) =>
        entry(`s${i}`, "2026-11-01"),
      );
      await crawl(f, all);

      await updateSettings(userA, A.cuid, { autoSubmit: true });
      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 0 });
      f.advanceDays(1);
      await crawl(f, all);
      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 0 });

      expect(f.calls).toHaveLength(0);
      expect(await submissionsOf(A.id)).toHaveLength(0);
    });

    it("seeds the baseline from the sitemaps already read, before any crawl with a key", async () => {
      const f = fakes();
      // The sitemap was read while the project had no key.
      await recordSuccessfulSitemapCrawl(
        A.id,
        "https://example.com/sitemap.xml",
        Array.from({ length: 50 }, (_, i) => entry(`old${i}`)),
      );
      await readyProject(f);

      await updateSettings(userA, A.cuid, { autoSubmit: true });
      f.advanceDays(1);
      await crawl(f, [
        ...Array.from({ length: 50 }, (_, i) => entry(`old${i}`)),
        entry("brand-new"),
      ]);
      await autoRun(f);

      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]?.body.urlList).toEqual([
        "https://example.com/brand-new",
      ]);
    });

    it("sends oldest change first and no more than the daily limit, three days running", async () => {
      const f = fakes();
      await readyProject(f);
      await updateSettings(userA, A.cuid, { autoSubmit: true });
      // Switched on before any crawl: this one only sets the baseline.
      await crawl(f, [entry("c1", "2026-11-01"), entry("c2", "2026-11-01")]);
      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 0 });
      expect(f.calls).toHaveLength(0);
      await updateSettings(userA, A.cuid, { autoDailyCap: 2 });

      const sitemap = [
        entry("c1", "2026-12-03"), // changed, newest
        entry("c2", "2026-12-01"), // changed, oldest
        entry("n1"),
        entry("n2", "2026-11-20"),
        entry("n3"),
      ];
      const sent: string[][] = [];
      const deferred: number[] = [];
      for (let day = 1; day <= 4; day++) {
        f.advanceDays(1);
        await crawl(f, sitemap);
        const outcome = await autoRun(f);
        if (outcome.status === "done") deferred.push(outcome.deferred);
        sent.push(f.calls.splice(0).flatMap((call) => call.body.urlList));
      }

      const name = (url: string) => url.replace("https://example.com/", "");
      // Dated changes first, oldest first; URLs without a date after them.
      expect(sent.map((day) => day.map(name))).toEqual([
        ["n2", "c2"],
        ["c1", "n1"],
        ["n3"],
        [],
      ]);
      expect(deferred).toEqual([3, 1, 0, 0]);
      const rows = (await submissionsOf(A.id)).filter(
        (row) => row.dailyCap === 2,
      );
      expect(rows.map((row) => [row.urlCount, row.deferredCount])).toEqual([
        [2, 3],
        [2, 1],
        [1, 0],
      ]);
    });

    it("counts every automatic URL of the day against the limit, accepted or not", async () => {
      const f = fakes();
      await readyProject(f);
      await updateSettings(userA, A.cuid, {
        autoSubmit: true,
        autoDailyCap: 2,
      });
      await crawl(f, [entry("seed")]); // the baseline
      await crawl(f, [entry("seed"), entry("a"), entry("b")]);
      f.answers.push(
        { status: 403, failure: null }, // key refused: nothing was taken
      );
      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 0 });

      // Still pending, but the day's two URLs are used up: an outage is not
      // retried without end.
      expect(await autoRun(f)).toMatchObject({
        status: "done",
        sent: 0,
        deferred: 2,
      });
      expect(f.calls).toHaveLength(1);

      f.advanceDays(1);
      await crawl(f, [entry("seed"), entry("a"), entry("b")]);
      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 2 });
    });

    it("sends nothing when automatic submit is switched on before the first crawl of 800 URLs", async () => {
      const f = fakes();
      await readyProject(f);
      await updateSettings(userA, A.cuid, { autoSubmit: true });
      const all = Array.from({ length: 800 }, (_, i) =>
        entry(`s${i}`, "2026-11-01"),
      );

      const first = await crawl(f, all);
      expect(first).toEqual({ recorded: 800, queued: false });
      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 0 });
      f.advanceDays(1);
      await crawl(f, all);
      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 0 });
      expect(f.calls).toHaveLength(0);
      expect(await submissionsOf(A.id)).toHaveLength(0);

      // The baseline is set once; what comes after it is announced.
      f.advanceDays(1);
      await crawl(f, [...all, entry("fresh")]);
      expect(await autoRun(f)).toMatchObject({ status: "done", sent: 1 });
      expect(f.calls[0]?.body.urlList).toEqual(["https://example.com/fresh"]);
    });

    it("keeps the baseline pending until a crawl, and drops it when switched off", async () => {
      const f = fakes();
      await readyProject(f);
      const pending = async () =>
        (
          await db
            .select()
            .from(indexnowKeys)
            .where(eq(indexnowKeys.projectId, A.id))
        )[0]?.baselinePending;

      await updateSettings(userA, A.cuid, { autoSubmit: true });
      expect(await pending()).toBe(true);
      await updateSettings(userA, A.cuid, { autoSubmit: false });
      expect(await pending()).toBe(false);
      await updateSettings(userA, A.cuid, { autoSubmit: true });
      await crawl(f, [entry("a")]);
      expect(await pending()).toBe(false);
    });

    it("records only the project's own hosts, so foreign sitemap URLs never take room", async () => {
      const f = fakes();
      await readyProject(f);
      await updateSettings(userA, A.cuid, {
        autoSubmit: true,
        autoDailyCap: 500,
      });
      await crawl(f, [entry("seed")]); // the baseline
      const foreign = Array.from({ length: 600 }, (_, i) => ({
        url: `https://shop.example.com/p${i}`,
        lastmod: null,
      }));
      const own = Array.from({ length: 10 }, (_, i) => entry(`own${i}`));

      await crawl(f, [entry("seed"), ...foreign, ...own]);

      const rows = await db
        .select()
        .from(indexnowUrlState)
        .where(eq(indexnowUrlState.projectId, A.id));
      expect(rows.some((row) => row.url.includes("shop."))).toBe(false);
      expect(await autoRun(f)).toMatchObject({
        status: "done",
        sent: 10,
        deferred: 0,
        dailyCap: 500,
      });
      expect(f.calls[0]?.body.urlList).toHaveLength(10);
    });

    it("leaves URLs of an unconfirmed host out of the room and the counts", async () => {
      const f = fakes();
      await readyProject(f); // only example.com is confirmed, www is not
      await updateSettings(userA, A.cuid, {
        autoSubmit: true,
        autoDailyCap: 5,
      });
      await crawl(f, [entry("seed")]);
      const www = Array.from({ length: 20 }, (_, i) => ({
        url: `https://www.example.com/w${i}`,
        lastmod: null,
      }));
      await crawl(f, [entry("seed"), ...www, entry("bare1"), entry("bare2")]);

      expect(await autoRun(f)).toMatchObject({
        status: "done",
        sent: 2,
        deferred: 0,
      });
      expect(f.calls[0]?.body.urlList.sort()).toEqual([
        "https://example.com/bare1",
        "https://example.com/bare2",
      ]);
      // The page still shows what waits on both hosts.
      expect((await getOverview(userA, A.cuid, f.deps)).pending.new).toBe(20);
    });

    it("forgets URLs a complete crawl no longer lists, but not pasted ones", async () => {
      const f = fakes();
      await readyProject(f);
      await crawl(f, [entry("stays"), entry("leaves")]);
      await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: ["https://example.com/pasted"] },
        f.deps,
      );
      f.advanceDays(1);

      await crawl(f, [entry("stays")]); // not complete: nothing is forgotten
      expect(await stateOf(A.id, "https://example.com/leaves")).toBeDefined();

      f.advanceDays(1);
      await crawl(f, [entry("stays")], { complete: true });
      expect(await stateOf(A.id, "https://example.com/leaves")).toBeUndefined();
      expect(await stateOf(A.id, "https://example.com/stays")).toBeDefined();
      expect(await stateOf(A.id, "https://example.com/pasted")).toBeDefined();
    });

    describe("a sitemap that stamps every URL with the build time", () => {
      const stamped = (count: number, stamp: (i: number) => string) =>
        Array.from({ length: count }, (_, i) => entry(`b${i}`, stamp(i)));

      it("announces only new URLs after a rebuild, not the whole site", async () => {
        const f = fakes();
        await readyProject(f);
        await updateSettings(userA, A.cuid, { autoSubmit: true });
        const minutes = (base: string) => (i: number) =>
          `${base}T10:${String(i % 50).padStart(2, "0")}:00Z`;
        await crawl(f, stamped(100, minutes("2026-11-01"))); // baseline
        f.advanceDays(1);
        // A rebuild: every URL carries a later stamp, and one page is new.
        await crawl(f, [
          ...stamped(100, minutes("2026-11-02")),
          entry("brand-new", "2026-11-02T10:00:00Z"),
        ]);

        expect(await autoRun(f)).toMatchObject({ status: "done", sent: 1 });
        expect(f.calls[0]?.body.urlList).toEqual([
          "https://example.com/brand-new",
        ]);
        expect(
          (await getOverview(userA, A.cuid, f.deps)).pending.sitemapHasLastmod,
        ).toBe(false);
      });

      it("keeps real dates: a sitemap with spread-out dates still reports changes", async () => {
        const f = fakes();
        await readyProject(f);
        await updateSettings(userA, A.cuid, { autoSubmit: true });
        const day = (i: number) =>
          `2026-10-${String((i % 28) + 1).padStart(2, "0")}`;
        await crawl(f, stamped(40, day)); // baseline
        f.advanceDays(1);
        await crawl(f, [
          ...stamped(39, day),
          entry("b39", "2026-12-01"), // the one page that changed
        ]);

        expect(await autoRun(f)).toMatchObject({ status: "done", sent: 1 });
        expect(f.calls[0]?.body.urlList).toEqual(["https://example.com/b39"]);
      });

      it("judges each sitemap on its own", async () => {
        const f = fakes();
        await readyProject(f);
        await updateSettings(userA, A.cuid, { autoSubmit: true });
        const real = (i: number) =>
          `2026-09-${String((i % 28) + 1).padStart(2, "0")}`;
        const mixed = (stamp: string, realDate: string) => [
          ...Array.from({ length: 30 }, (_, i) => ({
            ...entry(`built${i}`, stamp),
            sitemap: "https://example.com/built.xml",
          })),
          ...Array.from({ length: 30 }, (_, i) => ({
            ...entry(`real${i}`, i === 0 ? realDate : real(i)),
            sitemap: "https://example.com/real.xml",
          })),
        ];
        await crawl(f, mixed("2026-11-01T10:00:00Z", "2026-09-01"));
        f.advanceDays(1);
        await crawl(f, mixed("2026-11-02T10:00:00Z", "2026-12-01"));

        expect(await autoRun(f)).toMatchObject({ status: "done", sent: 1 });
        expect(f.calls[0]?.body.urlList).toEqual(["https://example.com/real0"]);
      });
    });

    it("queues the daily job after a crawl only when automatic submit is on", async () => {
      const f = fakes();
      await readyProject(f);

      await crawl(f, [entry("a")]);
      expect(queueMocks.add).not.toHaveBeenCalled();

      await updateSettings(userA, A.cuid, { autoSubmit: true });
      const result = await crawl(f, [entry("a"), entry("b")]);

      expect(result).toEqual({ recorded: 2, queued: true });
      expect(queueMocks.add).toHaveBeenCalledTimes(1);
      expect(queueMocks.add).toHaveBeenCalledWith(
        expect.stringContaining(`indexnow-auto-submit-${A.id}-`),
        { projectId: A.id },
        expect.objectContaining({ jobId: expect.any(String) }),
      );
    });

    it("records nothing for a project without a key", async () => {
      const f = fakes();

      const result = await crawl(f, [entry("a")]);

      expect(result).toEqual({ recorded: 0, queued: false });
      expect(await db.select().from(indexnowUrlState)).toHaveLength(0);
    });

    it("skips the run when automatic submit is off, or no host is confirmed", async () => {
      const f = fakes();
      await createKey(userA, A.cuid);
      expect(await autoRun(f)).toEqual({ status: "skipped", reason: "off" });

      await updateSettings(userA, A.cuid, { autoSubmit: true });
      await crawl(f, [entry("a")]); // the baseline
      expect(await autoRun(f)).toEqual({
        status: "skipped",
        reason: "no_verified_host",
      });
      expect(await submissionsOf(A.id)).toHaveLength(0); // nothing waits yet

      await crawl(f, [entry("a"), entry("b")]);
      expect(await autoRun(f)).toEqual({
        status: "skipped",
        reason: "no_verified_host",
      });
      expect(f.calls).toHaveLength(0);
      // The log says why nothing went out, so the page can show it.
      const [row] = await submissionsOf(A.id);
      expect(row).toMatchObject({
        source: "auto",
        result: "skipped",
        error: "no_verified_host",
        urlCount: 0,
        deferredCount: 1,
      });

      expect(await runAutoSubmit(asSystem("test"), 987_654, f.deps)).toEqual({
        status: "skipped",
        reason: "no_project",
      });
    });

    it("sends the sitemap's new URLs on request and reports what did not fit", async () => {
      const f = fakes();
      await readyProject(f);
      await crawl(f, [
        entry("new1"),
        entry("new2"),
        entry("sent", "2026-11-01"),
      ]);
      await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: ["https://example.com/sent"] },
        f.deps,
      );
      f.calls.length = 0;
      f.advanceDays(1);
      await crawl(f, [
        entry("new1"),
        entry("new2"),
        entry("sent", "2026-12-01"), // changed since it was sent
      ]);

      const overview = await getOverview(userA, A.cuid, f.deps);
      expect(overview.pending).toMatchObject({
        new: 2,
        changed: 1,
        sitemapHasLastmod: true,
      });

      const onlyNew = await submitUrls(
        userA,
        A.cuid,
        { source: "sitemap", sitemap: "new" },
        f.deps,
      );
      expect(onlyNew.sent).toBe(2);
      expect(f.calls[0]?.body.urlList.sort()).toEqual([
        "https://example.com/new1",
        "https://example.com/new2",
      ]);

      const withChanged = await submitUrls(
        userA,
        A.cuid,
        { source: "sitemap", sitemap: "new_and_changed" },
        f.deps,
      );
      expect(withChanged.sent).toBe(1);
      expect(f.calls[1]?.body.urlList).toEqual(["https://example.com/sent"]);
      expect((await getOverview(userA, A.cuid, f.deps)).pending).toMatchObject({
        new: 0,
        changed: 0,
      });
    });

    it("stops announcing a URL that left the sitemap", async () => {
      const f = fakes();
      await readyProject(f);
      await crawl(f, [entry("gone")]);
      f.advanceDays(4);

      const overview = await getOverview(userA, A.cuid, f.deps);

      expect(overview.pending).toMatchObject({ new: 0, changed: 0 });
    });

    it("stores sitemap URLs the way they are sent", async () => {
      const f = fakes();
      await readyProject(f);
      await crawl(f, [{ url: "https://EXAMPLE.com", lastmod: null }]);

      expect(await stateOf(A.id, "https://example.com/")).toBeDefined();
    });
  });

  describe("what a dry run says", () => {
    it("counts what would go out, and what would be skipped, without sending", async () => {
      const f = fakes();
      await readyProject(f);

      const preview = await previewSubmission(
        userA,
        A.cuid,
        {
          source: "mcp",
          urls: ["https://example.com/a", "https://other.example/b"],
        },
        f.deps,
      );

      expect(preview).toMatchObject({
        wouldSend: 1,
        hosts: [{ host: "example.com", urlCount: 1 }],
        skippedCount: 1,
        skipped: [{ url: "https://other.example/b", reason: "foreign_host" }],
        refused: null,
      });
      expect(f.calls).toHaveLength(0);
      expect(await submissionsOf(A.id)).toHaveLength(0);
    });

    it("says why nothing could be sent", async () => {
      const f = fakes();
      expect(
        (
          await previewSubmission(
            userA,
            A.cuid,
            { source: "mcp", urls: urls(1) },
            f.deps,
          )
        ).refused,
      ).toEqual({ reason: "no_key" });

      await createKey(userA, A.cuid);
      expect(
        (
          await previewSubmission(
            userA,
            A.cuid,
            { source: "mcp", urls: urls(1) },
            f.deps,
          )
        ).refused,
      ).toEqual({ reason: "no_verified_host" });
    });
  });

  describe("settings", () => {
    it.each([0, 10_001, 1.5, -3])(
      "refuses a daily limit of %s",
      async (cap) => {
        await createKey(userA, A.cuid);

        const error = await reject(
          updateSettings(userA, A.cuid, { autoDailyCap: cap }),
        );

        expect(error.statusCode).toBe(400);
        expect(error.data).toMatchObject({ min: 1, max: 10_000 });
      },
    );

    it("stores the limit and the switch", async () => {
      await createKey(userA, A.cuid);

      const overview = await updateSettings(userA, A.cuid, {
        autoSubmit: true,
        autoDailyCap: 10_000,
      });

      expect(overview.settings).toEqual({
        autoSubmit: true,
        autoDailyCap: 10_000,
      });
    });

    it("needs a key", async () => {
      const error = await reject(
        updateSettings(userA, A.cuid, { autoSubmit: true }),
      );

      expect(error.statusCode).toBe(404);
    });
  });

  describe("retention", () => {
    it("deletes submission rows older than twelve months", async () => {
      const f = fakes();
      await readyProject(f);
      await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(1) },
        f.deps,
      );
      await db
        .update(indexnowSubmissions)
        .set({ createdAt: new Date(T0.getTime() - 366 * DAY) });
      await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(1, "example.com", "z") },
        f.deps,
      );

      const removed = await pruneOldSubmissions(asSystem("test"), T0);

      expect(removed).toBe(1);
      expect(await submissionsOf(A.id)).toHaveLength(1);
    });
  });

  describe("tenant isolation", () => {
    it("answers 404 on every service for another user's project, as for an unknown one", async () => {
      const f = fakes();
      await readyProject(f);
      const calls: Array<(cuid: string) => Promise<unknown>> = [
        (cuid) => getOverview(userB, cuid),
        (cuid) => createKey(userB, cuid),
        (cuid) => deleteKey(userB, cuid),
        (cuid) => verifyHosts(userB, cuid, f.deps),
        (cuid) => updateSettings(userB, cuid, { autoSubmit: true }),
        (cuid) => listSubmissions(userB, cuid, { limit: 20, offset: 0 }),
        (cuid) =>
          submitUrls(
            userB,
            cuid,
            { source: "pasted", urls: ["https://example.com/a"] },
            f.deps,
          ),
        (cuid) =>
          previewSubmission(
            userB,
            cuid,
            { source: "mcp", urls: ["https://example.com/a"] },
            f.deps,
          ),
      ];

      for (const call of calls) {
        const foreign = await reject(call(A.cuid));
        const unknown = await reject(call("indexnow-does-not-exist"));
        expect(foreign.statusCode).toBe(404);
        expect(foreign.message).toBe(unknown.message);
      }
      expect(f.calls).toHaveLength(0);
      expect(await db.select().from(indexnowKeys)).toHaveLength(1);
    });

    it("never shows one project's key in another's responses", async () => {
      const f = fakes();
      await readyProject(f);
      const keyA = (await getOverview(userA, A.cuid)).key!;
      await createKey(userB, B.cuid);

      const overviewB = await getOverview(userB, B.cuid);
      const logB = await listSubmissions(userB, B.cuid, {
        limit: 20,
        offset: 0,
      });

      expect(JSON.stringify([overviewB, logB])).not.toContain(keyA);
    });

    it("sends B's submissions with B's key and hosts, whatever A has", async () => {
      const f = fakes();
      await readyProject(f);
      await createKey(userB, B.cuid);
      await verifyHosts(userB, B.cuid, f.deps);
      const keyB = (await getOverview(userB, B.cuid)).key!;

      await submitUrls(
        userB,
        B.cuid,
        {
          source: "pasted",
          urls: ["https://other.example/x", "https://example.com/a"],
        },
        f.deps,
      );

      const last = f.calls.at(-1)!;
      expect(last.body).toMatchObject({ host: "other.example", key: keyB });
      expect(last.body.urlList).toEqual(["https://other.example/x"]);
    });

    it("keeps URL state and log apart per project", async () => {
      const f = fakes();
      await readyProject(f);
      await submitUrls(
        userA,
        A.cuid,
        { source: "pasted", urls: urls(2) },
        f.deps,
      );

      expect(
        (await listSubmissions(userA, A.cuid, { limit: 5, offset: 0 })).total,
      ).toBe(1);
      await createKey(userB, B.cuid);
      expect(
        (await listSubmissions(userB, B.cuid, { limit: 5, offset: 0 })).total,
      ).toBe(0);
    });
  });
});
