import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  projects,
  projectShareLinks,
  trackedKeywords,
  trackedKeywordGroups,
  user,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import { ServiceError } from "#server/services/errors";
import { buildGroupView } from "#server/services/share/group-view";
import { buildKeywordView } from "#server/services/share/keyword-view";
import { revokeShareLink } from "#server/services/share/links";
import { buildOverviewView } from "#server/services/share/overview-view";
import {
  findShareLink,
  getSharePayload,
  shareCacheKey,
} from "#server/services/share/resolve";
import { newShareToken } from "#server/services/share/token";
import {
  callEndpointWithResponse,
  installNitroGlobals,
} from "#server/test/endpoint";
import {
  makeProject,
  makeProjectShareLink,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeTrackedKeywordGroup,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/services/share/keyword-view", () => ({
  buildKeywordView: vi.fn(),
}));
vi.mock("#server/services/share/group-view", () => ({
  buildGroupView: vi.fn(),
}));
vi.mock("#server/services/share/overview-view", () => ({
  buildOverviewView: vi.fn(),
}));

type Handler = Parameters<typeof callEndpointWithResponse>[0];
let route: Handler;

beforeAll(async () => {
  route = (await import("../[token].get")).default;
});

beforeEach(async () => {
  await getRedis().flushdb();
  for (const builder of [buildKeywordView, buildGroupView, buildOverviewView]) {
    vi.mocked(builder)
      .mockReset()
      .mockResolvedValue({ updatedAt: null, data: {} as never });
  }
});

/** Our proxy's own address: every request from outside arrives from it. */
const PROXY = "10.0.0.1";

/**
 * A visitor at `ip` through our proxy, which writes that address into
 * X-Forwarded-For. Without `ip`, the call the page renderer makes in process
 * with nothing to pass on.
 */
const get = (token: string, ip?: string, query?: Record<string, string>) =>
  callEndpointWithResponse<Record<string, unknown>>(route, {
    method: "GET",
    params: { token },
    ...(query ? { query } : {}),
    ...(ip ? { peer: PROXY, headers: { "x-forwarded-for": ip } } : {}),
  });

/** A request with the given X-Forwarded-For, from `peer` or in process. */
const raw = (token: string, forwardedFor?: string, peer?: string) =>
  callEndpointWithResponse<Record<string, unknown>>(route, {
    method: "GET",
    params: { token },
    ...(peer ? { peer } : {}),
    ...(forwardedFor ? { headers: { "x-forwarded-for": forwardedFor } } : {}),
  });

/** Calls until the first refusal; how many were let through before it. */
async function allowedBefore429(call: (n: number) => ReturnType<typeof raw>) {
  let allowed = 0;
  while (allowed < 100) {
    const answer = await call(allowed);
    if (answer.statusCode === 429) return allowed;
    allowed += 1;
  }
  return allowed;
}

type LinkInput = Partial<Parameters<typeof makeProjectShareLink>[0]>;

async function setup() {
  const owner = (await makeUser({ id: "sr-owner" })).id;
  const project = await makeProject({
    userId: owner,
    cuid: "sr-project",
    rootUrl: "https://www.Example.com/",
  });
  const unit = await makeSerpKeyword({
    keyword: "shoes",
    normalizedKeyword: "shoes",
  });
  const keyword = await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword: "shoes",
    normalizedKeyword: "shoes",
  });
  const group = await makeTrackedKeywordGroup({
    projectId: project.id,
    name: "Footwear",
  });
  const link = async (input: LinkInput = {}) => {
    const { token, sha256 } = newShareToken();
    const row = await makeProjectShareLink({
      projectId: project.id,
      tokenSha256: sha256,
      ...input,
    });
    return { token, row };
  };
  return { owner, project, keyword, group, link };
}

const storedLink = async (id: number) =>
  (
    await db
      .select()
      .from(projectShareLinks)
      .where(eq(projectShareLinks.id, id))
  )[0]!;

const HEADERS = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
};

