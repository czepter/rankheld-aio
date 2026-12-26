import { rmSync } from "node:fs";

import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  analyticsDaily,
  gaConnections,
  mcpApiKeys,
  mcpOauthClients,
  pageSnapshots,
  projectAnalyticsSources,
  serpOwnPositions,
  session,
  verification,
} from "#server/db/schema.postgres";
import {
  __resetSerpRawStorageForTests,
  getSerpRawStorage,
} from "#server/infra/serp-raw-storage";
import {
  requestAccountDeletion,
  retryAccountDeletion,
  runAccountDeletion,
  getAccountDeletionState,
} from "#server/services/admin/account-deletion";
import { enqueueStaleAccountDeletions } from "#server/services/admin/account-deletion-queue";
import { listReachableProjectIds } from "#server/repositories/account-data.repo";
import { __setGaTransportFactoryForTests } from "#server/services/analytics/ga-transport";
import { queues } from "#server/workers/queues";
import {
  makeAnnotation,
  makeBingConnection,
  makeBingSite,
  makeBingTrafficDaily,
  makeDaily,
  makeDailyPage,
  makeGscProperty,
  makeMcpOauthConsent,
  makePage,
  makeProject,
  makeProjectInvitation,
  makeProjectMember,
  makeSerpKeyword,
  makeSerpRanking,
  makeTeam,
  makeTeamMember,
  makeTrackedKeyword,
  makeUser,
  makeWorkerTaskEvent,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";

const rawBase = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? "/tmp"}/serp-raw-deletion-${process.pid}`;
  process.env.SERP_RAW_BASE = dir;
  return dir;
});

const VICTIM = "del-victim";
const VICTIM_EMAIL = "victim@example.com";
const OTHER = "del-other";
const ADMIN = "del-admin";
const DAY = "2024-03-05";

const revoke = vi.fn(async () => {});

async function countOf(table: string, where = "true"): Promise<number> {
  const [row] = await db.execute<{ c: number }>(
    sql.raw(`select count(*)::int as c from "${table}" where ${where}`),
  );
  return row!.c;
}

async function compress(table: string) {
  await db.execute(
    sql.raw(
      `select compress_chunk(chunk, true) from show_chunks('${table}') as chunk`,
    ),
  );
  const compressed = await countOf(
    'timescaledb_information"."chunks',
    `hypertable_name = '${table}' and is_compressed`,
  );
  expect(compressed, table).toBeGreaterThan(0);
}

async function trackedUnit(projectIds: number[], keyword: string) {
  const unit = await makeSerpKeyword({
    keyword,
    normalizedKeyword: keyword,
  });
  for (const projectId of projectIds) {
    await makeTrackedKeyword({
      projectId,
      serpKeywordId: unit.id,
      keyword,
      normalizedKeyword: keyword,
    });
  }
  await makeSerpRanking({ serpKeywordId: unit.id, date: DAY, items: [] });
  await db
    .insert(serpOwnPositions)
    .values({ serpKeywordId: unit.id, domain: "example.com", date: DAY });
  await getSerpRawStorage().setItem(`${unit.id}/${DAY}/task.json`, "{}");
  return unit;
}

async function fixture() {
  await makeUser({ id: ADMIN });
  await makeUser({ id: VICTIM, email: VICTIM_EMAIL });
  await makeUser({ id: OTHER });
  const first = await makeProject({ userId: VICTIM });
  const second = await makeProject({ userId: VICTIM });
  const foreign = await makeProject({ userId: OTHER });

  const property = await makeGscProperty({
    projectId: first.id,
    userId: VICTIM,
  });
  const page = await makePage({
    projectId: first.id,
    url: "https://example.com/a",
  });
  await makeDaily({ propertyId: property.id, date: DAY });
  await makeDailyPage({
    propertyId: property.id,
    date: DAY,
    pageUrl: "https://example.com/a",
    pageId: page.id,
  });
  await db.insert(pageSnapshots).values({
    projectId: first.id,
    pageId: page.id,
    validForDate: DAY,
    clicks: 1,
    impressions: 1,
    ctr: 1,
    position: 1,
  });

  const [ga] = await db
    .insert(gaConnections)
    .values({
      cuid: "del-ga",
      userId: VICTIM,
      googleAccountEmail: "ga@example.com",
      accessTokenEncrypted: "a",
      refreshTokenEncrypted: "r",
      scopes: [],
      expiresAt: new Date(),
    })
    .returning({ id: gaConnections.id });
  const [source] = await db
    .insert(projectAnalyticsSources)
    .values({
      cuid: "del-source",
      projectId: first.id,
      provider: "google",
      gaConnectionId: ga!.id,
      siteId: "1",
      siteName: "Site",
    })
    .returning({ id: projectAnalyticsSources.id });
  await db.insert(analyticsDaily).values({
    analyticsSourceId: source!.id,
    date: DAY,
    sessions: 1,
    activeUsers: 1,
    newUsers: 1,
    screenPageViews: 1,
    engagedSessions: 1,
    engagementRate: 1,
    averageSessionDuration: 1,
    keyEvents: 0,
  } as typeof analyticsDaily.$inferInsert);

  const bing = await makeBingConnection({ userId: VICTIM });
  const site = await makeBingSite({
    projectId: first.id,
    bingConnectionId: bing.id,
  });
  await makeBingTrafficDaily({ siteId: site.id, date: DAY });
  await makeWorkerTaskEvent({ projectId: first.id });
  await makeWorkerTaskEvent({ projectGscPropertyId: property.id });

  const orphan = await trackedUnit([first.id, second.id], "orphan");
  const shared = await trackedUnit([first.id, foreign.id], "shared");

  // The victim works in somebody else's project, with their own connection.
  await makeProjectMember({
    projectId: foreign.id,
    userId: VICTIM,
    role: "editor",
  });
  await makeAnnotation({
    projectId: foreign.id,
    userId: VICTIM,
    date: DAY,
    idempotencyKey: "same",
  });
  await makeAnnotation({
    projectId: foreign.id,
    userId: OTHER,
    date: DAY,
    idempotencyKey: "same",
  });
  const foreignProperty = await makeGscProperty({
    projectId: foreign.id,
    userId: VICTIM,
  });
  await makeDaily({ propertyId: foreignProperty.id, date: DAY });

  await db.insert(session).values({
    id: "del-session",
    token: "del-token",
    userId: VICTIM,
    expiresAt: new Date(Date.now() + 86_400_000),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.insert(mcpApiKeys).values({
    cuid: "del-key",
    userId: VICTIM,
    name: "key",
    keyHash: "hash",
    keyHint: "hint",
    scopes: [],
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  await db.insert(mcpOauthClients).values({
    cuid: "del-client-cuid",
    clientId: "del-client",
    clientName: "client",
    redirectUris: [],
    grantTypes: [],
    responseTypes: [],
    scope: "x",
    tokenEndpointAuthMethod: "none",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await makeMcpOauthConsent({ clientId: "del-client", userId: VICTIM });
  await makeProjectInvitation({ projectId: foreign.id, email: VICTIM_EMAIL });
  await db.insert(verification).values({
    id: "del-verification",
    identifier: "reset-password:abc",
    value: VICTIM,
    expiresAt: new Date(Date.now() + 86_400_000),
  });

  for (const table of [
    "gsc_daily",
    "gsc_daily_page",
    "page_snapshots",
    "analytics_daily",
    "bing_traffic_daily",
    "serp_own_positions",
  ]) {
    await compress(table);
  }
  return { first, foreign, foreignProperty, orphan, shared };
}

const request = () =>
  requestAccountDeletion({
    userId: VICTIM,
    requestedBy: ADMIN,
    confirmEmail: ` ${VICTIM_EMAIL.toUpperCase()} `,
  });

describeIntegration("account deletion", () => {
  beforeEach(async () => {
    await truncateAll();
    await db.execute(sql`truncate table verification`);
    __resetSerpRawStorageForTests();
    revoke.mockReset();
    __setGaTransportFactoryForTests(async () => ({ revoke }) as never);
    await queues.accountDelete.obliterate({ force: true });
  });

  afterEach(() => __setGaTransportFactoryForTests());

  afterAll(async () => {
    await queues.accountDelete.obliterate({ force: true });
    await truncateAll();
    rmSync(rawBase, { recursive: true, force: true });
  });

  it("locks the account out on request and counts what will go", async () => {
    await fixture();
    expect((await getAccountDeletionState(VICTIM)).impact).toEqual({
      projects: 2,
      keywords: 3,
      connections: {
        searchConsole: 2,
        analytics: 1,
        bing: 1,
        analyticsTokens: 0,
      },
      memberships: 1,
      apiKeys: 1,
    });

    const deletion = await request();
    expect(deletion).toMatchObject({ status: "pending", projectsTotal: 2 });
    expect(await request()).toMatchObject({ status: "pending" });

    expect(await countOf("session")).toBe(0);
    expect(
      await countOf("user", `id = '${VICTIM}' and banned_at is null`),
    ).toBe(0);
    expect(await countOf("mcp_api_keys", "revoked_at is null")).toBe(0);
    expect(await countOf("mcp_oauth_consents", "revoked_at is null")).toBe(0);
    expect(await countOf("tracked_keywords", "active")).toBe(1);
    expect(
      await queues.accountDelete.getJob(`account-delete-${VICTIM}`),
    ).toBeTruthy();
    expect(revoke).not.toHaveBeenCalled();
  });

  it("counts and reaches the projects the account has through a team", async () => {
    const { foreign } = await fixture();
    const teamOnly = await makeProject({ userId: OTHER });
    const team = await makeTeam({
      userId: OTHER,
      projectIds: [teamOnly.id, foreign.id],
    });
    await makeTeamMember({ teamId: team.id, userId: VICTIM, role: "viewer" });

    // `foreign` is reached both ways and counts once.
    expect((await getAccountDeletionState(VICTIM)).impact?.memberships).toBe(2);
    expect(await listReachableProjectIds(VICTIM)).toEqual(
      expect.arrayContaining([foreign.id, teamOnly.id]),
    );
  });

  it("removes everything the account owns and nothing else", async () => {
    const { foreign, foreignProperty, orphan, shared } = await fixture();
    await request();
    await expect(runAccountDeletion(VICTIM)).resolves.toEqual({
      status: "done",
    });

    for (const table of [
      "gsc_connections",
      "ga_connections",
      "bing_connections",
      "project_analytics_sources",
      "analytics_daily",
      "bing_traffic_daily",
      "project_bing_sites",
      "gsc_daily_page",
      "page_snapshots",
      "pages",
      "session",
      "mcp_api_keys",
      "mcp_oauth_consents",
      "project_invitations",
      "verification",
      "project_members",
    ]) {
      expect(await countOf(table), table).toBe(0);
    }
    expect(await countOf("user", `id = '${VICTIM}'`)).toBe(0);
    expect(await countOf("projects")).toBe(1);
    expect(await countOf("worker_task_events", "task_name = 'test-task'")).toBe(
      0,
    );

    // The other account's project keeps its data and the annotation.
    expect(await countOf("gsc_daily")).toBe(1);
    expect(
      await countOf(
        "project_gsc_properties",
        `id = ${foreignProperty.id} and gsc_connection_id is null`,
      ),
    ).toBe(1);
    expect(
      await countOf(
        "performance_annotations",
        `project_id = ${foreign.id} and user_id = '${OTHER}'`,
      ),
    ).toBe(2);

    // The shared unit stays with its rankings and raw file.
    expect(await countOf("serp_keywords")).toBe(1);
    expect(
      await countOf("serp_rankings", `serp_keyword_id = ${shared.id}`),
    ).toBe(1);
    expect(await countOf("serp_rankings")).toBe(1);
    expect(await countOf("serp_own_positions")).toBe(1);
    await expect(
      getSerpRawStorage().getKeys(String(orphan.id)),
    ).resolves.toEqual([]);
    await expect(
      getSerpRawStorage().getKeys(String(shared.id)),
    ).resolves.toHaveLength(1);

    const state = await getAccountDeletionState(VICTIM);
    expect(state.impact).toBeNull();
    expect(state.deletion).toMatchObject({
      status: "done",
      step: null,
      projectsTotal: 2,
      projectsDeleted: 2,
      googleRevoked: 3,
      googleRevokeFailed: 0,
    });
    expect(
      await countOf("account_deletions", "email is null and name is null"),
    ).toBe(1);
    await expect(runAccountDeletion(VICTIM)).resolves.toEqual({
      status: "skipped",
    });
  });

  it("finishes although Google refuses the revoke", async () => {
    await fixture();
    revoke.mockRejectedValueOnce(new Error("network")).mockRejectedValueOnce({
      response: { status: 400, data: { error: "invalid_token" } },
    });
    await request();
    await runAccountDeletion(VICTIM);

    expect((await getAccountDeletionState(VICTIM)).deletion).toMatchObject({
      status: "done",
      googleRevoked: 2,
      googleRevokeFailed: 1,
    });
  });

  it("resumes after a stop between two projects", async () => {
    const { orphan } = await fixture();
    await request();

    await expect(
      runAccountDeletion(VICTIM, {
        afterProjectDeleted: () => {
          throw new Error("stopped");
        },
      }),
    ).rejects.toThrow("stopped");
    expect((await getAccountDeletionState(VICTIM)).deletion).toMatchObject({
      status: "failed",
      lastError: "stopped",
      projectsDeleted: 1,
    });
    expect(await countOf("projects", `user_id = '${VICTIM}'`)).toBe(1);
    expect(
      await countOf("user", `id = '${VICTIM}' and banned_at is not null`),
    ).toBe(1);

    await expect(retryAccountDeletion(VICTIM)).resolves.toMatchObject({
      status: "pending",
    });
    await runAccountDeletion(VICTIM);
    expect((await getAccountDeletionState(VICTIM)).deletion).toMatchObject({
      status: "done",
      projectsTotal: 2,
      projectsDeleted: 2,
      googleRevoked: 3,
    });
    expect(await countOf("serp_keywords", `id = ${orphan.id}`)).toBe(0);
    await expect(
      getSerpRawStorage().getKeys(String(orphan.id)),
    ).resolves.toEqual([]);
    await expect(retryAccountDeletion(VICTIM)).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it("queues a deletion nothing has touched for ten minutes", async () => {
    await fixture();
    await request();
    await queues.accountDelete.obliterate({ force: true });

    await expect(enqueueStaleAccountDeletions()).resolves.toBe(0);
    await expect(
      enqueueStaleAccountDeletions(new Date(Date.now() + 11 * 60_000)),
    ).resolves.toBe(1);
    expect(
      await queues.accountDelete.getJob(`account-delete-${VICTIM}`),
    ).toBeTruthy();
  });

  it("refuses oneself and a wrong confirmation, changing nothing", async () => {
    await fixture();
    await expect(
      requestAccountDeletion({
        userId: VICTIM,
        requestedBy: VICTIM,
        confirmEmail: VICTIM_EMAIL,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      requestAccountDeletion({
        userId: VICTIM,
        requestedBy: ADMIN,
        confirmEmail: "other@example.com",
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      message: "confirmation_mismatch",
    });

    expect(await countOf("account_deletions")).toBe(0);
    expect(await countOf("session")).toBe(1);
  });
});
