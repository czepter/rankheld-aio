import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  dataforseoLocations,
  domainMetrics,
  projects,
  providerCostEntries,
  user,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  DataForSeoTransportError,
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import {
  makeProject,
  makeTrackedCompetitor,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";

vi.mock("#server/emails/send", () => ({ sendEmail: vi.fn() }));

const { sendEmail } = await import("#server/emails/send");
const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const watch = await import("../watch");
const compare = await import("../compare");

/** What the provider answers for one domain, changed per test. */
const figures = {
  traffic: 1000,
  rank: 40,
  lost: [] as string[],
  spam: [] as string[],
};
const sent: { path: string; body: Record<string, unknown> }[] = [];
let timeoutNext = false;

const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  const body = (
    JSON.parse(request.body ?? "[]") as Record<string, unknown>[]
  )[0]!;
  sent.push({ path, body });
  if (timeoutNext) {
    timeoutNext = false;
    throw new DataForSeoTransportError("timeout", "timed out", null, path);
  }
  // The provider's list prices: more than estimated would break the budget.
  const cost = path.endsWith("/domain_rank_overview/live") ? 0.01212 : 0.024036;
  const answer = (result: unknown) => ({
    status: 200,
    json: {
      status_code: 20000,
      cost,
      tasks: [
        {
          id: `task-${sent.length}`,
          status_code: 20000,
          cost,
          result: [result],
        },
      ],
    },
  });

  if (path.endsWith("/domain_rank_overview/live")) {
    return answer({
      items: [{ metrics: { organic: { etv: figures.traffic, count: 120 } } }],
    });
  }
  if (path.endsWith("/summary/live")) {
    return answer({
      target: body.target,
      rank: figures.rank,
      backlinks: 1200,
      referring_domains: 80,
      backlinks_spam_score: 12,
    });
  }
  if (path.endsWith("/backlinks/live")) {
    const lost = JSON.stringify(body.filters).includes("is_lost");
    const urls = lost ? figures.lost : figures.spam;
    return answer({
      total_count: urls.length,
      items: urls.map((url) => ({
        url_from: url,
        url_to: "https://example.com/",
        domain_from_rank: 50,
        backlink_spam_score: lost ? 0 : 70,
      })),
    });
  }
  throw new Error(`unexpected path ${path}`);
};

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

const at = (day: string) => new Date(`${day}T05:00:00Z`);

async function setup() {
  await db.insert(dataforseoLocations).values({
    locationCode: 2276,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
    labsLanguageCodes: ["de"],
  });
  await db.insert(user).values({
    id: "admin-1",
    name: "Admin",
    email: "admin@example.com",
    emailVerified: true,
    role: "admin",
  });
  await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: "https://example.com",
  });
  return { owner, project };
}

async function switchOn(owner: { id: string }, project: { cuid: string }) {
  const estimate = await watch.estimateDomainWatch(
    owner.id,
    project.cuid,
    "weekly",
  );
  return watch.setDomainWatch(owner.id, project.cuid, {
    interval: "weekly",
    maxCostUsd: estimate.maxUsd,
  });
}

