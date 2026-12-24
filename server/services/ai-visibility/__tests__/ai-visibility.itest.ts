import { and, asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  aiVisibilityResults,
  aiVisibilityRuns,
  providerCostEntries,
} from "#server/db/schema.postgres";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import * as projectSpendLimitRepo from "#server/repositories/project-spend-limit.repo";
import { setSpendGuard } from "#server/services/provider/spend-guard";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { SpendLimitReachedError } from "#server/services/spend/errors";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeDataforseoLanguage,
  makeDataforseoLocation,
  makeProject,
  makeProjectMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import {
  createAiVisibilityQuestion,
  deleteAiVisibilityQuestion,
  getAiVisibilityQuestion,
  listAiVisibilityQuestions,
  updateAiVisibilityQuestion,
} from "../questions";
import { getAiVisibilityResults } from "../results";
import { fanOutAiVisibilityRuns, runAiVisibility } from "../run";
import { getAiVisibilitySettings, saveAiVisibilitySettings } from "../settings";
import { sweepAiVisibility } from "../sweep";
import chatgptAnswer from "./fixtures/chatgpt-task-get.json";
import geminiAnswer from "./fixtures/gemini-task-get.json";
import aiModeAnswer from "./fixtures/google-ai-mode-task-get.json";

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// The queue is replaced: no test talks to BullMQ.
const queue = vi.hoisted(() => ({
  add: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
}));
vi.mock("#server/workers/queues", () => ({
  queues: { aiVisibilityRun: queue },
}));

const PRICE = 0.0012;
const NOW = new Date("2026-12-23T08:00:00Z");

let calls: { method: string; path: string; body: unknown }[] = [];
let taskNumber = 0;
/** What `task_get` answers for a path; in the queue when it says nothing. */
let answerFor: (path: string) => unknown;

const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  const body = request.body ? JSON.parse(request.body) : undefined;
  calls.push({ method: request.method, path, body });
  if (path.endsWith("/task_post")) {
    return {
      status: 200,
      json: {
        status_code: 20000,
        tasks: (body as unknown[]).map(() => ({
          id: `task-${++taskNumber}`,
          status_code: 20100,
          cost: PRICE,
        })),
      },
    };
  }
  if (path.includes("/task_get/")) {
    return {
      status: 200,
      json: answerFor(path) ?? {
        tasks: [{ status_code: 40602, status_message: "Task In Queue." }],
      },
    };
  }
  throw new Error(`unexpected request ${request.method} ${path}`);
};

/** The documented sample of the engine, at the list price. */
function documented(path: string) {
  const sample = path.includes("/chat_gpt/")
    ? chatgptAnswer
    : path.includes("/gemini/")
      ? geminiAnswer
      : aiModeAnswer;
  const copy = structuredClone(sample);
  copy.tasks[0]!.cost = PRICE;
  return copy;
}

const posts = () => calls.filter((call) => call.path.endsWith("/task_post"));

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

beforeEach(async () => {
  await withCleanDb(async () => undefined);
  calls = [];
  taskNumber = 0;
  answerFor = () => undefined;
  queue.add.mockClear();
  queue.remove.mockClear();
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(transport);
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

const SETTINGS = {
  enabled: true,
  locationCode: 2276,
  languageCode: "de",
  brandName: "La Casa Del Caffe",
  brandVariants: [" Casa ", "casa", ""],
  confirmed: true,
  maxCostUsd: 1,
};

async function setup(options: { flag?: boolean } = {}) {
  await makeDataforseoLocation({
    locationCode: 2276,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
  });
  await makeDataforseoLanguage({ languageCode: "de", languageName: "German" });
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: "https://www.argos.co.uk",
  });
  await updateInstanceSettings(owner.id, {
    "aiVisibility.enabled": options.flag ?? true,
  });
  return { owner, project };
}

async function enabledProject(questions = ["Wo gibt es guten Kaffee?"]) {
  const base = await setup();
  await saveAiVisibilitySettings(base.owner.id, base.project.cuid, SETTINGS);
  const created = [];
  for (const text of questions) {
    created.push(
      await createAiVisibilityQuestion(base.owner.id, base.project.cuid, {
        text,
      }),
    );
  }
  return { ...base, questions: created };
}

