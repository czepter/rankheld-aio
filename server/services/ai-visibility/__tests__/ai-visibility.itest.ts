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
import { getRedis } from "#server/infra/redis";
import * as projectSpendLimitRepo from "#server/repositories/project-spend-limit.repo";
import * as userRepo from "#server/repositories/user.repo";
import { listProjectsForUser } from "#server/services/projects/list";
import { setSpendGuard } from "#server/services/provider/spend-guard";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { setAccountSpendLimit } from "#server/services/spend/account-spend";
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
import { decideAiVisibility } from "../gate";
import { fanOutAiVisibilityRuns, runAiVisibility } from "../run";
import {
  confirmAiVisibilityEngines,
  getAiVisibilityCostPreview,
  getAiVisibilitySettings,
  saveAiVisibilitySettings,
} from "../settings";
import { sweepAiVisibility } from "../sweep";
import chatgptAnswer from "./fixtures/chatgpt-task-get.json";
import geminiAnswer from "./fixtures/gemini-task-get.json";
import aiModeAnswer from "./fixtures/google-ai-mode-task-get.json";
import {
  AI_VISIBILITY_ENGINE_KEYS,
  type AiVisibilityAccess,
  type AiVisibilityEngineKey,
} from "~~/shared/utils/ai-visibility";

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

const CONSENT = { confirmed: true, maxCostUsd: 1 };

const SETTINGS = {
  enabled: true,
  locationCode: 2276,
  languageCode: "de",
  brandName: "La Casa Del Caffe",
  brandVariants: [" Casa ", "casa", ""],
  engines: [...AI_VISIBILITY_ENGINE_KEYS],
  ...CONSENT,
};

