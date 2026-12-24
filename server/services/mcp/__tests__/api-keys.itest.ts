import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, expect, it } from "vitest";

import { db } from "#server/db";
import { mcpApiKeys, projects, user } from "#server/db/schema.postgres";
import { updateUser } from "#server/services/admin/users";
import {
  authenticateApiKey,
  createApiKey,
  getApiKeyOptions,
  listApiKeys,
  revokeApiKey,
} from "#server/services/mcp/api-keys";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { McpApiKeyCreateRequest } from "~~/shared/utils/mcp-api-keys";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-07-01T12:00:00.000Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);

const request = (
  patch: Partial<McpApiKeyCreateRequest> = {},
): McpApiKeyCreateRequest => ({
  name: "Script",
  scopes: ["rankheld:project:read"],
  projects: "all",
  ...patch,
});

describeIntegration("MCP API keys", () => {
  let userId: string;
  let otherId: string;
  let first: { id: number; cuid: string };
  let second: { id: number; cuid: string };
  let foreign: { id: number; cuid: string };

  beforeEach(async () => {
    await withCleanDb(async () => {
      userId = (await makeUser({ id: "key-user" })).id;
      otherId = (await makeUser({ id: "key-other" })).id;
      first = await makeProject({ userId, cuid: "key-p1", name: "One" });
      second = await makeProject({ userId, cuid: "key-p2", name: "Two" });
      foreign = await makeProject({
        userId: otherId,
        cuid: "key-foreign",
        name: "Foreign",
      });
    });
  });

  const create = (patch: Partial<McpApiKeyCreateRequest> = {}) =>
    createApiKey(userId, request(patch), NOW);

  it("returns a 256-bit rh_ secret once and stores only its hash", async () => {
    const { key, apiKey } = await create();
    expect(key).toMatch(/^rh_[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(key.slice(3), "base64url")).toHaveLength(32);
    expect((await create()).key).not.toBe(key);

    const rows = await db.select().from(mcpApiKeys);
    expect(JSON.stringify(rows)).not.toContain(key.slice(3));
    expect(rows.find((row) => row.cuid === apiKey.id)?.keyHash).toBe(
      createHash("sha256").update(key).digest("base64url"),
    );
    expect(JSON.stringify(await listApiKeys(userId, NOW))).not.toContain(
      key.slice(3),
    );
    expect(JSON.stringify(apiKey)).not.toContain(key.slice(3));
  });

  it("keeps four characters after the prefix to tell keys apart", async () => {
    const { key, apiKey } = await create();

    expect(apiKey.keyHint).toBe(key.slice(3, 7));
    expect((await listApiKeys(userId, NOW)).keys[0]?.keyHint).toBe(
      key.slice(3, 7),
    );
    const [row] = await db.select().from(mcpApiKeys);
    expect(row?.keyHint).toBe(key.slice(3, 7));
    expect(JSON.stringify(row)).not.toContain(key.slice(3, 11));
    expect(await authenticateApiKey(`rh_${apiKey.keyHint}`, NOW)).toBeNull();
  });

  it("expires after 90 days unless told otherwise", async () => {
    const { key, apiKey } = await create();
    expect(apiKey.expiresAt).toBe(later(90 * DAY_MS).toISOString());
    expect(
      await authenticateApiKey(key, later(90 * DAY_MS - 1)),
    ).not.toBeNull();
    expect(await authenticateApiKey(key, later(90 * DAY_MS))).toBeNull();
    expect(
      (await listApiKeys(userId, later(91 * DAY_MS))).keys[0],
    ).toMatchObject({ expired: true });

    const short = await create({ expiresInDays: 1 });
    expect(short.apiKey.expiresAt).toBe(later(DAY_MS).toISOString());
  });

  it("rejects bad input and stores nothing", async () => {
    for (const [patch, code] of [
      [{ name: "   " }, "invalid_name"],
      [{ name: "x".repeat(101) }, "invalid_name"],
      [{ scopes: [] }, "invalid_scopes"],
      [{ scopes: ["rankheld:admin"] }, "invalid_scopes"],
      [{ scopes: ["offline_access"] }, "invalid_scopes"],
      [{ scopes: ["rankheld:project:read", "nope"] }, "invalid_scopes"],
      [{ expiresInDays: 0 }, "invalid_expiry"],
      [{ expiresInDays: 366 }, "invalid_expiry"],
      [{ expiresInDays: 1.5 }, "invalid_expiry"],
      [{ projects: [] }, "invalid_projects"],
    ] as const) {
      await expect(
        create(patch as Partial<McpApiKeyCreateRequest>),
      ).rejects.toMatchObject({ statusCode: 400, data: { code } });
    }
    expect(await db.select().from(mcpApiKeys)).toEqual([]);
  });

  it("only takes own projects, and does not say whether another exists", async () => {
    for (const cuid of [foreign.cuid, "key-does-not-exist"]) {
      await expect(
        create({ projects: [first.cuid, cuid] }),
      ).rejects.toMatchObject({
        statusCode: 404,
        message: "Project not found",
      });
    }
    expect(await db.select().from(mcpApiKeys)).toEqual([]);
  });

  it("offers the user's own projects and no operator scope", async () => {
    const options = await getApiKeyOptions(userId);
    expect(options.projects.map((p) => p.cuid)).toEqual(["key-p1", "key-p2"]);
    expect(options.scopes).toEqual([
      { scope: "rankheld:project:read", paid: false },
      { scope: "rankheld:analysis:read", paid: false },
      { scope: "rankheld:analytics:read", paid: false },
      { scope: "rankheld:annotation:write", paid: false },
      { scope: "rankheld:context:write", paid: false },
      { scope: "rankheld:keyword:write", paid: true },
      { scope: "rankheld:indexing:write", paid: false },
    ]);
    expect(options.defaultExpiryDays).toBe(90);
  });

  it("grants exactly the chosen scopes and projects", async () => {
    const { key, apiKey } = await create({
      projects: [second.cuid, second.cuid],
      scopes: ["rankheld:analysis:read"],
    });
    expect(apiKey).toMatchObject({
      allProjects: false,
      projects: [{ cuid: "key-p2", name: "Two" }],
    });
    expect(await authenticateApiKey(key, NOW)).toEqual({
      keyId: apiKey.id,
      userId,
      clientId: `api-key:${apiKey.id}`,
      scopes: ["rankheld:analysis:read"],
      projectCuids: ["key-p2"],
    });

    const all = await create();
    expect(await authenticateApiKey(all.key, NOW)).toMatchObject({
      projectCuids: null,
    });
  });

  it("drops a scope that is not user-grantable, even if it was stored", async () => {
    const { key } = await create();
    await db.update(mcpApiKeys).set({
      scopes: ["rankheld:admin", "offline_access", "rankheld:project:read"],
    });
    expect((await authenticateApiKey(key, NOW))?.scopes).toEqual([
      "rankheld:project:read",
    ]);
  });

  it("checks project ownership again at use", async () => {
    const { key } = await create({ projects: [first.cuid, second.cuid] });
    await db
      .update(projects)
      .set({ userId: otherId })
      .where(eq(projects.id, first.id));
    expect((await authenticateApiKey(key, NOW))?.projectCuids).toEqual([
      "key-p2",
    ]);

    await db.delete(projects).where(eq(projects.id, second.id));
    // Never widens to "all" once the selection is gone.
    expect((await authenticateApiKey(key, NOW))?.projectCuids).toEqual([]);
  });

  it("records the last use, at most once a minute", async () => {
    const { key } = await create();
    const lastUsed = async () =>
      (await listApiKeys(userId, NOW)).keys[0]!.lastUsedAt;
    expect(await lastUsed()).toBeNull();

    await authenticateApiKey(key, later(1000));
    expect(await lastUsed()).toBe(later(1000).toISOString());
    await authenticateApiKey(key, later(30_000));
    expect(await lastUsed()).toBe(later(1000).toISOString());
    await authenticateApiKey(key, later(120_000));
    expect(await lastUsed()).toBe(later(120_000).toISOString());
  });

  it("answers null for anything that is not a usable key", async () => {
    const { key } = await create();
    for (const presented of [
      "",
      "rh_",
      `rh_${"A".repeat(43)}`,
      `${key}x`,
      key.slice(0, -1),
      createHash("sha256").update(key).digest("base64url"),
    ]) {
      expect(await authenticateApiKey(presented, NOW)).toBeNull();
    }
  });

  it("stops working the moment it is revoked, only for its owner to do", async () => {
    const { key, apiKey } = await create();
    for (const [who, id] of [
      [otherId, apiKey.id],
      [userId, "key-does-not-exist"],
    ] as const) {
      await expect(revokeApiKey(who, id, NOW)).rejects.toMatchObject({
        statusCode: 404,
        message: "API key not found",
      });
    }
    expect(await authenticateApiKey(key, NOW)).not.toBeNull();

    await revokeApiKey(userId, apiKey.id, NOW);
    expect(await authenticateApiKey(key, NOW)).toBeNull();
    expect((await listApiKeys(userId, NOW)).keys).toEqual([]);
    await revokeApiKey(userId, apiKey.id, NOW);
  });

  it("is lost by a banned user, for good", async () => {
    const { key } = await create();
    await updateUser(userId, { ban: true });
    expect(await authenticateApiKey(key, NOW)).toBeNull();
    await expect(create()).rejects.toMatchObject({ statusCode: 403 });

    await updateUser(userId, { unban: true });
    expect(await authenticateApiKey(key, NOW)).toBeNull();
  });

  it("is refused while the user is banned, whatever set the ban", async () => {
    const { key } = await create();
    await db.update(user).set({ bannedAt: NOW }).where(eq(user.id, userId));
    expect(await authenticateApiKey(key, NOW)).toBeNull();
  });

  it("disappears with a deleted user", async () => {
    const { key } = await create();
    await db.delete(projects).where(eq(projects.userId, userId));
    await db.delete(user).where(eq(user.id, userId));
    expect(await authenticateApiKey(key, NOW)).toBeNull();
    expect(await db.select().from(mcpApiKeys)).toEqual([]);
  });
});
