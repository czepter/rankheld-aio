import { domainToASCII } from "node:url";

import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  providerActualDaily,
  providerCharges,
  projects,
  providerCostEntries,
  serpKeywords,
  serpMeasurements,
  serpPreviewReads,
  serpPreviews,
  serpRankings,
  serpTaskLog,
  spendReservations,
  trackedCompetitors,
} from "#server/db/schema.postgres";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import { getRedis } from "#server/infra/redis";
import * as serpPreviewRepo from "#server/repositories/serp-preview.repo";
import { runExport } from "#server/services/exports/run-export";
import { setSpendGuard } from "#server/services/provider/spend-guard";
import { importSerpResult } from "#server/services/serp/import";
import { reconcileSerpTasks } from "#server/services/serp/reconcile";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import {
  makeDataforseoLanguage,
  makeDataforseoLocation,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import {
  acceptPreviewPostback,
  estimateSerpPreview,
  getSerpPreview,
  importSerpPreviewResult,
  listSerpPreviews,
  purgeOldSerpPreviews,
  startSerpPreview,
  sweepSerpPreviews,
} from "../serp-preview";

// Integration tests pin the pool to one connection, which serialises every
// transaction and hides races. This file races real connections on purpose
// (parallel starts), so it opens a pool of several; the module is loaded per file.
vi.hoisted(() => {
  process.env.DB_POOL_MAX = "10";
});

// The ledger write can be made to fail, to see what a paid post does when the
// books are out of reach. Everything else is the real ledger.
const ledger = vi.hoisted(() => ({ fails: false }));
vi.mock("#server/services/provider/ledger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#server/services/provider/ledger")>();
  return {
    ...actual,
    writeLedgerEntry: (...args: Parameters<typeof actual.writeLedgerEntry>) => {
      if (ledger.fails) throw new Error("ledger unavailable");
      return actual.writeLedgerEntry(...args);
    },
  };
});

// The queue is replaced: no test talks to BullMQ.
const queueAdd = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("#server/workers/queues", () => ({
  queues: { serpPreviewImport: { add: queueAdd } },
}));

type Call = { method: string; path: string; body: unknown };

const TASK_COST = 0.0012;

let calls: Call[] = [];
let posted: { id: string; tag: string }[] = [];
let taskResults = new Map<string, unknown>();
let readyTasks: { id: string; tag: string }[] = [];
let gotoAnswers = new Map<string, string>();
let nextTaskNumber = 0;
let failNextPost = false;
/** The transport takes the tasks and then loses the answer to the post. */
let lostAnswer: "timeout" | "reset" | "504" | "unreadable" | null = null;
/** Runs while the post is in flight, before the provider answers. */
let duringPost: (() => Promise<void>) | null = null;
type PostAnswer = {
  id: string | null;
  cost: number | null;
  /** A task refused inside an answer that is otherwise fine. */
  status?: number;
};
let postAnswers: (tasks: Record<string, unknown>[]) => PostAnswer[] = (tasks) =>
  tasks.map(() => ({ id: `task-${++nextTaskNumber}`, cost: TASK_COST }));

const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  const body = request.body ? JSON.parse(request.body) : undefined;
  calls.push({ method: request.method, path, body });

  if (path.endsWith("/organic/task_post")) {
    if (failNextPost) {
      failNextPost = false;
      return { status: 500, json: { status_code: 50000 } };
    }
    const tasks = body as Record<string, unknown>[];
    const answers = postAnswers(tasks);
    tasks.forEach((task, index) => {
      const id = answers[index]?.id;
      if (id && !answers[index]?.status) {
        posted.push({ id, tag: String(task.tag) });
      }
    });
    if (duringPost) await duringPost();
    if (lostAnswer === "timeout") {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    }
    if (lostAnswer === "reset") {
      throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    }
    if (lostAnswer === "504") return { status: 504, json: null };
    if (lostAnswer === "unreadable") return { status: 200, json: null };
    return {
      status: 200,
      json: {
        status_code: 20000,
        cost: answers.reduce((sum, a) => sum + (a.cost ?? 0), 0),
        tasks: answers.map((answer) => ({
          ...(answer.id ? { id: answer.id } : {}),
          status_code: answer.status ?? 20100,
          ...(answer.cost !== null ? { cost: answer.cost } : {}),
        })),
      },
    };
  }
  if (path.includes("/organic/task_get/advanced/")) {
    const id = path.split("/").pop()!;
    return {
      status: 200,
      json: taskResults.get(id) ?? {
        tasks: [{ id, status_code: 40602, status_message: "Task In Queue." }],
      },
    };
  }
  if (path.endsWith("/organic/tasks_ready")) {
    return {
      status: 200,
      json: { tasks: [{ status_code: 20000, result: readyTasks }] },
    };
  }
  if (path.includes("search_volume/tasks_ready")) {
    return {
      status: 200,
      json: { tasks: [{ status_code: 20000, result: [] }] },
    };
  }
  if (path.endsWith("/goto_url_converter")) {
    const requested = (body as { goto_urls: string[] }[])[0]!.goto_urls;
    return {
      status: 200,
      json: {
        tasks: [
          {
            status_code: 20000,
            result: requested.map((goto) => ({
              goto,
              url:
                gotoAnswers.get(goto.replace(/^https?:\/\/[^/]+/, "")) ?? null,
            })),
          },
        ],
      },
    };
  }
  throw new Error(`unexpected request ${request.method} ${path}`);
};

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

beforeEach(async () => {
  calls = [];
  posted = [];
  taskResults = new Map();
  readyTasks = [];
  gotoAnswers = new Map();
  nextTaskNumber = 0;
  failNextPost = false;
  lostAnswer = null;
  duringPost = null;
  ledger.fails = false;
  postAnswers = (tasks) =>
    tasks.map(() => ({ id: `task-${++nextTaskNumber}`, cost: TASK_COST }));
  queueAdd.mockClear();
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(transport);
  const redis = getRedis();
  const keys = await redis.keys("serp-preview:*");
  if (keys.length > 0) await redis.del(...keys);
});

afterEach(() => {
  setDataForSeoTransport(null);
  setSpendGuard(null);
  for (const [name, value] of [
    ["DATAFORSEO_LOGIN", savedEnv.login],
    ["DATAFORSEO_PASSWORD", savedEnv.password],
  ] as const) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
});

const REQUEST = {
  keyword: "Hochzeitslocation Thüringen",
  locationCode: 2276,
  languageCode: "de",
  device: "desktop" as const,
  depth: 10 as const,
  reads: 3,
};

async function setup(rootUrl?: string) {
  // The provider's reference lists: a market outside them is refused.
  await makeDataforseoLocation({
    locationCode: 2276,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
  });
  await makeDataforseoLanguage({ languageCode: "de", languageName: "German" });
  await makeDataforseoLanguage({
    languageCode: "zh-CN",
    languageName: "Chinese (Simplified)",
  });
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id, rootUrl });
  return { owner, project };
}