const results = () =>
  db.select().from(aiVisibilityResults).orderBy(asc(aiVisibilityResults.id));
const runs = () => db.select().from(aiVisibilityRuns);
const ledger = () => db.select().from(providerCostEntries);
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

describeIntegration("AI visibility (RANKH-110)", () => {
  it("keeps a version per text and at most 10 active questions", async () => {
    const { owner, project } = await setup();
    const add = (text: string) =>
      createAiVisibilityQuestion(owner.id, project.cuid, { text });
    const first = await add("Frage eins?");
    for (let index = 2; index <= 10; index += 1) await add(`Frage ${index}?`);
    await expect(add("Frage elf?")).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "too_many_questions", limit: 10 },
    });

    const change = (input: { text?: string; state?: "active" | "paused" }) =>
      updateAiVisibilityQuestion(owner.id, project.cuid, first.cuid, input);
    await change({ state: "paused" });
    await add("Frage elf?");
    await expect(change({ state: "active" })).rejects.toMatchObject({
      data: { code: "too_many_questions" },
    });

    await change({ text: "Frage eins, neu?" });
    await change({ text: "Frage eins, neu?" });
    const detail = await getAiVisibilityQuestion(
      owner.id,
      project.cuid,
      first.cuid,
    );
    expect(detail).toMatchObject({
      state: "paused",
      text: "Frage eins, neu?",
    });
    expect(detail.versions.map((version) => version.text).sort()).toEqual([
      "Frage eins, neu?",
      "Frage eins?",
    ]);
    await expect(add("  x ")).rejects.toMatchObject({ statusCode: 400 });
  });

  it("needs the confirmed cost, then queues the first run", async () => {
    const { owner, project } = await setup();
    await expect(
      saveAiVisibilitySettings(owner.id, project.cuid, {
        ...SETTINGS,
        confirmed: false,
        maxCostUsd: undefined,
      }),
    ).rejects.toMatchObject({ data: { code: "confirm_required" } });
    expect(queue.add).not.toHaveBeenCalled();

    const saved = await saveAiVisibilitySettings(
      owner.id,
      project.cuid,
      SETTINGS,
    );
    expect(saved.settings.brandVariants).toEqual(["Casa"]);
    expect(saved.engines).toHaveLength(3);
    expect(saved.maxEstimate.maxUsd).toBeCloseTo(10 * 3 * PRICE * 6, 8);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it("posts and pays once, however often the job runs", async () => {
    const { project } = await enabledProject(["Frage eins?", "Frage zwei?"]);

    expect(await runAiVisibility(project.cuid, "weekly", NOW)).toEqual({
      state: "posted",
    });
    // The second job resumes the running week and finds nothing missing.
    expect(await runAiVisibility(project.cuid, "weekly", NOW)).toEqual({
      state: "posted",
    });

    expect(posts().map((call) => call.path)).toEqual([
      "/v3/ai_optimization/chat_gpt/llm_scraper/task_post",
      "/v3/ai_optimization/gemini/llm_scraper/task_post",
      "/v3/serp/google/ai_mode/task_post",
    ]);
    expect(posts()[0]!.body).toHaveLength(2);
    expect(await results()).toHaveLength(6);
    const entries = await ledger();
    expect(entries.reduce((sum, e) => sum + e.costUsd, 0)).toBeCloseTo(
      6 * PRICE,
      8,
    );
    expect(entries.every((e) => e.feature === "ai_visibility")).toBe(true);
    expect(await runs()).toMatchObject([
      { periodStart: "2026-12-21", state: "running" },
    ]);
  });

  it("posts only the missing engines when a job ended early", async () => {
    const { project } = await enabledProject(["Frage eins?"]);
    await runAiVisibility(project.cuid, "weekly", NOW);
    // As if the job had died after the first engine.
    await db
      .delete(aiVisibilityResults)
      .where(eq(aiVisibilityResults.engine, "gemini"));
    const before = posts().length;

    await runAiVisibility(project.cuid, "weekly", NOW);

    expect(
      posts()
        .slice(before)
        .map((call) => call.path),
    ).toEqual(["/v3/ai_optimization/gemini/llm_scraper/task_post"]);
    expect(await results()).toHaveLength(3);
  });

  it("does not run a finished week again", async () => {
    const { project } = await enabledProject(["Frage eins?"]);
    await runAiVisibility(project.cuid, "weekly", NOW);
    await db
      .update(aiVisibilityRuns)
      .set({ state: "done" })
      .where(eq(aiVisibilityRuns.projectId, project.id));
    const before = posts().length;

    expect(await runAiVisibility(project.cuid, "weekly", NOW)).toEqual({
      state: "already_run",
    });
    expect(posts()).toHaveLength(before);
  });

  it("skips the week when the spend limit refuses every engine", async () => {
    const { owner, project } = await enabledProject();
    await projectSpendLimitRepo.upsert(project.id, 0, owner.id);

    expect(await runAiVisibility(project.cuid, "weekly", NOW)).toMatchObject({
      state: "skipped",
      reason: expect.stringMatching(/^spend_limit:/),
    });
    expect(posts()).toHaveLength(0);
    expect(await results()).toHaveLength(0);
    const view = await getAiVisibilityResults(owner.id, project.cuid);
    expect(view.latestRun).toMatchObject({ state: "skipped" });
  });

  it("stores a refused engine as failed with the reason", async () => {
    const { project } = await enabledProject();
    let reservations = 0;
    setSpendGuard({
      async reserve() {
        reservations += 1;
        if (reservations === 2) {
          throw new SpendLimitReachedError(
            "project_month",
            1,
            1,
            PRICE,
            "scheduled",
          );
        }
        return { id: null };
      },
      async settle() {},
      async release() {},
    });

    await runAiVisibility(project.cuid, "weekly", NOW);

    expect(posts()).toHaveLength(2);
    const gemini = (await results()).find((row) => row.engine === "gemini");
    expect(gemini).toMatchObject({
      state: "failed",
      failureCode: "spend_limit:project_month",
      mentioned: null,
      linked: null,
    });
  });

  it("imports answers once and never reads a failure as not mentioned", async () => {
    const { owner, project, questions } = await enabledProject();
    await runAiVisibility(project.cuid, "weekly", NOW);
    answerFor = (path) =>
      path.includes("/gemini/")
        ? { tasks: [{ status_code: 40103, result: null }] }
        : path.includes("/chat_gpt/")
          ? documented(path)
          : undefined;

    // Too young to be asked for.
    await sweepAiVisibility(new Date());
    expect(calls.filter((c) => c.path.includes("/task_get/"))).toHaveLength(0);

    expect(await sweepAiVisibility(later(3))).toMatchObject({
      done: 1,
      failed: 1,
      pending: 1,
    });
    expect(await sweepAiVisibility(later(4))).toMatchObject({
      done: 0,
      failed: 0,
      pending: 1,
    });

    const byEngine = Object.fromEntries(
      (await results()).map((row) => [row.engine, row]),
    );
    expect(byEngine.chatgpt).toMatchObject({
      state: "done",
      mentioned: true,
      linked: false,
      costUsd: PRICE,
    });
    expect(byEngine.chatgpt!.answerText).toContain("La Casa Del Caffe");
    expect(byEngine.gemini).toMatchObject({
      state: "failed",
      failureCode: "provider_40103",
      mentioned: null,
      linked: null,
    });
    expect(byEngine.google_ai_mode).toMatchObject({
      state: "pending",
      mentioned: null,
    });

    answerFor = documented;
    expect(await sweepAiVisibility(later(5))).toMatchObject({
      done: 1,
      runsClosed: 0,
    });
    expect(await sweepAiVisibility(later(15))).toMatchObject({ runsClosed: 1 });
    const view = await getAiVisibilityResults(owner.id, project.cuid);
    expect(view.latestRun).toMatchObject({ state: "done" });
    expect(
      view.results.find((row) => row.engine === "google_ai_mode"),
    ).toMatchObject({
      questionCuid: questions[0]!.cuid,
      state: "done",
      // Another brand's answer, which links the project's site.
      mentioned: false,
      linked: true,
    });
  });

  it("gives up on an answer after 24 hours", async () => {
    const { project } = await enabledProject();
    await runAiVisibility(project.cuid, "weekly", NOW);

    expect(await sweepAiVisibility(later(25 * 60))).toMatchObject({
      pending: 3,
      timedOut: 3,
      runsClosed: 1,
    });
    for (const row of await results()) {
      expect(row).toMatchObject({
        state: "failed",
        failureCode: "timeout",
        mentioned: null,
        linked: null,
      });
    }
  });

  it("keeps projects apart", async () => {
    const mine = await enabledProject();
    await runAiVisibility(mine.project.cuid, "weekly", NOW);
    const stranger = await makeUser();
    const theirs = await makeProject({ userId: stranger.id });
    const foreign = mine.questions[0]!.cuid;

    for (const attempt of [
      () => getAiVisibilityQuestion(stranger.id, theirs.cuid, foreign),
      () =>
        updateAiVisibilityQuestion(stranger.id, theirs.cuid, foreign, {
          state: "paused",
        }),
      () => deleteAiVisibilityQuestion(stranger.id, theirs.cuid, foreign),
      () => listAiVisibilityQuestions(stranger.id, mine.project.cuid),
      () => getAiVisibilitySettings(stranger.id, mine.project.cuid),
      () => getAiVisibilityResults(stranger.id, mine.project.cuid),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ statusCode: 404 });
    }
    expect(await listAiVisibilityQuestions(stranger.id, theirs.cuid)).toEqual(
      [],
    );
    const view = await getAiVisibilityResults(stranger.id, theirs.cuid);
    expect(view).toEqual({ latestRun: null, results: [] });
  });

  it("lets a viewer read but not spend", async () => {
    const { project, questions } = await enabledProject();
    const viewer = await makeUser();
    await makeProjectMember({
      projectId: project.id,
      userId: viewer.id,
      role: "viewer",
    });

    expect(
      await listAiVisibilityQuestions(viewer.id, project.cuid),
    ).toHaveLength(1);
    await expect(
      createAiVisibilityQuestion(viewer.id, project.cuid, { text: "Neu?" }),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      deleteAiVisibilityQuestion(viewer.id, project.cuid, questions[0]!.cuid),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("does nothing while the instance switch is off", async () => {
    const { owner, project } = await enabledProject();
    await updateInstanceSettings(owner.id, { "aiVisibility.enabled": false });

    expect(await fanOutAiVisibilityRuns(NOW)).toEqual({ due: 0 });
    expect(await runAiVisibility(project.cuid, "weekly", NOW)).toEqual({
      state: "disabled",
    });
    await sweepAiVisibility(later(5));
    expect(calls).toHaveLength(0);
    expect(await runs()).toHaveLength(0);

    installNitroGlobals();
    await mockSession(owner.id);
    const routes = [
      await import("#server/api/projects/[cuid]/ai-visibility/settings.get"),
      await import("#server/api/projects/[cuid]/ai-visibility/results.get"),
      await import("#server/api/projects/[cuid]/ai-visibility/questions/index.get"),
    ];
    for (const route of routes) {
      await expect(
        callEndpoint(route.default, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    }
  });

  it("fans out to the projects that are switched on", async () => {
    const { project } = await enabledProject();
    queue.add.mockClear();

    expect(await fanOutAiVisibilityRuns(NOW)).toEqual({ due: 1 });
    expect(queue.add).toHaveBeenCalledWith(
      `ai-visibility-${project.id}-2026-12-21`,
      expect.objectContaining({ projectCuid: project.cuid }),
      { jobId: `ai-visibility-${project.id}-2026-12-21`, attempts: 1 },
    );
    expect(
      await db
        .select()
        .from(aiVisibilityRuns)
        .where(
          and(
            eq(aiVisibilityRuns.projectId, project.id),
            eq(aiVisibilityRuns.state, "running"),
          ),
        ),
    ).toEqual([]);
  });
});