async function setup(options: { access?: AiVisibilityAccess } = {}) {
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
    "aiVisibility.access": options.access ?? "everyone",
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
        ...CONSENT,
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

  it("keeps a paused question's last results and names the current version", async () => {
    const { owner, project, questions } = await enabledProject();
    const question = questions[0]!;
    await runAiVisibility(project.cuid, "weekly", NOW);

    const edited = await updateAiVisibilityQuestion(
      owner.id,
      project.cuid,
      question.cuid,
      { text: "Wo gibt es den besten Kaffee?", state: "paused" },
    );
    expect(edited.versionId).not.toBe(question.versionId);

    const view = await getAiVisibilityResults(owner.id, project.cuid);
    expect(view.results).toHaveLength(3);
    for (const row of view.results) {
      expect(row).toMatchObject({
        questionCuid: question.cuid,
        questionState: "paused",
        // The answers belong to the old text.
        versionId: question.versionId,
      });
    }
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
    // On the real clock: the run's time is `now`, and the sweeps below count
    // from it.
    await runAiVisibility(project.cuid, "weekly", new Date());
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

  /** The documented sample with its result changed. */
  function changed(path: string, fields: object) {
    const copy = documented(path);
    Object.assign(copy.tasks[0]!.result[0]!, fields);
    return copy;
  }

  const noAnswer = (path: string) =>
    path.includes("/chat_gpt/")
      ? changed(path, { markdown: "  " })
      : path.includes("/gemini/")
        ? {
            tasks: [{ status_code: 40102, cost: PRICE * 2, result: null }],
          }
        : changed(path, { items: [{ type: "organic" }] });

  it("stores no answer with its cost and no verdict", async () => {
    const { owner, project } = await enabledProject();
    await runAiVisibility(project.cuid, "weekly", NOW);
    answerFor = noAnswer;

    expect(await sweepAiVisibility(later(15))).toMatchObject({
      no_answer: 3,
      done: 0,
      failed: 0,
      runsClosed: 1,
    });

    for (const row of await results()) {
      expect(row).toMatchObject({
        state: "no_answer",
        mentioned: null,
        linked: null,
        failureCode: null,
        answerText: null,
        costUsd: row.engine === "gemini" ? PRICE * 2 : PRICE,
      });
      expect(row.checkedAt).not.toBeNull();
    }
    // The higher cost the answer reported is booked, as for an answer.
    const entries = await ledger();
    expect(entries.reduce((sum, e) => sum + e.costUsd, 0)).toBeCloseTo(
      4 * PRICE,
      8,
    );
    const view = await getAiVisibilityResults(owner.id, project.cuid);
    expect(view.latestRun).toMatchObject({ state: "done" });
    expect(view.results.map((row) => row.state)).toEqual([
      "no_answer",
      "no_answer",
      "no_answer",
    ]);
  });

  it.each([
    [
      "a broken answer",
      (path: string) => changed(path, { items: "broken" }),
      "unreadable_answer",
    ],
    [
      "a provider error",
      () => ({ tasks: [{ status_code: 40103, result: null }] }),
      "provider_40103",
    ],
  ])("fails %s of every AI search", async (_name, answer, failureCode) => {
    const { project } = await enabledProject();
    await runAiVisibility(project.cuid, "weekly", NOW);
    answerFor = answer;

    expect(await sweepAiVisibility(later(3))).toMatchObject({
      failed: 3,
      no_answer: 0,
    });
    for (const row of await results()) {
      expect(row).toMatchObject({ state: "failed", failureCode });
    }
  });

  describe("consent to one more question", () => {
    const amountsVisible = (userId: string) =>
      updateInstanceSettings(userId, { "spend.ownersSeeAmounts": true });
    const refusals = [
      [{}, { statusCode: 400, data: { code: "confirm_required" } }],
      [
        { maxCostUsd: 0.001 },
        { statusCode: 422, data: { code: "cost_above_max" } },
      ],
    ] as const;

    it("is needed to add one while switched on", async () => {
      const { owner, project } = await enabledProject([]);
      await amountsVisible(owner.id);
      const add = (consent: object) =>
        createAiVisibilityQuestion(owner.id, project.cuid, {
          text: "Neue Frage?",
          ...consent,
        });

      for (const [consent, error] of refusals) {
        await expect(add(consent)).rejects.toMatchObject(error);
      }
      expect(
        await listAiVisibilityQuestions(owner.id, project.cuid),
      ).toHaveLength(0);
      // Three AI searches, six runs.
      await add({ maxCostUsd: 18 * PRICE });
      expect(
        await listAiVisibilityQuestions(owner.id, project.cuid),
      ).toHaveLength(1);
    });

    it("is needed to resume one while switched on", async () => {
      const { owner, project, questions } = await enabledProject();
      await amountsVisible(owner.id);
      const change = (input: object) =>
        updateAiVisibilityQuestion(
          owner.id,
          project.cuid,
          questions[0]!.cuid,
          input,
        );
      await change({ state: "paused" });

      for (const [consent, error] of refusals) {
        await expect(
          change({ state: "active", text: "Neu gefragt?", ...consent }),
        ).rejects.toMatchObject(error);
      }
      expect(
        await getAiVisibilityQuestion(
          owner.id,
          project.cuid,
          questions[0]!.cuid,
        ),
      ).toMatchObject({ state: "paused", text: "Wo gibt es guten Kaffee?" });
      expect(await change({ state: "active", maxCostUsd: 1 })).toMatchObject({
        state: "active",
      });
      // Already active: nothing more to pay.
      await change({ state: "active" });
    });

    it("is not needed while switched off", async () => {
      const { owner, project } = await setup();
      const add = () =>
        createAiVisibilityQuestion(owner.id, project.cuid, {
          text: "Ohne Zusage?",
        });
      const first = await add();
      await saveAiVisibilitySettings(owner.id, project.cuid, {
        ...SETTINGS,
        enabled: false,
      });
      await add();
      for (const state of ["paused", "active"] as const) {
        await updateAiVisibilityQuestion(owner.id, project.cuid, first.cuid, {
          state,
        });
      }
    });
  });

  describe("cost preview", () => {
    const visible = (userId: string) =>
      updateInstanceSettings(userId, { "spend.ownersSeeAmounts": true });

    it("prices one run and a month of six runs", async () => {
      const { owner, project } = await setup();
      await visible(owner.id);
      const preview = await getAiVisibilityCostPreview(
        owner.id,
        project.cuid,
        4,
      );
      expect(preview.activeQuestions).toBe(4);
      expect(preview.perRun.maxUsd).toBeCloseTo(12 * PRICE, 8);
      expect(preview.perRun.expectedUsd).toBeCloseTo(12 * PRICE, 8);
      expect(preview.perMonth.maxUsd).toBeCloseTo(12 * PRICE * 6, 8);
      expect(preview.perMonth.expectedUsd).toBeCloseTo(
        (12 * PRICE * 52) / 12,
        8,
      );
      expect(preview.projectMonth.fits).toBe(true);
    });

    it("always shows its own cost, but hides the project's limit", async () => {
      const { owner, project } = await setup();
      await updateInstanceSettings(owner.id, {
        "spend.ownersSeeAmounts": false,
      });
      await projectSpendLimitRepo.upsert(project.id, 0.001, owner.id);
      const preview = await getAiVisibilityCostPreview(
        owner.id,
        project.cuid,
        1,
      );
      expect(preview.perRun).toMatchObject({
        expectedUsd: 3 * PRICE,
        maxUsd: 3 * PRICE,
        amountsVisible: true,
      });
      expect(preview.perMonth.maxUsd).toBeCloseTo(3 * PRICE * 6, 8);
      expect(preview.perMonth.amountsVisible).toBe(true);
      expect(preview.projectMonth).toEqual({
        limited: null,
        freeUsd: null,
        freeLimit: null,
        fits: false,
        blockedBy: "project_month",
      });

      const view = await getAiVisibilitySettings(owner.id, project.cuid);
      expect(view.maxEstimate.maxUsd).toBeCloseTo(10 * 3 * PRICE * 6, 8);
      expect(view.estimate.amountsVisible).toBe(true);
    });

    it("asks for the amount even while amounts are hidden elsewhere", async () => {
      const { owner, project } = await setup();
      await updateInstanceSettings(owner.id, {
        "spend.ownersSeeAmounts": false,
      });
      const save = (consent: { maxCostUsd?: number; confirmed?: boolean }) =>
        saveAiVisibilitySettings(owner.id, project.cuid, {
          ...SETTINGS,
          maxCostUsd: undefined,
          confirmed: undefined,
          ...consent,
        });
      const add = (consent: { maxCostUsd?: number; confirmed?: boolean }) =>
        createAiVisibilityQuestion(owner.id, project.cuid, {
          text: "Wo gibt es guten Kaffee?",
          ...consent,
        });

      // Switching on: `confirmed` alone is not enough, the error names the amount.
      await expect(save({ confirmed: true })).rejects.toMatchObject({
        statusCode: 400,
        data: { code: "confirm_required", maxUsd: 0 },
      });
      await save({ maxCostUsd: 0 });

      const oneQuestion = 3 * PRICE * 6;
      await expect(add({ confirmed: true })).rejects.toMatchObject({
        statusCode: 400,
        data: { code: "confirm_required" },
      });
      const missing = await add({}).catch((error) => error);
      expect(missing.data.maxUsd).toBeCloseTo(oneQuestion, 8);
      const tooLow = await add({ maxCostUsd: oneQuestion / 2 }).catch(
        (error) => error,
      );
      expect(tooLow).toMatchObject({
        statusCode: 422,
        data: { code: "cost_above_max" },
      });
      expect(tooLow.data.maxUsd).toBeCloseTo(oneQuestion, 8);
      await expect(add({ maxCostUsd: oneQuestion })).resolves.toMatchObject({
        state: "active",
      });
    });

    it("words a limit refusal without amounts while they are hidden", async () => {
      const { owner, project } = await setup();
      await updateInstanceSettings(owner.id, {
        "spend.ownersSeeAmounts": false,
      });
      await createAiVisibilityQuestion(owner.id, project.cuid, {
        text: "Wo gibt es guten Kaffee?",
      });
      await projectSpendLimitRepo.upsert(project.id, 0.001, owner.id);
      const refusal = await saveAiVisibilitySettings(
        owner.id,
        project.cuid,
        SETTINGS,
      ).catch((error) => error);
      expect(refusal).toMatchObject({
        statusCode: 402,
        data: { code: "spend_limit_reached", scope: "project_month" },
      });
      expect(refusal.data).not.toHaveProperty("limitUsd");
      expect(refusal.data).not.toHaveProperty("committedUsd");
      expect(refusal.data).not.toHaveProperty("requestedUsd");
      expect(refusal.message).not.toMatch(/USD/);
    });

    it("names what is left of the project's monthly limit", async () => {
      const { owner, project } = await setup();
      await visible(owner.id);
      await projectSpendLimitRepo.upsert(project.id, 0.05, owner.id);
      const preview = (questions: number) =>
        getAiVisibilityCostPreview(owner.id, project.cuid, questions);

      // One question needs 0.0216 at most, three need 0.0648.
      expect((await preview(1)).projectMonth).toEqual({
        limited: true,
        freeUsd: 0.05,
        freeLimit: "project",
        fits: true,
        blockedBy: null,
      });
      expect((await preview(3)).projectMonth).toMatchObject({
        fits: false,
        blockedBy: "project_month",
      });
    });

    it("mails nobody and keeps the 100 % warning for the real refusal", async () => {
      const { owner, project } = await setup();
      const viewer = await makeUser();
      await makeProjectMember({
        projectId: project.id,
        userId: viewer.id,
        role: "viewer",
      });
      await createAiVisibilityQuestion(owner.id, project.cuid, {
        text: "Eine Frage?",
      });
      await projectSpendLimitRepo.upsert(project.id, 0.01, owner.id);
      const redis = getRedis();
      const notifyKeys = () => redis.keys(`spend:notify:*:${project.id}:*`);
      const stale = await notifyKeys();
      if (stale.length > 0) await redis.del(...stale);

      const preview = await getAiVisibilityCostPreview(
        viewer.id,
        project.cuid,
        3,
      );
      expect(preview.projectMonth.blockedBy).toBe("project_month");
      expect(await notifyKeys()).toEqual([]);

      // Switching on is the request the limit really refuses.
      await expect(
        saveAiVisibilitySettings(owner.id, project.cuid, SETTINGS),
      ).rejects.toMatchObject({ statusCode: 402 });
      expect(await notifyKeys()).toEqual([
        expect.stringMatching(/^spend:notify:project_month:\d+:[\d-]+:100$/),
      ]);
      await redis.del(...(await notifyKeys()));
    });

    it("counts the owner's account cap, and keeps it from a member", async () => {
      const { owner, project } = await setup();
      await visible(owner.id);
      await projectSpendLimitRepo.upsert(project.id, 2, owner.id);
      await setAccountSpendLimit(owner.id, owner.id, 0.05);
      const member = await makeUser();
      await makeProjectMember({
        projectId: project.id,
        userId: member.id,
        role: "editor",
      });
      const month = async (userId: string, questions: number) =>
        (await getAiVisibilityCostPreview(userId, project.cuid, questions))
          .projectMonth;

      expect(await month(owner.id, 1)).toEqual({
        limited: true,
        freeUsd: 0.05,
        freeLimit: "account",
        fits: true,
        blockedBy: null,
      });
      expect(await month(owner.id, 3)).toMatchObject({
        fits: false,
        blockedBy: "account_month",
      });
      expect(await month(member.id, 3)).toEqual({
        limited: true,
        freeUsd: null,
        freeLimit: "project",
        fits: false,
        blockedBy: null,
      });

      await updateInstanceSettings(owner.id, {
        "spend.ownersSeeAmounts": false,
      });
      expect(await month(owner.id, 3)).toEqual({
        limited: null,
        freeUsd: null,
        freeLimit: null,
        fits: false,
        blockedBy: "account_month",
      });
      expect(await month(member.id, 3)).toMatchObject({ blockedBy: null });
    });

    it("refuses an impossible number of questions", async () => {
      const { owner, project } = await setup();
      installNitroGlobals();
      await mockSession(owner.id);
      const route =
        await import("#server/api/projects/[cuid]/ai-visibility/cost-preview.get");
      const call = (activeQuestions: string) =>
        callEndpoint(route.default, {
          params: { cuid: project.cuid },
          query: { activeQuestions },
        });

      for (const count of ["0", "11"]) {
        await expect(call(count)).rejects.toMatchObject({ statusCode: 400 });
      }
      await expect(call("10")).resolves.toMatchObject({ activeQuestions: 10 });
    });
  });

  describe("switching on", () => {
    async function offWithQuestion() {
      const base = await setup();
      await createAiVisibilityQuestion(base.owner.id, base.project.cuid, {
        text: "Eine Frage?",
      });
      return base;
    }

    async function expectStillOff(userId: string, projectCuid: string) {
      const view = await getAiVisibilitySettings(userId, projectCuid);
      expect(view.settings.enabled).toBe(false);
      expect(queue.add).not.toHaveBeenCalled();
    }

    it("is refused when the month does not fit", async () => {
      const { owner, project } = await offWithQuestion();
      await projectSpendLimitRepo.upsert(project.id, 0.01, owner.id);

      await expect(
        saveAiVisibilitySettings(owner.id, project.cuid, SETTINGS),
      ).rejects.toMatchObject({
        statusCode: 402,
        data: { code: "spend_limit_reached", scope: "project_month" },
      });
      await expectStillOff(owner.id, project.cuid);
    });

    it("is refused when the agreed maximum is too low", async () => {
      const { owner, project } = await offWithQuestion();
      await updateInstanceSettings(owner.id, {
        "spend.ownersSeeAmounts": true,
      });

      await expect(
        saveAiVisibilitySettings(owner.id, project.cuid, {
          ...SETTINGS,
          maxCostUsd: 0.001,
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        data: { code: "cost_above_max" },
      });
      await expectStillOff(owner.id, project.cuid);
    });

    it("needs no new consent to save a switched-on project", async () => {
      const { owner, project } = await enabledProject();
      await projectSpendLimitRepo.upsert(project.id, 0, owner.id);

      const saved = await saveAiVisibilitySettings(owner.id, project.cuid, {
        ...SETTINGS,
        brandName: "Neu",
        confirmed: undefined,
        maxCostUsd: undefined,
      });
      expect(saved.settings).toMatchObject({ enabled: true, brandName: "Neu" });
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

  it("does nothing while the access tier is off", async () => {
    const { owner, project } = await enabledProject();
    await updateInstanceSettings(owner.id, { "aiVisibility.access": "off" });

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

  describe("access tiers", () => {
    const TIERS = ["off", "admins", "everyone"] as const;
    /** Who owns the project, and who asks: the owner or an invited member. */
    const CASES = [
      { name: "an admin's own project", ownerAdmin: true, member: null },
      { name: "a normal user's own project", ownerAdmin: false, member: null },
      {
        name: "a member without the role in an admin's project",
        ownerAdmin: true,
        member: { admin: false },
      },
      {
        name: "an admin as member in a normal user's project",
        ownerAdmin: false,
        member: { admin: true },
      },
    ] as const;
    const MATRIX = TIERS.flatMap((tier) =>
      CASES.map((entry) => ({
        tier,
        ...entry,
        // Routes and the list: both sides. Jobs: the owner alone.
        sees:
          tier === "everyone" ||
          (tier === "admins" && entry.ownerAdmin && entry.member === null),
        runs: tier === "everyone" || (tier === "admins" && entry.ownerAdmin),
      })),
    );
    const access = (userId: string, tier: AiVisibilityAccess) =>
      updateInstanceSettings(userId, { "aiVisibility.access": tier });

    it.each(MATRIX)(
      "$tier: $name",
      async ({ tier, ownerAdmin, member, sees, runs: posted }) => {
        const { owner, project, questions } = await enabledProject();
        const question = questions[0]!.cuid;
        if (ownerAdmin) await userRepo.promoteToAdmin(owner.id);
        let actor = owner.id;
        if (member) {
          actor = (await makeUser()).id;
          if (member.admin) await userRepo.promoteToAdmin(actor);
          await makeProjectMember({
            projectId: project.id,
            userId: actor,
            role: "editor",
          });
        }
        await access(owner.id, tier);

        const reads = [
          () => getAiVisibilitySettings(actor, project.cuid),
          () => getAiVisibilityResults(actor, project.cuid),
          () => listAiVisibilityQuestions(actor, project.cuid),
          () => getAiVisibilityQuestion(actor, project.cuid, question),
          () => getAiVisibilityCostPreview(actor, project.cuid, 1),
        ];
        const writes = [
          () => saveAiVisibilitySettings(actor, project.cuid, SETTINGS),
          () =>
            createAiVisibilityQuestion(actor, project.cuid, {
              text: "Noch eine?",
              ...CONSENT,
            }),
          () =>
            updateAiVisibilityQuestion(actor, project.cuid, question, {
              state: "paused",
            }),
          () => deleteAiVisibilityQuestion(actor, project.cuid, question),
        ];
        for (const call of [...reads, ...writes]) {
          if (sees) await call();
          else await expect(call()).rejects.toMatchObject({ statusCode: 404 });
        }
        const [listed] = await listProjectsForUser(actor);
        expect(listed!.aiVisibility).toBe(sees);

        // The writes above deleted the question: the job needs one.
        if (sees) {
          await createAiVisibilityQuestion(actor, project.cuid, {
            text: "Fuer den Lauf?",
            ...CONSENT,
          });
        }
        expect(await fanOutAiVisibilityRuns(NOW)).toEqual({
          due: posted ? 1 : 0,
        });
        expect(await runAiVisibility(project.cuid, "weekly", NOW)).toEqual({
          state: posted ? "posted" : "disabled",
        });
        expect(posts()).toHaveLength(posted ? 3 : 0);
        expect(await runs()).toHaveLength(posted ? 1 : 0);
      },
    );

    it.each(TIERS)(
      "%s: a stranger gets the 404 of a missing project",
      async (tier) => {
        const { owner, project } = await enabledProject();
        await userRepo.promoteToAdmin(owner.id);
        const stranger = await makeUser();
        await userRepo.promoteToAdmin(stranger.id);
        await access(owner.id, tier);

        for (const cuid of [project.cuid, "no-such-project"]) {
          await expect(
            getAiVisibilitySettings(stranger.id, cuid),
          ).rejects.toMatchObject({
            statusCode: 404,
            message: "Project not found",
          });
        }
      },
    );

    it("answers 404, not 403, to a viewer without the feature", async () => {
      const { owner, project } = await enabledProject();
      await userRepo.promoteToAdmin(owner.id);
      const viewer = await makeUser();
      await makeProjectMember({
        projectId: project.id,
        userId: viewer.id,
        role: "viewer",
      });
      await access(owner.id, "admins");

      await expect(
        createAiVisibilityQuestion(viewer.id, project.cuid, { text: "Neu?" }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it.each(["demoted", "banned"] as const)(
      "posts nothing for a job queued before the owner was %s",
      async (change) => {
        const { owner, project } = await enabledProject();
        await userRepo.promoteToAdmin(owner.id);
        await access(owner.id, "admins");
        queue.add.mockClear();
        expect(await fanOutAiVisibilityRuns(NOW)).toEqual({ due: 1 });
        expect(queue.add).toHaveBeenCalledTimes(1);

        await userRepo.updateById(owner.id, {
          ...(change === "demoted"
            ? { role: "user" as const }
            : { bannedAt: new Date() }),
          updatedAt: new Date(),
        });

        expect(await runAiVisibility(project.cuid, "weekly", NOW)).toEqual({
          state: "disabled",
        });
        expect(posts()).toHaveLength(0);
        expect(await runs()).toHaveLength(0);
      },
    );

    it("fetches paid answers of every project while the tier is not off", async () => {
      const { owner, project } = await enabledProject();
      await runAiVisibility(project.cuid, "weekly", NOW);
      await access(owner.id, "admins");
      answerFor = documented;

      expect(await sweepAiVisibility(later(3))).toMatchObject({ done: 3 });
    });

    it("decides from the tier, the owner and who asks", () => {
      for (const ownerIsAdmin of [true, false]) {
        for (const actorIsAdminOrSystem of [true, false]) {
          const input = { ownerIsAdmin, actorIsAdminOrSystem };
          expect(decideAiVisibility({ access: "off", ...input })).toBe(false);
          expect(decideAiVisibility({ access: "everyone", ...input })).toBe(
            true,
          );
          expect(decideAiVisibility({ access: "admins", ...input })).toBe(
            ownerIsAdmin && actorIsAdminOrSystem,
          );
        }
      }
    });
  });

  describe("AI searches switched off", () => {
    const only = (userId: string, engines: AiVisibilityEngineKey[]) =>
      updateInstanceSettings(userId, { "aiVisibility.engines": engines });

    it("are not posted and not priced", async () => {
      const { owner, project } = await enabledProject();
      await updateInstanceSettings(owner.id, {
        "spend.ownersSeeAmounts": true,
      });
      // Stored in another order: the answer keeps the registry's.
      await only(owner.id, ["google_ai_mode", "chatgpt"]);
      const engines = ["chatgpt", "google_ai_mode"];

      const view = await getAiVisibilitySettings(owner.id, project.cuid);
      expect(view.engines).toEqual(engines);
      expect(view.estimate.maxUsd).toBeCloseTo(2 * PRICE * 6, 8);
      expect(view.maxEstimate.maxUsd).toBeCloseTo(10 * 2 * PRICE * 6, 8);
      const preview = await getAiVisibilityCostPreview(
        owner.id,
        project.cuid,
        4,
      );
      expect(preview.engines).toEqual(engines);
      expect(preview.perRun.maxUsd).toBeCloseTo(8 * PRICE, 8);
      expect(preview.perMonth.maxUsd).toBeCloseTo(8 * PRICE * 6, 8);
      // The consent to one more question is to two searches.
      await createAiVisibilityQuestion(owner.id, project.cuid, {
        text: "Noch eine?",
        maxCostUsd: 12 * PRICE,
      });

      await runAiVisibility(project.cuid, "weekly", NOW);
      expect(posts().map((call) => call.path)).toEqual([
        "/v3/ai_optimization/chat_gpt/llm_scraper/task_post",
        "/v3/serp/google/ai_mode/task_post",
      ]);
      expect(await results()).toHaveLength(4);
    });

    it("keep their results, and their paid answers are still fetched", async () => {
      const { owner, project, questions } = await enabledProject();
      await runAiVisibility(project.cuid, "weekly", NOW);
      await only(owner.id, ["chatgpt"]);
      answerFor = documented;

      expect(await sweepAiVisibility(later(3))).toMatchObject({ done: 3 });

      const view = await getAiVisibilityResults(owner.id, project.cuid);
      expect(view.results.map((row) => row.engine)).toContain("gemini");
      const detail = await getAiVisibilityQuestion(
        owner.id,
        project.cuid,
        questions[0]!.cuid,
      );
      expect(
        detail.results.find((row) => row.engine === "gemini"),
      ).toMatchObject({ state: "done", answerText: expect.any(String) });
    });

    it("skip the week when every remaining one is refused", async () => {
      const { owner, project } = await enabledProject();
      await only(owner.id, ["gemini"]);
      await projectSpendLimitRepo.upsert(project.id, 0, owner.id);

      expect(await runAiVisibility(project.cuid, "weekly", NOW)).toMatchObject({
        state: "skipped",
        reason: expect.stringMatching(/^spend_limit:/),
      });
      expect(await results()).toHaveLength(0);
    });
  });

  describe("confirmed AI searches (RANKH-129)", () => {
    const only = (userId: string, engines: AiVisibilityEngineKey[]) =>
      updateInstanceSettings(userId, { "aiVisibility.engines": engines });
    const CHATGPT = "/v3/ai_optimization/chat_gpt/llm_scraper/task_post";
    const GEMINI = "/v3/ai_optimization/gemini/llm_scraper/task_post";
    const postedPaths = () => posts().map((call) => call.path);
    const ONE_SEARCH_MONTH = PRICE * 6;

    /** Switched on and confirmed with `engines`, with one active question. */
    async function confirmedWith(engines: AiVisibilityEngineKey[]) {
      const base = await setup();
      await only(base.owner.id, engines);
      await saveAiVisibilitySettings(base.owner.id, base.project.cuid, {
        ...SETTINGS,
        engines,
      });
      const question = await createAiVisibilityQuestion(
        base.owner.id,
        base.project.cuid,
        { text: "Wo gibt es guten Kaffee?", ...CONSENT },
      );
      return { ...base, question };
    }

    const confirm = (
      userId: string,
      projectCuid: string,
      engines: string[],
      maxCostUsd: number | undefined = 1,
    ) =>
      confirmAiVisibilityEngines(userId, projectCuid, {
        engines,
        maxCostUsd,
      });

    it("never posts an AI search switched on after the confirmation", async () => {
      const { owner, project } = await confirmedWith(["chatgpt"]);
      await only(owner.id, ["chatgpt", "gemini"]);

      const view = await getAiVisibilitySettings(owner.id, project.cuid);
      expect(view).toMatchObject({
        settings: { confirmedEngines: ["chatgpt"] },
        engines: ["chatgpt", "gemini"],
        activeEngines: ["chatgpt"],
        pendingEngines: ["gemini"],
      });
      expect(view.estimate.maxUsd).toBeCloseTo(ONE_SEARCH_MONTH, 8);
      await runAiVisibility(project.cuid, "weekly", NOW);

      expect(postedPaths()).toEqual([CHATGPT]);
      expect((await results()).map((row) => row.engine)).toEqual(["chatgpt"]);
    });

    it("skips the run while no switched-on AI search is confirmed", async () => {
      const { owner, project } = await confirmedWith(["chatgpt"]);
      await only(owner.id, ["gemini"]);

      expect(await runAiVisibility(project.cuid, "weekly", NOW)).toEqual({
        state: "skipped",
        reason: "awaiting_confirmation",
      });
      expect(posts()).toHaveLength(0);
      expect(await results()).toHaveLength(0);
    });

    it("keeps an AI search confirmed that was switched off and on again", async () => {
      const { owner, project } = await confirmedWith(["chatgpt", "gemini"]);
      await only(owner.id, ["chatgpt"]);
      await only(owner.id, ["chatgpt", "gemini"]);

      await runAiVisibility(project.cuid, "weekly", NOW);

      expect(postedPaths()).toEqual([CHATGPT, GEMINI]);
    });

    it("leaves an AI search that was off during the confirmation waiting", async () => {
      const { owner, project } = await confirmedWith(["chatgpt", "gemini"]);
      await only(owner.id, ["chatgpt"]);
      await confirm(owner.id, project.cuid, ["chatgpt"]);
      await only(owner.id, ["chatgpt", "gemini"]);

      const view = await getAiVisibilitySettings(owner.id, project.cuid);
      expect(view.pendingEngines).toEqual(["gemini"]);
      await runAiVisibility(project.cuid, "weekly", NOW);
      expect(postedPaths()).toEqual([CHATGPT]);
    });

    it("prices an added and a resumed question in the confirmed searches only", async () => {
      const { owner, project, question } = await confirmedWith(["chatgpt"]);
      await only(owner.id, ["chatgpt", "gemini"]);
      const preview = await getAiVisibilityCostPreview(
        owner.id,
        project.cuid,
        1,
      );
      expect(preview.engines).toEqual(["chatgpt"]);
      expect(preview.perMonth.maxUsd).toBeCloseTo(ONE_SEARCH_MONTH, 8);
      const confirmPreview = await getAiVisibilityCostPreview(
        owner.id,
        project.cuid,
        1,
        "confirm",
      );
      expect(confirmPreview.engines).toEqual(["chatgpt", "gemini"]);
      expect(confirmPreview.perMonth.maxUsd).toBeCloseTo(
        2 * ONE_SEARCH_MONTH,
        8,
      );

      const change = (state: "active" | "paused", maxCostUsd?: number) =>
        updateAiVisibilityQuestion(owner.id, project.cuid, question.cuid, {
          state,
          maxCostUsd,
        });
      await change("paused");
      await expect(
        change("active", ONE_SEARCH_MONTH / 2),
      ).rejects.toMatchObject({ data: { code: "cost_above_max" } });
      await change("active", ONE_SEARCH_MONTH);
      await createAiVisibilityQuestion(owner.id, project.cuid, {
        text: "Noch eine?",
        maxCostUsd: ONE_SEARCH_MONTH,
      });

      await runAiVisibility(project.cuid, "weekly", NOW);
      expect(postedPaths()).toEqual([CHATGPT]);
      expect(posts()[0]!.body).toHaveLength(2);
    });

    it("asks all named searches after the confirmation", async () => {
      const { owner, project } = await confirmedWith(["chatgpt"]);
      await only(owner.id, ["chatgpt", "gemini"]);
      queue.add.mockClear();

      const view = await confirm(
        owner.id,
        project.cuid,
        ["gemini", "chatgpt"],
        2 * ONE_SEARCH_MONTH,
      );

      expect(view).toMatchObject({
        settings: { confirmedEngines: ["chatgpt", "gemini"] },
        pendingEngines: [],
      });
      expect(queue.add).not.toHaveBeenCalled();
      await runAiVisibility(project.cuid, "weekly", NOW);
      expect(postedPaths()).toEqual([CHATGPT, GEMINI]);
    });

    it("refuses a confirmation of other searches than the switched-on ones", async () => {
      const { owner, project } = await setup();
      await only(owner.id, ["chatgpt", "gemini"]);
      const changed = { statusCode: 409, data: { code: "engines_changed" } };
      const save = (engines?: string[]) =>
        saveAiVisibilitySettings(owner.id, project.cuid, {
          ...SETTINGS,
          engines,
        });

      await expect(save(["chatgpt"])).rejects.toMatchObject(changed);
      await expect(save(undefined)).rejects.toMatchObject({
        statusCode: 400,
        data: { code: "engines_required" },
      });
      expect(
        (await getAiVisibilitySettings(owner.id, project.cuid)).settings,
      ).toMatchObject({ enabled: false, confirmedEngines: [] });
      expect(queue.add).not.toHaveBeenCalled();

      await save(["chatgpt", "gemini"]);
      await only(owner.id, ["chatgpt", "gemini", "google_ai_mode"]);
      await expect(
        confirm(owner.id, project.cuid, ["chatgpt", "gemini"]),
      ).rejects.toMatchObject(changed);
      expect(
        (await getAiVisibilitySettings(owner.id, project.cuid)).settings
          .confirmedEngines,
      ).toEqual(["chatgpt", "gemini"]);
    });

    it("refuses a confirmation without enough consent or limit", async () => {
      const { owner, project } = await confirmedWith(["chatgpt"]);
      await only(owner.id, ["chatgpt", "gemini"]);
      const named = ["chatgpt", "gemini"];

      await expect(
        confirm(owner.id, project.cuid, named, ONE_SEARCH_MONTH),
      ).rejects.toMatchObject({
        statusCode: 422,
        data: { code: "cost_above_max" },
      });
      await expect(
        confirmAiVisibilityEngines(owner.id, project.cuid, {
          engines: named,
          confirmed: true,
        }),
      ).rejects.toMatchObject({ data: { code: "confirm_required" } });
      await projectSpendLimitRepo.upsert(project.id, 0, owner.id);
      await expect(
        confirm(owner.id, project.cuid, named),
      ).rejects.toMatchObject({ data: { code: "spend_limit_reached" } });
      expect(
        (await getAiVisibilitySettings(owner.id, project.cuid)).pendingEngines,
      ).toEqual(["gemini"]);
    });

    it("has nothing to confirm while switched off", async () => {
      const { owner, project } = await setup();
      await expect(
        confirm(owner.id, project.cuid, [...AI_VISIBILITY_ENGINE_KEYS]),
      ).rejects.toMatchObject({
        statusCode: 409,
        data: { code: "not_enabled" },
      });
    });

    it("lets no viewer and no stranger confirm, also over the route", async () => {
      const { owner, project } = await confirmedWith(["chatgpt"]);
      await only(owner.id, ["chatgpt", "gemini"]);
      const viewer = await makeUser();
      await makeProjectMember({
        projectId: project.id,
        userId: viewer.id,
        role: "viewer",
      });
      installNitroGlobals();
      const route =
        await import("#server/api/projects/[cuid]/ai-visibility/confirm.post");
      const call = async (userId: string) => {
        await mockSession(userId);
        return callEndpoint(route.default, {
          params: { cuid: project.cuid },
          body: { engines: ["chatgpt", "gemini"], maxCostUsd: 1 },
        });
      };

      await expect(call(viewer.id)).rejects.toMatchObject({ statusCode: 403 });
      await expect(call((await makeUser()).id)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(
        (await getAiVisibilitySettings(owner.id, project.cuid)).pendingEngines,
      ).toEqual(["gemini"]);
      await expect(call(owner.id)).resolves.toMatchObject({
        pendingEngines: [],
      });
    });
  });

  it("gives a viewer 403 when pausing, resuming or switching on", async () => {
    const { owner, project, questions } = await enabledProject([
      "Frage eins?",
      "Frage zwei?",
    ]);
    const viewer = await makeUser();
    await makeProjectMember({
      projectId: project.id,
      userId: viewer.id,
      role: "viewer",
    });
    const [active, paused] = questions as [
      (typeof questions)[number],
      (typeof questions)[number],
    ];
    await updateAiVisibilityQuestion(owner.id, project.cuid, paused.cuid, {
      state: "paused",
    });
    await saveAiVisibilitySettings(owner.id, project.cuid, {
      ...SETTINGS,
      enabled: false,
    });
    queue.add.mockClear();

    await expect(
      updateAiVisibilityQuestion(viewer.id, project.cuid, active.cuid, {
        state: "paused",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      updateAiVisibilityQuestion(viewer.id, project.cuid, paused.cuid, {
        state: "active",
        ...CONSENT,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      saveAiVisibilitySettings(viewer.id, project.cuid, SETTINGS),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Nothing changed and nothing was queued.
    const states = await listAiVisibilityQuestions(owner.id, project.cuid);
    expect(
      Object.fromEntries(states.map((item) => [item.cuid, item.state])),
    ).toEqual({ [active.cuid]: "active", [paused.cuid]: "paused" });
    expect(
      (await getAiVisibilitySettings(owner.id, project.cuid)).settings.enabled,
    ).toBe(false);
    expect(queue.add).not.toHaveBeenCalled();
  });

  describe("the day a run took place (RANKH-140)", () => {
    /* Thursday; the Monday of its week is the 21st. */
    const THURSDAY = new Date("2026-12-24T09:30:00Z");

    it("names the time of a run on a Thursday, and keeps the Monday as its week", async () => {
      const { owner, project, questions } = await enabledProject();
      await runAiVisibility(project.cuid, "initial", THURSDAY);

      const view = await getAiVisibilityResults(owner.id, project.cuid);
      expect(view.latestRun).toMatchObject({
        periodStart: "2026-12-21",
        createdAt: THURSDAY.toISOString(),
      });
      expect(view.results).toHaveLength(3);
      for (const item of view.results) {
        expect(item).toMatchObject({
          periodStart: "2026-12-21",
          runCreatedAt: THURSDAY.toISOString(),
        });
      }
      const detail = await getAiVisibilityQuestion(
        owner.id,
        project.cuid,
        questions[0]!.cuid,
      );
      expect(detail.results.map((item) => item.runCreatedAt)).toEqual(
        Array(3).fill(THURSDAY.toISOString()),
      );
    });

    it("names the time a skipped run was taken over", async () => {
      const { owner, project } = await enabledProject([]);
      const monday = new Date("2026-12-21T06:00:00Z");
      expect(await runAiVisibility(project.cuid, "weekly", monday)).toEqual({
        state: "skipped",
        reason: "no_active_questions",
      });
      expect(
        (await getAiVisibilityResults(owner.id, project.cuid)).latestRun,
      ).toMatchObject({ state: "skipped", createdAt: monday.toISOString() });

      await createAiVisibilityQuestion(owner.id, project.cuid, {
        text: "Wo gibt es guten Kaffee?",
        ...CONSENT,
      });
      expect(await runAiVisibility(project.cuid, "initial", THURSDAY)).toEqual({
        state: "posted",
      });

      const view = await getAiVisibilityResults(owner.id, project.cuid);
      expect(await runs()).toHaveLength(1);
      expect(view.latestRun).toMatchObject({
        periodStart: "2026-12-21",
        createdAt: THURSDAY.toISOString(),
        state: "running",
        skipReason: null,
      });
      expect(
        view.results.every(
          (item) => item.runCreatedAt === THURSDAY.toISOString(),
        ),
      ).toBe(true);
    });

    it.each([
      ["2026-12-27T23:59:59.900Z", "2026-12-21"],
      ["2026-12-28T00:00:00.100Z", "2026-12-28"],
    ])("keeps a run at %s in the week of %s", async (at, periodStart) => {
      const { owner, project } = await enabledProject();
      await runAiVisibility(project.cuid, "weekly", new Date(at));

      const { latestRun } = await getAiVisibilityResults(
        owner.id,
        project.cuid,
      );
      expect(latestRun).toMatchObject({ periodStart, createdAt: at });
      // The UTC day of the run lies in its week.
      expect(latestRun!.createdAt.slice(0, 10) >= periodStart).toBe(true);
    });
  });

  describe("whether switching on starts a run at once (RANKH-141)", () => {
    // The view asks about the week of the real clock: so do these runs.
    const now = () => new Date();
    const switchOff = (userId: string, cuid: string) =>
      saveAiVisibilitySettings(userId, cuid, { ...SETTINGS, enabled: false });
    const runsNow = async (userId: string, cuid: string) =>
      (await getAiVisibilitySettings(userId, cuid)).switchOnRunsNow;

    it("says so for a week without a run", async () => {
      const { owner, project } = await setup();
      expect(await runsNow(owner.id, project.cuid)).toBe(true);
    });

    it("says no when the week had a run with results, and none starts", async () => {
      const { owner, project } = await enabledProject();
      await runAiVisibility(project.cuid, "initial", now());
      await switchOff(owner.id, project.cuid);

      expect(await runsNow(owner.id, project.cuid)).toBe(false);

      await saveAiVisibilitySettings(owner.id, project.cuid, SETTINGS);
      const before = posts().length;
      await runAiVisibility(project.cuid, "initial", now());
      expect(posts()).toHaveLength(before);
    });

    it("says no for a finished week, and claim agrees", async () => {
      const { owner, project } = await enabledProject();
      await runAiVisibility(project.cuid, "initial", now());
      await db
        .update(aiVisibilityRuns)
        .set({ state: "done" })
        .where(eq(aiVisibilityRuns.projectId, project.id));
      await switchOff(owner.id, project.cuid);

      expect(await runsNow(owner.id, project.cuid)).toBe(false);
      await saveAiVisibilitySettings(owner.id, project.cuid, SETTINGS);
      expect(await runAiVisibility(project.cuid, "initial", now())).toEqual({
        state: "already_run",
      });
    });

    it("says so when the week's run was skipped without results, and one starts", async () => {
      const { owner, project } = await setup();
      await saveAiVisibilitySettings(owner.id, project.cuid, SETTINGS);
      expect(await runAiVisibility(project.cuid, "initial", now())).toEqual({
        state: "skipped",
        reason: "no_active_questions",
      });
      await switchOff(owner.id, project.cuid);
      await createAiVisibilityQuestion(owner.id, project.cuid, {
        text: "Wo gibt es guten Kaffee?",
      });

      expect(await runsNow(owner.id, project.cuid)).toBe(true);

      await saveAiVisibilitySettings(owner.id, project.cuid, SETTINGS);
      expect(await runAiVisibility(project.cuid, "initial", now())).toEqual({
        state: "posted",
      });
      expect(posts()).toHaveLength(3);
    });

    it("says no when the week was skipped after asking", async () => {
      const { owner, project } = await enabledProject();
      await runAiVisibility(project.cuid, "initial", now());
      await db
        .update(aiVisibilityRuns)
        .set({ state: "skipped", skipReason: "spend_limit:project_month" })
        .where(eq(aiVisibilityRuns.projectId, project.id));
      await switchOff(owner.id, project.cuid);

      expect(await runsNow(owner.id, project.cuid)).toBe(false);
    });
  });
});