function items(domains: string[]) {
  return domains.map((domain, index) => ({
    type: "organic",
    rank_group: index + 1,
    rank_absolute: index + 1,
    url: `https://${domain}/page`,
    domain,
    title: `${domain} title`,
    description: `${domain} snippet`,
  }));
}

/** What task_get / postback answers for a posted read. */
function answer(
  read: { id: string; tag: string },
  domains: string[],
  options: { status?: number; cost?: number } = {},
) {
  return {
    status_code: 20000,
    tasks: [
      {
        id: read.id,
        status_code: options.status ?? 20000,
        status_message: options.status ? "failed" : "Ok.",
        cost: options.cost ?? TASK_COST,
        data: {
          keyword: "hochzeitslocation thüringen",
          location_code: 2276,
          language_code: "de",
          device: "desktop",
          depth: 10,
          tag: read.tag,
        },
        result: options.status
          ? null
          : [
              {
                datetime: "2026-12-11 10:00:00 +00:00",
                se_results_count: 100,
                items: items(domains),
              },
            ],
      },
    ],
  };
}

async function counts() {
  const [row] = await db.execute<{
    keywords: number;
    task_log: number;
    rankings: number;
    measurements: number;
  }>(sql`select
    (select count(*) from ${serpKeywords})::int as keywords,
    (select count(*) from ${serpTaskLog})::int as task_log,
    (select count(*) from ${serpRankings})::int as rankings,
    (select count(*) from ${serpMeasurements})::int as measurements`);
  return row!;
}

const postCalls = () =>
  calls.filter((call) => call.path.endsWith("/organic/task_post"));