beforeEach(async () => {
  await truncateAll();
  const redis = getRedis();
  const keys = await redis.keys("provider:*");
  if (keys.length > 0) await redis.del(...keys);
  sent.length = 0;
  timeoutNext = false;
  Object.assign(figures, { traffic: 1000, rank: 40, lost: [], spam: [] });
  vi.mocked(sendEmail).mockClear();
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(transport);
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

describeIntegration("domain watch", () => {
  it("shows the monthly cost and sends nothing until it is confirmed", async () => {
    const { owner, project } = await setup();

    const estimate = await watch.estimateDomainWatch(
      owner.id,
      project.cuid,
      "weekly",
    );
    expect(estimate.maxUsd).toBeGreaterThan(0);
    await expect(
      watch.setDomainWatch(owner.id, project.cuid, { interval: "weekly" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(await watch.listDueDomainWatches(at("2026-12-13"))).toEqual([]);
    expect(await watch.runDomainWatchFor(project.cuid)).toEqual({
      status: "skipped",
      reason: "not_due",
    });
    expect(sent).toHaveLength(0);
  });

  it("stores a reading and mails once the figures fall", async () => {
    const { owner, project } = await setup();
    await switchOn(owner, project);
    expect(await watch.listDueDomainWatches(at("2026-12-01"))).toEqual([
      { id: project.id, cuid: project.cuid },
    ]);

    await watch.runDomainWatchFor(project.cuid, at("2026-12-01"));
    expect(sendEmail).not.toHaveBeenCalled();

    Object.assign(figures, {
      traffic: 500,
      rank: 30,
      lost: ["https://partner.test/page"],
      spam: ["https://spam.test/page"],
    });
    const result = await watch.runDomainWatchFor(
      project.cuid,
      at("2026-12-08"),
    );
    expect(result).toEqual({ status: "recorded", alerts: 4 });
    expect(sendEmail).toHaveBeenCalledTimes(1);

    const status = await watch.getDomainWatch(owner.id, project.cuid);
    expect(status.history.map((row) => row.day)).toEqual([
      "2026-12-08",
      "2026-12-01",
    ]);
    expect(status.history[0]).toMatchObject({
      estimatedTraffic: 500,
      organicKeywords: 120,
      rank: 30,
      referringDomains: 80,
    });
    expect(status.history[0]!.alerts.map((alert) => alert.kind)).toEqual([
      "traffic_drop",
      "rank_drop",
      "links_lost",
      "spam_links",
    ]);
    const lostRequest = sent.find((entry) =>
      JSON.stringify(entry.body.filters ?? []).includes("is_lost"),
    );
    expect(lostRequest?.body.backlinks_status_type).toBe("all");
  });

  it("does not pay twice for a day, also after a timeout", async () => {
    const { owner, project } = await setup();
    await switchOn(owner, project);
    timeoutNext = true;

    await expect(
      watch.runDomainWatchFor(project.cuid, at("2026-12-01")),
    ).rejects.toBeDefined();
    const after = sent.length;

    expect(
      await watch.runDomainWatchFor(project.cuid, at("2026-12-01")),
    ).toEqual({ status: "skipped", reason: "not_due" });
    expect(sent).toHaveLength(after);
    const [row] = await db
      .select()
      .from(domainMetrics)
      .where(eq(domainMetrics.projectId, project.id));
    expect(row!.state).toBe("failed");
    expect(
      (await watch.getDomainWatch(owner.id, project.cuid)).history,
    ).toEqual([]);
  });
});

describeIntegration("domain comparison", () => {
  it("reads nothing without a yes and then stores every domain", async () => {
    const { owner, project } = await setup();
    await makeTrackedCompetitor({
      projectId: project.id,
      domain: "rival.test",
    });

    const before = await compare.getDomainComparison(owner.id, project.cuid);
    expect(before.domains).toEqual([
      { domain: "example.com", own: true, metric: null },
      { domain: "rival.test", own: false, metric: null },
    ]);
    await expect(
      compare.fetchDomainComparison(owner.id, project.cuid, {}),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(sent).toHaveLength(0);

    const estimate = await compare.estimateDomainComparison(
      owner.id,
      project.cuid,
    );
    const after = await compare.fetchDomainComparison(owner.id, project.cuid, {
      maxCostUsd: estimate.maxUsd,
    });

    expect(after.domains.map((entry) => entry.metric?.rank)).toEqual([40, 40]);
    expect(after.domains[1]!.metric).toMatchObject({
      estimatedTraffic: 1000,
      organicKeywords: 120,
      backlinks: 1200,
    });
    // The comparison does not ask for link lists.
    expect(sent.some((entry) => entry.path.endsWith("/backlinks/live"))).toBe(
      false,
    );
    expect(await db.select().from(providerCostEntries)).toHaveLength(4);
  });

  it("is not there for another user", async () => {
    const { project } = await setup();
    const stranger = await makeUser();

    await expect(
      compare.getDomainComparison(stranger.id, project.cuid),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("stores the reading but mails nothing while the owner switched the mails off", async () => {
    const { owner, project } = await setup();
    await switchOn(owner, project);
    await watch.runDomainWatchFor(project.cuid, at("2026-12-01"));
    await updateInstanceSettings(owner.id, { "teams.enabled": true });
    await db
      .update(projects)
      .set({ mailsEnabled: false })
      .where(eq(projects.id, project.id));

    Object.assign(figures, { traffic: 500, rank: 30 });
    const result = await watch.runDomainWatchFor(
      project.cuid,
      at("2026-12-08"),
    );

    expect(result).toMatchObject({ status: "recorded" });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(
      (await watch.getDomainWatch(owner.id, project.cuid)).history,
    ).toHaveLength(2);
  });

  it("mails a muted project again while teams are off", async () => {
    const { owner, project } = await setup();
    await switchOn(owner, project);
    await watch.runDomainWatchFor(project.cuid, at("2026-12-01"));
    await updateInstanceSettings(owner.id, { "teams.enabled": false });
    await db
      .update(projects)
      .set({ mailsEnabled: false })
      .where(eq(projects.id, project.id));

    Object.assign(figures, { traffic: 500, rank: 30 });
    await watch.runDomainWatchFor(project.cuid, at("2026-12-08"));

    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