describeIntegration("GET /api/share/:token", () => {
  it("answers the payload of the link row and ignores query parameters", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token } = await w.link({ periodDays: 90, locale: "en" });
      const result = await get(token, undefined, {
        periodDays: "365",
        view: "serp_group",
      });
      expect(result.statusCode).toBe(200);
      expect(result.headers).toMatchObject(HEADERS);
      expect(Object.keys(result.body).sort()).toEqual([
        "data",
        "from",
        "locale",
        "periodDays",
        "projectDomain",
        "to",
        "updatedAt",
        "view",
      ]);
      const to = new Date().toISOString().slice(0, 10);
      expect(result.body).toMatchObject({
        view: "serp_overview",
        projectDomain: "example.com",
        periodDays: 90,
        locale: "en",
        to,
      });
      expect(
        (Date.parse(to) - Date.parse(result.body.from as string)) / 86_400_000,
      ).toBe(89);
    });
  });

  it("dispatches each view to its builder with the link's target", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const keyword = await w.link({
        view: "serp_keyword",
        trackedKeywordId: w.keyword.id,
      });
      const group = await w.link({
        view: "serp_group",
        trackedKeywordGroupId: w.group.id,
      });
      expect((await get(keyword.token)).body.view).toBe("serp_keyword");
      expect((await get(group.token)).body.view).toBe("serp_group");
      expect(buildKeywordView).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: w.project.id }),
        w.keyword.id,
      );
      expect(buildGroupView).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: w.project.id }),
        w.group.id,
      );
      expect(buildOverviewView).not.toHaveBeenCalled();
    });
  });

  it("answers every dead state with the identical 404", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const live = await w.link();
      const revoked = await w.link({ revokedAt: new Date() });
      const expired = await w.link({ expiresAt: new Date(Date.now() - 1000) });
      const goneKeyword = await w.link({
        view: "serp_keyword",
        trackedKeywordId: w.keyword.id,
      });
      const goneGroup = await w.link({
        view: "serp_group",
        trackedKeywordGroupId: w.group.id,
      });
      await db
        .delete(trackedKeywords)
        .where(eq(trackedKeywords.id, w.keyword.id));
      await db
        .delete(trackedKeywordGroups)
        .where(eq(trackedKeywordGroups.id, w.group.id));

      const dead = [
        "malformed",
        newShareToken().token,
        revoked.token,
        expired.token,
        goneKeyword.token,
        goneGroup.token,
      ];
      const answers = [];
      for (const token of dead) answers.push(await get(token));

      expect((await get(live.token)).statusCode).toBe(200);
      await db
        .update(user)
        .set({ bannedAt: new Date() })
        .where(eq(user.id, w.owner));
      answers.push(await get(live.token));
      /* Lifting the ban needs no write on the link. */
      await db.update(user).set({ bannedAt: null }).where(eq(user.id, w.owner));
      expect((await get(live.token)).statusCode).toBe(200);
      await db.delete(projects).where(eq(projects.id, w.project.id));
      answers.push(await get(live.token));

      for (const answer of answers) {
        expect(answer.statusCode).toBe(404);
        expect(answer.body).toEqual({ error: "share_not_found" });
        expect(answer.headers).toEqual(HEADERS);
      }
    });
  });

  it("refuses a revoked link on the next request although the payload is cached", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token, row } = await w.link();
      expect((await get(token)).statusCode).toBe(200);
      expect((await get(token)).statusCode).toBe(200);
      expect(buildOverviewView).toHaveBeenCalledTimes(1);
      const ttl = await getRedis().ttl(shareCacheKey(row.cuid));
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(60);

      await revokeShareLink(w.owner, "sr-project", row.cuid);
      expect((await get(token)).statusCode).toBe(404);
    });
  });

  it("builds the payload when the cache fails", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token } = await w.link();
      const resolved = (await findShareLink(token))!;
      for (const cache of [
        {
          get: () => Promise.reject(new Error("down")),
          set: () => Promise.reject(new Error("down")),
        },
        /* ioredis leaves commands unanswered while disconnected. */
        {
          get: () => new Promise<never>(() => {}),
          set: () => new Promise<never>(() => {}),
        },
      ]) {
        const payload = await getSharePayload(resolved, { cache });
        expect(payload?.view).toBe("serp_overview");
      }
      expect(buildOverviewView).toHaveBeenCalledTimes(2);
    });
  });

  it("runs one build for visitors who miss the cache together", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token } = await w.link();
      const resolved = (await findShareLink(token))!;
      const gate = Promise.withResolvers<boolean>();
      vi.mocked(buildOverviewView).mockImplementation(async () => {
        await gate.promise;
        return { updatedAt: null, data: {} as never };
      });
      /* Redis down: neither the cache nor the rate limit holds anything back. */
      const cache = {
        get: () => Promise.reject(new Error("down")),
        set: () => Promise.reject(new Error("down")),
      };
      const visits = Array.from({ length: 5 }, () =>
        getSharePayload(resolved, { cache }),
      );
      await vi.waitFor(() => expect(buildOverviewView).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 50));
      gate.resolve(true);
      for (const payload of await Promise.all(visits)) {
        expect(payload?.view).toBe("serp_overview");
      }
      expect(buildOverviewView).toHaveBeenCalledTimes(1);

      /* A finished build is not kept, a failed one neither. */
      vi.mocked(buildOverviewView).mockRejectedValueOnce(new Error("boom"));
      await expect(getSharePayload(resolved, { cache })).rejects.toThrow(
        "boom",
      );
      await getSharePayload(resolved, { cache });
      expect(buildOverviewView).toHaveBeenCalledTimes(3);
    });
  });

  it("stamps a visit at most once a minute", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token, row } = await w.link();
      const resolved = (await findShareLink(token))!;
      const start = new Date("2026-07-15T12:00:00.000Z");
      const visit = (ms: number) =>
        getSharePayload(resolved, { now: new Date(start.getTime() + ms) });
      await visit(0);
      expect((await storedLink(row.id)).lastAccessedAt).toEqual(start);
      await visit(59_000);
      expect((await storedLink(row.id)).lastAccessedAt).toEqual(start);
      await visit(61_000);
      expect((await storedLink(row.id)).lastAccessedAt).toEqual(
        new Date(start.getTime() + 61_000),
      );
    });
  });

  it("does not stamp a dead link", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token, row } = await w.link({ revokedAt: new Date() });
      await get(token);
      expect((await storedLink(row.id)).lastAccessedAt).toBeNull();
    });
  });

  it("limits each address to 60 a minute, without keying on the token", async () => {
    await withCleanDb(async () => {
      const unknown = newShareToken().token;
      /* The bucket refills one token a second, so allow for a slow run. */
      let allowed = 0;
      let last = await get(unknown, "203.0.113.7");
      while (last.statusCode === 404 && allowed < 100) {
        allowed += 1;
        last = await get(unknown, "203.0.113.7");
      }
      expect(allowed).toBeGreaterThanOrEqual(60);
      expect(allowed).toBeLessThan(75);
      expect(last.statusCode).toBe(429);
      expect(last.headers).toEqual({ ...HEADERS, "retry-after": "1" });
      expect((await get(unknown, "203.0.113.8")).statusCode).toBe(404);
      expect(JSON.stringify(await getRedis().keys("*"))).not.toContain(unknown);
    });
  });

  it.each([
    ["replaces the header", (_: number) => "203.0.113.7"],
    [
      "appends to the header",
      (n: number) => `198.51.100.${n}, 10.9.${n % 7}.1, 203.0.113.7`,
    ],
  ])(
    "stops a visitor whose own entries change on every call, when the proxy %s",
    async (_, header) => {
      await withCleanDb(async () => {
        const unknown = newShareToken().token;
        const allowed = await allowedBefore429((n) =>
          raw(unknown, header(n), PROXY),
        );
        expect(allowed).toBeGreaterThanOrEqual(60);
        expect(allowed).toBeLessThan(75);
      });
    },
  );

  it("does not spend another address's budget on an entry the visitor wrote", async () => {
    await withCleanDb(async () => {
      const unknown = newShareToken().token;
      for (let n = 0; n < 80; n += 1) {
        await raw(unknown, "203.0.113.8, 203.0.113.7", PROXY);
      }
      expect((await raw(unknown, "203.0.113.8", PROXY)).statusCode).toBe(404);
    });
  });

  it("lets two visitors with different addresses through while each other is stopped", async () => {
    await withCleanDb(async () => {
      const unknown = newShareToken().token;
      await allowedBefore429(() =>
        raw(unknown, "198.51.100.1, 203.0.113.7", PROXY),
      );
      expect(
        (await raw(unknown, "198.51.100.1, 203.0.113.8", PROXY)).statusCode,
      ).toBe(404);
    });
  });

  it("counts the address of the connection when there is no header, and still limits", async () => {
    await withCleanDb(async () => {
      const unknown = newShareToken().token;
      const allowed = await allowedBefore429(() =>
        raw(unknown, undefined, "203.0.113.7"),
      );
      expect(allowed).toBeGreaterThanOrEqual(60);
      expect(allowed).toBeLessThan(75);
      expect((await raw(unknown, undefined, "203.0.113.8")).statusCode).toBe(
        404,
      );
    });
  });

  it("counts the page renderer's call for the visitor whose address it passes on", async () => {
    await withCleanDb(async () => {
      const unknown = newShareToken().token;
      await allowedBefore429(() => raw(unknown, "203.0.113.7", PROXY));
      /* In process, no connection, the resolved address passed on. */
      expect((await raw(unknown, "203.0.113.7")).statusCode).toBe(429);
      expect((await raw(unknown, "203.0.113.8")).statusCode).toBe(404);
    });
  });

  it("puts no visitor into a shared bucket when there is no address", async () => {
    await withCleanDb(async () => {
      for (let i = 0; i < 70; i += 1) {
        expect((await get("malformed")).statusCode).toBe(404);
      }
    });
  });

  it("limits each link to 600 a minute across addresses", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token, row } = await w.link();
      await getRedis().hset(`gsc:rate-limit:share:link:${row.cuid}`, {
        tokens_remaining: "0",
        last_refill_at: String(Math.floor(Date.now() / 1000) + 5),
      });
      const limited = await get(token, "203.0.113.9");
      expect(limited.statusCode).toBe(429);
      expect(limited.headers["retry-after"]).toBe("1");
      expect((await storedLink(row.id)).lastAccessedAt).toBeNull();
    });
  });

  it("answers the same 404 when the target vanishes while building", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token, row } = await w.link();
      vi.mocked(buildOverviewView).mockRejectedValue(
        new ServiceError(404, "Gone"),
      );
      const result = await get(token);
      expect(result.statusCode).toBe(404);
      expect(result.body).toEqual({ error: "share_not_found" });
      expect((await storedLink(row.id)).lastAccessedAt).toBeNull();
    });
  });

  it("answers 500 without the token when a builder fails", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token } = await w.link();
      vi.mocked(buildOverviewView).mockRejectedValue(new Error("boom"));
      const error = (await get(token).catch((e: unknown) => e)) as {
        statusCode: number;
        message: string;
      };
      expect(error.statusCode).toBe(500);
      expect(error.message).not.toContain(token);
    });
  });
});