describeIntegration("serp preview", () => {
  it("estimates without writing or calling the provider", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();

      const three = await estimateSerpPreview(owner.id, project.cuid, REQUEST);
      const one = await estimateSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      const deep = await estimateSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        depth: 100,
      });

      // One result page plus the poisoned-SERP check page, per read.
      expect(three.expectedUsd).toBeCloseTo(0.0036, 8);
      expect(three.maxUsd).toBeCloseTo(0.0036, 8);
      expect(one.expectedUsd).toBeCloseTo(0.0012, 8);
      expect(deep.expectedUsd).toBeCloseTo(3 * 11 * 0.0006, 8);
      expect(three).toMatchObject({
        cached: false,
        previewCuid: null,
        maxReads: 3,
      });
      expect(calls).toHaveLength(0);
      expect(await db.select().from(serpPreviews)).toHaveLength(0);
      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
    });
  });

  it("posts three tagged reads in one task_post and writes one ledger entry per read", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();

      const result = await startSerpPreview(owner.id, project.cuid, REQUEST);

      expect(result).toMatchObject({ created: true, cached: false });
      expect(result.preview).toMatchObject({
        state: "pending",
        readsRequested: 3,
        readsOk: 0,
        keyword: "Hochzeitslocation Thüringen",
      });
      expect(postCalls()).toHaveLength(1);
      const body = postCalls()[0]!.body as Record<string, unknown>[];
      expect(body).toHaveLength(3);
      expect(body.map((task) => task.tag)).toEqual([
        `rhpv|${result.preview.cuid}|1`,
        `rhpv|${result.preview.cuid}|2`,
        `rhpv|${result.preview.cuid}|3`,
      ]);
      expect(body[0]).toMatchObject({
        keyword: "hochzeitslocation thüringen",
        depth: 10,
        location_code: 2276,
        language_code: "de",
        device: "desktop",
      });

      const entries = await db.select().from(providerCostEntries);
      expect(entries).toHaveLength(3);
      expect(entries.every((entry) => entry.feature === "serp_preview")).toBe(
        true,
      );
      expect(entries.map((e) => e.externalTaskId).sort()).toEqual([
        "task-1",
        "task-2",
        "task-3",
      ]);
      const charges = await db.select().from(providerCharges);
      expect(charges).toHaveLength(3);
      expect(charges.every((charge) => charge.projectId === project.id)).toBe(
        true,
      );
      expect(
        charges.reduce((sum, charge) => sum + charge.chargedUsd, 0),
      ).toBeCloseTo(0.0036, 8);
      const [actual] = await db.select().from(providerActualDaily);
      expect(actual).toMatchObject({ feature: "serp_preview", calls: 3 });
      expect(actual!.costUsd).toBeCloseTo(0.0036, 8);

      const reads = await db.select().from(serpPreviewReads);
      expect(reads.map((read) => read.state)).toEqual([
        "posted",
        "posted",
        "posted",
      ]);
      const [row] = await db.select().from(serpPreviews);
      expect(row!.costUsd).toBeCloseTo(0.0036, 8);

      // Not a unit, not a measurement.
      expect(await counts()).toEqual({
        keywords: 0,
        task_log: 0,
        rankings: 0,
        measurements: 0,
      });
    });
  });

  it("fuses the reads when they arrive and closes the preview as done", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(
        owner.id,
        project.cuid,
        REQUEST,
      );

      const outcomes = [
        await importSerpPreviewResult(
          answer(posted[0]!, ["a.de", "b.de", "c.de"]),
        ),
        await importSerpPreviewResult(
          answer(posted[1]!, ["b.de", "a.de", "c.de"]),
        ),
      ];
      expect(outcomes.map((o) => o.ok)).toEqual([true, true]);
      const mid = await getSerpPreview(owner.id, project.cuid, preview.cuid);
      // The rows of the two reads are shown while the third is open.
      expect(mid).toMatchObject({
        state: "pending",
        readsOk: 2,
        provisional: true,
      });
      expect(mid.rows.map((row) => row.domain)).toEqual([
        "a.de",
        "b.de",
        "c.de",
      ]);

      await importSerpPreviewResult(
        answer(posted[2]!, ["a.de", "b.de", "x.de"]),
      );
      const done = await getSerpPreview(owner.id, project.cuid, preview.cuid);

      expect(done).toMatchObject({
        state: "done",
        readsOk: 3,
        readsFailed: 0,
        cached: true,
        expired: false,
      });
      expect(done.rows.map((row) => row.domain)).toEqual([
        "a.de",
        "b.de",
        "c.de",
        "x.de",
      ]);
      expect(done.rows[0]).toMatchObject({ readsPresent: 3, bestRank: 1 });
      expect(done.rows[3]).toMatchObject({ readsPresent: 1 });
      expect(done.expiresAt).not.toBeNull();
      const lifetime =
        new Date(done.expiresAt!).getTime() -
        new Date(done.completedAt!).getTime();
      expect(lifetime).toBe(12 * 60 * 60 * 1000);
    });
  });

  it("highlights the own domain and competitors when the preview is read, also a competitor added later", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      await importSerpPreviewResult(
        answer(posted[0]!, [
          "rival.de",
          "www.example.com",
          "later.de",
          "facebook.com",
        ]),
      );

      let dto = await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(dto.ownDomain).toBe("example.com");
      expect(dto.ownRank).toBe(2);
      expect(
        dto.rows.find((row) => row.domain === "example.com"),
      ).toMatchObject({ isOwn: true, isCompetitor: false });
      expect(dto.rows.find((row) => row.domain === "rival.de")).toMatchObject({
        isOwn: false,
        isCompetitor: false,
      });

      await db.insert(trackedCompetitors).values({
        projectId: project.id,
        domain: "later.de",
        label: "Spaeter",
      });
      dto = await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(dto.rows.find((row) => row.domain === "later.de")).toMatchObject({
        isCompetitor: true,
        competitorLabel: "Spaeter",
      });
      expect(
        dto.rows.find((row) => row.domain === "facebook.com")
          ?.isAggregatorDomain,
      ).toBe(true);
      expect(dto.competitors).toEqual([
        { domain: "later.de", label: "Spaeter" },
      ]);
    });
  });

  it("answers a repeat request from the stored preview: no task, no reservation, cost 0", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      // A limit makes the guard hold money, so a reservation would show.
      await updateInstanceSettings(owner.id, {
        "spend.projectMonthlyDefaultUsd": 50,
      });
      const first = await startSerpPreview(owner.id, project.cuid, REQUEST);
      for (const read of [...posted]) {
        await importSerpPreviewResult(answer(read, ["a.de", "b.de"]));
      }
      const reservationsBefore = await db.select().from(spendReservations);
      const postsBefore = postCalls().length;

      const again = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        // same key, other spelling
        keyword: "  hochzeitslocation   thüringen ",
      });
      const estimate = await estimateSerpPreview(
        owner.id,
        project.cuid,
        REQUEST,
      );

      expect(again).toMatchObject({ created: false, cached: true });
      expect(again.preview.cuid).toBe(first.preview.cuid);
      expect(postCalls()).toHaveLength(postsBefore);
      expect(await db.select().from(spendReservations)).toHaveLength(
        reservationsBefore.length,
      );
      expect(estimate).toMatchObject({
        expectedUsd: 0,
        maxUsd: 0,
        cached: true,
        previewCuid: first.preview.cuid,
      });
    });
  });

  it("shows the price again after 12 hours and fetches anew; refresh is a paid step", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const first = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      await importSerpPreviewResult(answer(posted[0]!, ["a.de"]));

      // Refresh while fresh: a new task is posted and the estimate says so.
      const refreshEstimate = await estimateSerpPreview(
        owner.id,
        project.cuid,
        {
          ...REQUEST,
          reads: 1,
          refresh: true,
        },
      );
      expect(refreshEstimate.cached).toBe(false);
      expect(refreshEstimate.expectedUsd).toBeCloseTo(0.0012, 8);
      const refreshed = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
        refresh: true,
      });
      expect(refreshed).toMatchObject({ created: true, cached: false });
      expect(refreshed.preview.cuid).not.toBe(first.preview.cuid);
      expect(postCalls()).toHaveLength(2);
      await importSerpPreviewResult(answer(posted[1]!, ["a.de"]));

      // Both are older than 12 hours now: the estimate is the price again.
      await db
        .update(serpPreviews)
        .set({ expiresAt: new Date(Date.now() - 60_000) });
      const estimate = await estimateSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      expect(estimate.cached).toBe(false);
      expect(estimate.expectedUsd).toBeCloseTo(0.0012, 8);
      // The expired rows stay readable.
      const stored = await getSerpPreview(
        owner.id,
        project.cuid,
        first.preview.cuid,
      );
      expect(stored).toMatchObject({ expired: true, cached: false });
      expect(stored.rows).toHaveLength(1);
    });
  });

  it("posts once for two parallel requests with the same key", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();

      const [a, b] = await Promise.all([
        startSerpPreview(owner.id, project.cuid, REQUEST),
        startSerpPreview(owner.id, project.cuid, REQUEST),
      ]);

      expect(a.preview.cuid).toBe(b.preview.cuid);
      expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
      expect(postCalls()).toHaveLength(1);
      expect(await db.select().from(serpPreviews)).toHaveLength(1);
      expect(await db.select().from(providerCostEntries)).toHaveLength(3);
    });
  });

  it("reports partial for 2 usable reads of 3, and failed with none, still paying for the posted tasks", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const partial = await startSerpPreview(owner.id, project.cuid, REQUEST);
      const reads = [...posted];
      await importSerpPreviewResult(answer(reads[0]!, ["a.de", "b.de"]));
      await importSerpPreviewResult(answer(reads[1]!, ["a.de", "b.de"]));
      await importSerpPreviewResult(answer(reads[2]!, [], { status: 50000 }));

      const dto = await getSerpPreview(
        owner.id,
        project.cuid,
        partial.preview.cuid,
      );
      expect(dto).toMatchObject({
        state: "partial",
        readsOk: 2,
        readsFailed: 1,
      });
      expect(dto.rows).toHaveLength(2);

      // Nothing usable.
      const failed = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        keyword: "andere suche",
        reads: 2,
      });
      for (const read of posted.slice(3)) {
        await importSerpPreviewResult(answer(read, [], { status: 50000 }));
      }
      const failedDto = await getSerpPreview(
        owner.id,
        project.cuid,
        failed.preview.cuid,
      );
      expect(failedDto).toMatchObject({
        state: "failed",
        readsOk: 0,
        readsFailed: 2,
        rows: [],
      });
      expect(failedDto.chargedUsd).toBeCloseTo(0.0024, 8);
      // 3 + 2 posted tasks are all in the ledger.
      expect(await db.select().from(providerCostEntries)).toHaveLength(5);
    });
  });

  it("leaves a read that is not ready alone and ignores a delivery twice", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      const read = posted[0]!;

      const notReady = await importSerpPreviewResult({
        tasks: [
          {
            id: read.id,
            status_code: 40602,
            tag: read.tag,
            data: { tag: read.tag },
          },
        ],
      });
      expect(notReady).toMatchObject({ ok: false, reason: "not-ready" });
      expect((await db.select().from(serpPreviewReads))[0]!.state).toBe(
        "posted",
      );

      expect(
        await importSerpPreviewResult(answer(read, ["a.de"])),
      ).toMatchObject({ ok: true, state: "ok" });
      expect(
        await importSerpPreviewResult(answer(read, ["z.de"])),
      ).toMatchObject({ ok: false, reason: "already-final" });
      const dto = await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(dto.rows.map((row) => row.domain)).toEqual(["a.de"]);
      // The result's cost equals the post answer: no adjustment entry.
      expect(await db.select().from(providerCostEntries)).toHaveLength(1);
    });
  });

  it("refuses a payload whose tag names another preview than the task's read", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await startSerpPreview(owner.id, project.cuid, { ...REQUEST, reads: 1 });
      const read = posted[0]!;

      const outcome = await importSerpPreviewResult(
        answer({ id: read.id, tag: "rhpv|someoneelse|1" }, ["a.de"]),
      );

      expect(outcome).toMatchObject({ ok: false, reason: "tag-mismatch" });
      expect((await db.select().from(serpPreviewReads))[0]!.state).toBe(
        "posted",
      );
    });
  });

  it("resolves Google goto links through the converter before storing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      const payload = answer(posted[0]!, ["x.de"]);
      const goto = "https://www.google.com/goto?url=abc";
      const row = payload.tasks[0]!.result![0]!.items[0]!;
      row.url = goto;
      row.domain = "google.com";
      gotoAnswers.set("/goto?url=abc", "https://www.example.com/landing");

      await importSerpPreviewResult(payload);

      const dto = await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(dto.rows[0]).toMatchObject({
        domain: "example.com",
        url: "https://www.example.com/landing",
        isOwn: true,
      });
    });
  });

  it("creates no keyword, task log, ranking or measurement and moves no tracked unit, also for a keyword the project tracks", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const measuredAt = new Date("2026-12-01T10:00:00Z");
      const unit = await makeSerpKeyword({
        keyword: "Hochzeitslocation Thüringen",
        normalizedKeyword: "hochzeitslocation thüringen",
        lastMeasuredAt: measuredAt,
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "Hochzeitslocation Thüringen",
        normalizedKeyword: "hochzeitslocation thüringen",
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-12-01",
        items: [
          {
            rank: 1,
            url: "https://tracked.de/",
            domain: "tracked.de",
            title: "t",
          },
        ],
      });
      const before = await counts();
      const rankingBefore = await db.select().from(serpRankings);

      const { preview } = await startSerpPreview(
        owner.id,
        project.cuid,
        REQUEST,
      );
      // Delivered as a postback payload to the measurement importer ...
      const payloads = posted.map((read) => answer(read, ["p.de", "q.de"]));
      for (const payload of payloads) {
        expect(
          await importSerpResult(payload, JSON.stringify(payload)),
        ).toEqual({
          ok: false,
          reason: "preview-task",
        });
      }
      // ... and through the preview path.
      for (const payload of payloads) await importSerpPreviewResult(payload);

      expect(await counts()).toEqual(before);
      expect(await db.select().from(serpRankings)).toEqual(rankingBefore);
      const [unitAfter] = await db
        .select()
        .from(serpKeywords)
        .where(eq(serpKeywords.id, unit.id));
      expect(unitAfter!.lastMeasuredAt).toEqual(measuredAt);
      expect(unitAfter!.lastEnqueuedAt).toBeNull();
      expect(
        (await getSerpPreview(owner.id, project.cuid, preview.cuid)).state,
      ).toBe("done");
    });
  });

  it("hands a postback to the worker queue by task id", async () => {
    await withCleanDb(async () => {
      expect(await acceptPreviewPostback("task-9")).toEqual({ queued: true });
      // The job id dedupes a postback and a pull of the same task.
      expect(queueAdd).toHaveBeenCalledWith(
        "serp-preview-import",
        { providerTaskId: "task-9", triggeredBy: "serp-preview" },
        { jobId: expect.stringMatching(/^serp-preview-import-task-9-\d+$/) },
      );
      expect(await acceptPreviewPostback(null)).toEqual({ queued: false });
    });
  });

  it("asks a worker to fetch reads older than 90 seconds, at most once a minute", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 2,
      });

      await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(queueAdd).not.toHaveBeenCalled();

      await db
        .update(serpPreviewReads)
        .set({ postedAt: new Date(Date.now() - 120_000) });
      await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(queueAdd).toHaveBeenCalledTimes(2);
      await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(queueAdd).toHaveBeenCalledTimes(2);
    });
  });

  it("reconcile imports a ready preview task of this instance, leaves another instance's unfetched and still skips foreign tasks", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      const read = posted[0]!;
      taskResults.set(read.id, answer(read, ["a.de", "b.de"]));
      readyTasks = [
        read,
        { id: "other-instance", tag: "rhpv|zzzz9999|1" },
        { id: "other-tool", tag: "something-else" },
      ];
      const before = await counts();

      const result = await reconcileSerpTasks();

      expect(result.previewImported).toBe(1);
      expect(result.foreignSkipped).toBe(2);
      const fetched = calls
        .filter((call) => call.path.includes("/task_get/"))
        .map((call) => call.path.split("/").pop());
      expect(fetched).toEqual([read.id]);
      expect(
        (await getSerpPreview(owner.id, project.cuid, preview.cuid)).state,
      ).toBe("done");
      expect((await counts()).task_log).toBe(before.task_log);
      expect((await counts()).rankings).toBe(before.rankings);
    });
  });

  it("fetches reads posted over 30 minutes ago by id, abandons after 6 hours and settles the preview", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(
        owner.id,
        project.cuid,
        REQUEST,
      );
      const [first, second, third] = posted;
      taskResults.set(first!.id, answer(first!, ["a.de", "b.de"]));
      const ago = (ms: number) => new Date(Date.now() - ms);
      const minutes = 60_000;
      await db
        .update(serpPreviewReads)
        .set({ postedAt: ago(40 * minutes) })
        .where(eq(serpPreviewReads.providerTaskId, first!.id));
      await db
        .update(serpPreviewReads)
        .set({ postedAt: ago(7 * 60 * minutes) })
        .where(eq(serpPreviewReads.providerTaskId, second!.id));
      await db
        .update(serpPreviewReads)
        .set({ postedAt: ago(7 * 60 * minutes) })
        .where(eq(serpPreviewReads.providerTaskId, third!.id));

      const sweep = await sweepSerpPreviews();

      expect(sweep).toMatchObject({ stale: 1, abandoned: 2, closed: 1 });
      const states = (await db.select().from(serpPreviewReads)).map(
        (read) => read.state,
      );
      expect(states.sort()).toEqual(["abandoned", "abandoned", "ok"]);
      const dto = await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(dto).toMatchObject({
        state: "partial",
        readsOk: 1,
        readsFailed: 2,
      });
      // The money was spent and recorded when the tasks were posted.
      expect(dto.chargedUsd).toBeCloseTo(0.0036, 8);
      expect(await db.select().from(providerCostEntries)).toHaveLength(3);
    });
  });

  it("holds the money and settles it at the post when a limit applies", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await updateInstanceSettings(owner.id, {
        "spend.projectMonthlyDefaultUsd": 10,
      });

      await startSerpPreview(owner.id, project.cuid, REQUEST);

      const [reservation] = await db.select().from(spendReservations);
      expect(reservation).toMatchObject({
        feature: "serp_preview",
        class: "adhoc",
        state: "settled",
        projectId: project.id,
      });
      expect(reservation!.reservedUsd).toBeCloseTo(0.0036, 8);
      expect(reservation!.settledUsd).toBeCloseTo(0.0036, 8);
      expect(reservation!.settledActualUsd).toBeCloseTo(0.0036, 8);
      const [row] = await db.select().from(serpPreviews);
      expect(row!.spendReservationId).toBe(reservation!.id);
    });
  });

  it("refuses over the spend limit, above maxCostUsd, without credentials and at 10 pending, and posts nothing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();

      // maxCostUsd below the estimate.
      await expect(
        startSerpPreview(owner.id, project.cuid, {
          ...REQUEST,
          maxCostUsd: 0.001,
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        data: { code: "cost_above_max" },
      });
      // maxCostUsd equal to the estimate passes.
      expect(
        await startSerpPreview(owner.id, project.cuid, {
          ...REQUEST,
          keyword: "genug",
          maxCostUsd: 0.0036,
        }),
      ).toMatchObject({ created: true });
      // Over the project's monthly limit (limits are whole cents; the ad-hoc
      // ceiling is 90 %, so 0.009 USD is the room: two previews fit, a third not).
      await updateInstanceSettings(owner.id, {
        "spend.projectMonthlyDefaultUsd": 0.01,
      });
      await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        keyword: "zweite",
      });
      const postsAtLimit = postCalls().length;
      await expect(
        startSerpPreview(owner.id, project.cuid, {
          ...REQUEST,
          keyword: "zu teuer",
        }),
      ).rejects.toMatchObject({
        statusCode: 402,
        data: { code: "spend_limit_reached" },
      });
      expect(postCalls()).toHaveLength(postsAtLimit);
      await updateInstanceSettings(owner.id, {
        "spend.projectMonthlyDefaultUsd": null,
      });

      // No credentials.
      process.env.DATAFORSEO_LOGIN = "";
      await expect(
        startSerpPreview(owner.id, project.cuid, {
          ...REQUEST,
          keyword: "ohne login",
        }),
      ).rejects.toMatchObject({ data: { code: "provider_not_configured" } });
      process.env.DATAFORSEO_LOGIN = "test-login";

      // Ten pending previews.
      for (let index = 0; index < 7; index += 1) {
        await startSerpPreview(owner.id, project.cuid, {
          ...REQUEST,
          keyword: `fuellung ${index}`,
          reads: 1,
        });
      }
      expect(
        await db
          .select()
          .from(serpPreviews)
          .where(eq(serpPreviews.state, "pending")),
      ).toHaveLength(9);
      await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        keyword: "zehnte",
        reads: 1,
      });
      const postsAtTen = postCalls().length;
      await expect(
        startSerpPreview(owner.id, project.cuid, {
          ...REQUEST,
          keyword: "elfte",
          reads: 1,
        }),
      ).rejects.toMatchObject({
        statusCode: 429,
        data: { code: "too_many_pending" },
      });

      expect(postCalls()).toHaveLength(postsAtTen);
      // The refused requests left no preview and no open reservation.
      expect(await db.select().from(serpPreviews)).toHaveLength(10);
      const open = await db
        .select()
        .from(spendReservations)
        .where(eq(spendReservations.state, "open"));
      expect(open).toHaveLength(0);
    });
  });

  it("keeps a preview whose task_post failed as failed with a reason and releases the reservation", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await updateInstanceSettings(owner.id, {
        "spend.projectMonthlyDefaultUsd": 10,
      });
      postAnswers = (tasks) => tasks.map(() => ({ id: null, cost: null }));

      await expect(
        startSerpPreview(owner.id, project.cuid, REQUEST),
      ).rejects.toMatchObject({ data: { code: "provider_failed" } });

      // The row stays, so a parallel request that was handed it does not
      // see it vanish; a failed row is never a cache hit.
      const rows = await db.select().from(serpPreviews);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        state: "failed",
        failureReason: "not_posted",
      });
      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
      const [reservation] = await db.select().from(spendReservations);
      expect(reservation!.state).toBe("released");
    });
  });

  it("records a slot without a task id as a failed read and charges the others", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      postAnswers = (tasks) =>
        tasks.map((_, index) =>
          index === 1
            ? { id: null, cost: null }
            : { id: `task-${++nextTaskNumber}`, cost: TASK_COST },
        );

      const { preview } = await startSerpPreview(
        owner.id,
        project.cuid,
        REQUEST,
      );

      const reads = await db.select().from(serpPreviewReads);
      expect(reads.map((read) => read.state)).toEqual([
        "posted",
        "failed",
        "posted",
      ]);
      expect(preview).toMatchObject({ state: "pending" });
      expect(await db.select().from(providerCostEntries)).toHaveLength(2);
      const dto = await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(dto.readsFailed).toBe(1);
    });
  });

  it("charges the price table when the post answer carries no cost", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      postAnswers = (tasks) =>
        tasks.map(() => ({ id: `task-${++nextTaskNumber}`, cost: null }));

      await startSerpPreview(owner.id, project.cuid, { ...REQUEST, reads: 1 });

      const [charge] = await db.select().from(providerCharges);
      expect(charge!.chargedUsd).toBeCloseTo(0.0012, 8);
      const [entry] = await db.select().from(providerCostEntries);
      expect(entry!.costUsd).toBe(0);
    });
  });

  it("answers 404 for a project or preview of someone else", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const stranger = await makeUser();
      const strangerProject = await makeProject({ userId: stranger.id });
      const { preview } = await startSerpPreview(
        owner.id,
        project.cuid,
        REQUEST,
      );

      await expect(
        getSerpPreview(stranger.id, project.cuid, preview.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        getSerpPreview(stranger.id, strangerProject.cuid, preview.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        startSerpPreview(stranger.id, project.cuid, REQUEST),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        estimateSerpPreview(stranger.id, project.cuid, REQUEST),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(await listSerpPreviews(stranger.id, strangerProject.cuid)).toEqual(
        [],
      );
    });
  });

  it("does not let a same-key request of another project reuse the preview", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const other = await makeProject({ userId: owner.id });
      await startSerpPreview(owner.id, project.cuid, REQUEST);

      const second = await startSerpPreview(owner.id, other.cuid, REQUEST);

      expect(second).toMatchObject({ created: true, cached: false });
      expect(postCalls()).toHaveLength(2);
    });
  });

  it("validates the request and the instance maximum of reads", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await updateInstanceSettings(owner.id, {
        "research.serpPreview.maxReads": 2,
      });

      for (const bad of [
        { ...REQUEST, keyword: "   " },
        { ...REQUEST, keyword: "x".repeat(201) },
        { ...REQUEST, depth: 50 as never },
        { ...REQUEST, reads: 3 },
        { ...REQUEST, reads: 0 },
        { ...REQUEST, locationCode: -1 },
        { ...REQUEST, locationCode: 99999 },
        { ...REQUEST, languageCode: "not a code" },
        { ...REQUEST, languageCode: "fr" },
      ]) {
        await expect(
          startSerpPreview(owner.id, project.cuid, bad),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
      expect(
        await estimateSerpPreview(owner.id, project.cuid, REQUEST).catch(
          (error) => error.statusCode,
        ),
      ).toBe(400);
      const ok = await estimateSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: undefined,
      });
      expect(ok).toMatchObject({ units: 2, maxReads: 2 });
      expect(calls).toHaveLength(0);
    });
  });

  it("lists the newest previews of the project", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await startSerpPreview(owner.id, project.cuid, { ...REQUEST, reads: 1 });
      await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        keyword: "zweite",
        reads: 1,
        device: "mobile",
      });

      const list = await listSerpPreviews(owner.id, project.cuid, 20);

      expect(list.map((entry) => entry.keyword)).toEqual([
        "zweite",
        "Hochzeitslocation Thüringen",
      ]);
      expect(list[0]).toMatchObject({ device: "mobile", state: "pending" });
    });
  });

  it("exports rank, title, URL and domain of the stored result without calling the provider", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      await importSerpPreviewResult(answer(posted[0]!, ["a.de", "b.de"]));
      const callsBefore = calls.length;

      const file = await runExport(owner.id, project.cuid, "serp-preview", {
        format: "csv",
        locale: "en",
        previewCuid: preview.cuid,
      });

      expect(calls).toHaveLength(callsBefore);
      expect(file.rows).toBe(2);
      expect(file.body).toContain("Rank,Title,URL,Domain");
      expect(file.body).toContain("1,a.de title,https://a.de/page,a.de");
    });
  });

  it("deletes previews older than 30 days with their reads", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const old = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        keyword: "neu",
        reads: 1,
      });
      await db
        .update(serpPreviews)
        .set({ createdAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) })
        .where(eq(serpPreviews.cuid, old.preview.cuid));

      expect(await purgeOldSerpPreviews()).toBe(1);

      expect(await db.select().from(serpPreviews)).toHaveLength(1);
      expect(await db.select().from(serpPreviewReads)).toHaveLength(1);
      // The ledger keeps what was spent.
      expect(await db.select().from(providerCostEntries)).toHaveLength(2);
      expect(
        await db
          .select()
          .from(serpPreviews)
          .where(and(eq(serpPreviews.cuid, old.preview.cuid))),
      ).toHaveLength(0);
    });
  });
  it("holds the cap of 10 pending previews when 30 starts run in parallel", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();

      const outcomes = await Promise.allSettled(
        Array.from({ length: 30 }, (_, index) =>
          startSerpPreview(owner.id, project.cuid, {
            ...REQUEST,
            keyword: `parallel ${index}`,
            reads: 1,
          }),
        ),
      );

      const accepted = outcomes.filter((o) => o.status === "fulfilled");
      const refused = outcomes.filter(
        (o): o is PromiseRejectedResult => o.status === "rejected",
      );
      expect(accepted).toHaveLength(10);
      expect(refused).toHaveLength(20);
      expect(
        refused.every(
          (o) => (o.reason as { statusCode?: number }).statusCode === 429,
        ),
      ).toBe(true);
      // Only the accepted ones were posted and paid.
      expect(postCalls()).toHaveLength(10);
      expect(await db.select().from(providerCostEntries)).toHaveLength(10);
      expect(
        await db
          .select()
          .from(serpPreviews)
          .where(eq(serpPreviews.state, "pending")),
      ).toHaveLength(10);
    });
  });

  it("returns the charged amount to owners, null when the instance hides amounts, and never the provider cost", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      postAnswers = (tasks) =>
        tasks.map(() => ({ id: `task-${++nextTaskNumber}`, cost: 0.0007 }));
      const started = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 2,
      });

      // The charge is what the ledger charged the project, not an estimate.
      const [charge] = await db.select().from(providerCharges).limit(1);
      expect(charge!.chargedUsd).toBeCloseTo(0.0007, 8);
      expect(started.preview.chargedUsd).toBeCloseTo(0.0014, 8);
      expect(started.preview).not.toHaveProperty("costUsd");

      await updateInstanceSettings(owner.id, {
        "spend.ownersSeeAmounts": false,
      });
      const hidden = await getSerpPreview(
        owner.id,
        project.cuid,
        started.preview.cuid,
      );
      expect(hidden.chargedUsd).toBeNull();
      expect(JSON.stringify(hidden)).not.toContain("0.0014");
      const again = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 2,
      });
      expect(again.preview.chargedUsd).toBeNull();
    });
  });

  it("closes a preview whose reads were all stored but never closed when a delivery comes again", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      // The crash: the read was stored, the preview was not closed.
      await db.update(serpPreviewReads).set({
        state: "ok",
        items: items(["a.de"]).map((item) => ({
          rank: item.rank_group,
          url: item.url,
          domain: item.domain,
          title: item.title,
          description: item.description,
        })),
        retrievedAt: new Date(),
      });
      expect(
        (await getSerpPreview(owner.id, project.cuid, preview.cuid)).state,
      ).toBe("pending");

      const outcome = await importSerpPreviewResult(
        answer(posted[0]!, ["a.de"]),
      );

      expect(outcome).toMatchObject({ ok: false, reason: "already-final" });
      expect(
        (await getSerpPreview(owner.id, project.cuid, preview.cuid)).state,
      ).toBe("done");
    });
  });

  it("closes a pending preview that never got its reads within minutes, not hours", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const young = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      await db.delete(serpPreviewReads);
      // A crash between prepare and record left a pending preview without reads.
      const [row] = await db.select().from(serpPreviews);
      expect(row!.state).toBe("pending");

      expect((await sweepSerpPreviews()).closed).toBe(0);
      await db
        .update(serpPreviews)
        .set({ createdAt: new Date(Date.now() - 6 * 60_000) });
      const sweep = await sweepSerpPreviews();

      expect(sweep.closed).toBe(1);
      const dto = await getSerpPreview(
        owner.id,
        project.cuid,
        young.preview.cuid,
      );
      expect(dto).toMatchObject({ state: "failed", failureReason: "no_reads" });
      // The key is free again.
      expect(
        await startSerpPreview(owner.id, project.cuid, {
          ...REQUEST,
          reads: 1,
        }),
      ).toMatchObject({ created: true });
    });
  });

  it("shows fused rows of the reads that arrived while one read is slow, and closes as partial after an hour", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(
        owner.id,
        project.cuid,
        REQUEST,
      );
      await importSerpPreviewResult(answer(posted[0]!, ["a.de", "b.de"]));
      await importSerpPreviewResult(answer(posted[1]!, ["b.de", "a.de"]));

      const open = await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(open).toMatchObject({
        state: "pending",
        provisional: true,
        readsOk: 2,
        cached: false,
      });
      expect(open.rows.map((row) => row.domain)).toEqual(["a.de", "b.de"]);

      // Not yet: 59 minutes.
      await db
        .update(serpPreviews)
        .set({ createdAt: new Date(Date.now() - 59 * 60_000) });
      await sweepSerpPreviews();
      expect(
        (await getSerpPreview(owner.id, project.cuid, preview.cuid)).state,
      ).toBe("pending");

      await db
        .update(serpPreviews)
        .set({ createdAt: new Date(Date.now() - 61 * 60_000) });
      const sweep = await sweepSerpPreviews();
      expect(sweep.closed).toBe(1);
      const closed = await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(closed).toMatchObject({
        state: "partial",
        provisional: false,
        readsOk: 2,
        cached: true,
      });
      expect(closed.rows).toHaveLength(2);

      // The slow read arrives within the 6 hours: it updates the stored result.
      await importSerpPreviewResult(answer(posted[2]!, ["a.de", "z.de"]));
      const updated = await getSerpPreview(
        owner.id,
        project.cuid,
        preview.cuid,
      );
      expect(updated).toMatchObject({ state: "done", readsOk: 3 });
      expect(updated.rows.map((row) => row.domain)).toContain("z.de");
      // The lifetime of the closed preview is not restarted.
      expect(updated.expiresAt).toBe(closed.expiresAt);
    });
  });

  it("gives a preview that closed without any usable read a result when a late read arrives", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 2,
      });
      await db
        .update(serpPreviews)
        .set({ createdAt: new Date(Date.now() - 61 * 60_000) });
      await sweepSerpPreviews();
      expect(
        (await getSerpPreview(owner.id, project.cuid, preview.cuid)).state,
      ).toBe("failed");

      await importSerpPreviewResult(answer(posted[0]!, ["a.de"]));

      const dto = await getSerpPreview(owner.id, project.cuid, preview.cuid);
      expect(dto).toMatchObject({ state: "partial", readsOk: 1, cached: true });
      expect(dto.rows).toHaveLength(1);
    });
  });

  it("recognises an own domain and a competitor with an umlaut in either spelling", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("https://www.bäckerei-müller.de/");
      await db.insert(trackedCompetitors).values({
        projectId: project.id,
        domain: "käse-kontor.de",
        label: "Käse",
      });
      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });
      // The provider spells the own domain in Unicode, the competitor in punycode.
      await importSerpPreviewResult(
        answer(posted[0]!, [
          "www.bäckerei-müller.de",
          domainToASCII("käse-kontor.de"),
          "other.de",
        ]),
      );

      const dto = await getSerpPreview(owner.id, project.cuid, preview.cuid);

      expect(dto.ownDomain).toBe(domainToASCII("bäckerei-müller.de"));
      expect(dto.ownRank).toBe(1);
      expect(dto.rows.filter((row) => row.isOwn)).toHaveLength(1);
      expect(dto.rows.filter((row) => row.isCompetitor)).toHaveLength(1);
      expect(dto.rows.find((row) => row.isCompetitor)).toMatchObject({
        competitorLabel: "Käse",
      });
    });
  });

  it("keeps the failed preview a parallel request was handed, and the post that threw", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      failNextPost = true;

      await expect(
        startSerpPreview(owner.id, project.cuid, REQUEST),
      ).rejects.toBeDefined();

      const rows = await db.select().from(serpPreviews);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        state: "failed",
        failureReason: "not_posted",
      });
      // Not a cache hit: the next start posts again.
      const next = await startSerpPreview(owner.id, project.cuid, REQUEST);
      expect(next).toMatchObject({ created: true, cached: false });
      expect(postCalls()).toHaveLength(2);
    });
  });

  it("fetches at most `limit` stale reads per sweep run", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      for (const keyword of ["eins", "zwei", "drei"]) {
        await startSerpPreview(owner.id, project.cuid, {
          ...REQUEST,
          keyword,
          reads: 1,
        });
      }
      for (const read of posted) {
        taskResults.set(read.id, answer(read, ["a.de"]));
      }
      await db
        .update(serpPreviewReads)
        .set({ postedAt: new Date(Date.now() - 40 * 60_000) });

      const first = await sweepSerpPreviews(new Date(), undefined, 2);
      const second = await sweepSerpPreviews(new Date(), undefined, 2);

      expect(first.stale).toBe(2);
      expect(second.stale).toBe(1);
      expect(
        (await db.select().from(serpPreviews)).every((p) => p.state === "done"),
      ).toBe(true);
    });
  });

  it("sends the market in the provider's spelling of the language code", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await makeDataforseoLocation({
        locationCode: 2156,
        locationName: "China",
        countryIsoCode: "CN",
        locationType: "Country",
      });

      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        locationCode: 2156,
        languageCode: "ZH-cn",
        reads: 1,
      });

      expect(preview.market).toEqual({
        locationCode: 2156,
        languageCode: "zh-CN",
      });
      expect(
        (postCalls()[0]!.body as Record<string, unknown>[])[0],
      ).toMatchObject({
        language_code: "zh-CN",
        location_code: 2156,
      });
    });
  });

  it("reads an underscore spelling of a language code as the provider's", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await makeDataforseoLocation({
        locationCode: 2156,
        locationName: "China",
        countryIsoCode: "CN",
        locationType: "Country",
      });

      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        locationCode: 2156,
        languageCode: "zh_cn",
        reads: 1,
      });

      expect(preview.market.languageCode).toBe("zh-CN");
    });
  });

  it("takes the own rank from all fused rows, before the cut to the depth", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(
        owner.id,
        project.cuid,
        REQUEST,
      );
      const list = (prefix: string, own = false) => [
        ...Array.from({ length: 9 }, (_, i) => `${prefix}${i + 1}.de`),
        own ? "example.com" : `${prefix}10.de`,
      ];
      await importSerpPreviewResult(answer(posted[0]!, list("a")));
      await importSerpPreviewResult(answer(posted[1]!, list("b")));
      await importSerpPreviewResult(answer(posted[2]!, list("c", true)));

      const dto = await getSerpPreview(owner.id, project.cuid, preview.cuid);

      expect(dto.rows).toHaveLength(10);
      expect(dto.rows.some((row) => row.isOwn)).toBe(false);
      expect(dto.ownRank).toBeGreaterThan(10);
    });
  });

  it("lists previews without the stored result", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await startSerpPreview(owner.id, project.cuid, { ...REQUEST, reads: 1 });

      const rows = await serpPreviewRepo.listRecent(project.id, 5);

      expect(rows).toHaveLength(1);
      expect(rows[0]).not.toHaveProperty("result");
    });
  });

  it("takes only the preview in the export request", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const { preview } = await startSerpPreview(owner.id, project.cuid, {
        ...REQUEST,
        reads: 1,
      });

      await expect(
        runExport(owner.id, project.cuid, "serp-preview", {
          format: "csv",
          locale: "en",
          previewCuid: preview.cuid,
          filters: { runCuid: "-" },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        runExport(owner.id, project.cuid, "serp-preview", {
          format: "csv",
          locale: "en",
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });
  describe.each([
    ["a timeout", "timeout"],
    ["a connection reset after sending", "reset"],
    ["a gateway timeout status", "504"],
    ["a 200 that is not JSON", "unreadable"],
  ] as const)("when %s loses the answer to the post", (_label, loss) => {
    it("keeps the money counted, posts nothing again, keeps the preview pending and matches late results by tag", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await updateInstanceSettings(owner.id, {
          "spend.projectMonthlyDefaultUsd": 10,
        });
        lostAnswer = loss;

        await expect(
          startSerpPreview(owner.id, project.cuid, REQUEST),
        ).rejects.toMatchObject({
          data: { code: expect.stringMatching(/^provider_/) },
          billedUsd: expect.closeTo(0.0036, 8),
        });
        lostAnswer = null;

        // The expected cost is in the books, once, marked as unconfirmed.
        const entries = await db.select().from(providerCostEntries);
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          feature: "serp_preview",
          externalTaskId: null,
        });
        expect(entries[0]!.endpoint).toMatch(/#unconfirmed$/);
        expect(entries[0]!.costUsd).toBeCloseTo(0.0036, 8);
        const charges = await db.select().from(providerCharges);
        expect(charges).toHaveLength(1);
        expect(charges[0]!.chargedUsd).toBeCloseTo(0.0036, 8);
        // The reservation is settled with it, not released.
        const [reservation] = await db.select().from(spendReservations);
        expect(reservation!.state).toBe("settled");

        // The preview and its reads stay, waiting for their tags.
        const [row] = await db.select().from(serpPreviews);
        expect(row).toMatchObject({ state: "pending", failureReason: null });
        expect(row!.chargedUsd).toBeCloseTo(0.0036, 8);
        const reads = await db.select().from(serpPreviewReads);
        expect(
          reads.map((read) => [read.seq, read.state, read.providerTaskId]),
        ).toEqual([
          [1, "posted", null],
          [2, "posted", null],
          [3, "posted", null],
        ]);
        expect(postCalls()).toHaveLength(1);

        // A second click answers with that preview and posts nothing.
        const again = await startSerpPreview(owner.id, project.cuid, REQUEST);
        expect(again).toMatchObject({ created: false, cached: false });
        expect(again.preview.cuid).toBe(row!.cuid);
        expect(postCalls()).toHaveLength(1);
        expect(await db.select().from(providerCostEntries)).toHaveLength(1);

        // The tasks did reach the provider: results are matched by the tag.
        expect(posted).toHaveLength(3);
        for (const read of posted) {
          expect(
            await importSerpPreviewResult(answer(read, ["a.de", "b.de"])),
          ).toMatchObject({ ok: true });
        }
        expect(
          (await getSerpPreview(owner.id, project.cuid, row!.cuid)).state,
        ).toBe("done");
        const bound = await db.select().from(serpPreviewReads);
        expect(bound.map((read) => read.providerTaskId).sort()).toEqual(
          posted.map((read) => read.id).sort(),
        );
      });
    });
  });

  it("finds a read without a stored task id in the ready list by its tag", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      lostAnswer = "reset";
      await expect(
        startSerpPreview(owner.id, project.cuid, { ...REQUEST, reads: 2 }),
      ).rejects.toBeDefined();
      lostAnswer = null;
      for (const read of posted)
        taskResults.set(read.id, answer(read, ["a.de"]));
      readyTasks = [...posted, { id: "other", tag: "rhpv|zzzz9999|1" }];

      const result = await reconcileSerpTasks();

      expect(result.previewImported).toBe(2);
      expect(result.foreignSkipped).toBe(1);
      const [preview] = await db.select().from(serpPreviews);
      expect(preview).toMatchObject({ state: "done", readsOk: 2 });
    });
  });

  it("books the instance cost when the project is deleted during the post", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await updateInstanceSettings(owner.id, {
        "spend.projectMonthlyDefaultUsd": 10,
      });
      duringPost = async () => {
        await db.delete(projects).where(eq(projects.id, project.id));
      };

      await expect(
        startSerpPreview(owner.id, project.cuid, REQUEST),
      ).rejects.toMatchObject({ statusCode: 404 });

      // Spent is spent: the provider cost is in the books, without a project.
      const entries = await db.select().from(providerCostEntries);
      expect(entries).toHaveLength(3);
      expect(await db.select().from(providerCharges)).toHaveLength(0);
      const [actual] = await db.select().from(providerActualDaily);
      expect(actual!.costUsd).toBeCloseTo(0.0036, 8);
      expect(await db.select().from(serpPreviews)).toHaveLength(0);
      const released = await db
        .select()
        .from(spendReservations)
        .where(eq(spendReservations.state, "released"));
      expect(released).toHaveLength(0);
    });
  });

  it("keeps the preview, its reads and the reservation when the ledger cannot be written", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await updateInstanceSettings(owner.id, {
        "spend.projectMonthlyDefaultUsd": 10,
      });
      ledger.fails = true;

      const started = await startSerpPreview(owner.id, project.cuid, REQUEST);
      ledger.fails = false;

      expect(started).toMatchObject({ created: true });
      expect(started.preview.state).toBe("pending");
      const reads = await db.select().from(serpPreviewReads);
      expect(reads.map((read) => read.state)).toEqual([
        "posted",
        "posted",
        "posted",
      ]);
      expect(reads.every((read) => read.providerTaskId !== null)).toBe(true);
      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
      // The reservation is neither released nor settled: it holds the money
      // until it expires.
      const [reservation] = await db.select().from(spendReservations);
      expect(reservation!.state).toBe("open");
      // The results still come in.
      for (const read of posted) {
        await importSerpPreviewResult(answer(read, ["a.de"]));
      }
      expect(
        (await getSerpPreview(owner.id, project.cuid, started.preview.cuid))
          .state,
      ).toBe("done");
    });
  });

  it("does not charge a task the provider refused and marks its read failed with the status code", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      postAnswers = (tasks) =>
        tasks.map((_, index) =>
          index === 1
            ? { id: "refused-task", cost: null, status: 40501 }
            : { id: `task-${++nextTaskNumber}`, cost: TASK_COST },
        );

      const { preview } = await startSerpPreview(
        owner.id,
        project.cuid,
        REQUEST,
      );

      const reads = await db.select().from(serpPreviewReads);
      expect(
        reads.map((read) => [read.seq, read.state, read.statusCode]),
      ).toEqual([
        [1, "posted", null],
        [2, "failed", 40501],
        [3, "posted", null],
      ]);
      expect(await db.select().from(providerCostEntries)).toHaveLength(2);
      expect(preview.chargedUsd).toBeCloseTo(0.0024, 8);
      for (const read of posted) {
        await importSerpPreviewResult(answer(read, ["a.de"]));
      }
      expect(
        await getSerpPreview(owner.id, project.cuid, preview.cuid),
      ).toMatchObject({ state: "partial", readsOk: 2, readsFailed: 1 });
    });
  });

  it("closes the preview as failed at once and releases the reservation when every task is refused", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await updateInstanceSettings(owner.id, {
        "spend.projectMonthlyDefaultUsd": 10,
      });
      postAnswers = (tasks) =>
        tasks.map((_, index) => ({
          id: `refused-${index}`,
          cost: null,
          status: 40210,
        }));

      await expect(
        startSerpPreview(owner.id, project.cuid, REQUEST),
      ).rejects.toMatchObject({ data: { code: "provider_out_of_balance" } });

      const [row] = await db.select().from(serpPreviews);
      expect(row).toMatchObject({
        state: "failed",
        failureReason: "rejected",
        readsFailed: 3,
      });
      const reads = await db.select().from(serpPreviewReads);
      expect(reads.every((read) => read.state === "failed")).toBe(true);
      expect(reads.every((read) => read.statusCode === 40210)).toBe(true);
      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
      const [reservation] = await db.select().from(spendReservations);
      expect(reservation!.state).toBe("released");
      // Free again: the key is not blocked.
      postAnswers = (tasks) =>
        tasks.map(() => ({ id: `task-${++nextTaskNumber}`, cost: TASK_COST }));
      expect(
        await startSerpPreview(owner.id, project.cuid, REQUEST),
      ).toMatchObject({ created: true });
    });
  });
});
