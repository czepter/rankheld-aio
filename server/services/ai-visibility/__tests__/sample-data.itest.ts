/**
 * scripts/ai-visibility-sample.sql: run here through the test pool, with the
 * few psql features it uses resolved by `psql()`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";

import { db } from "#server/db";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import {
  createAiVisibilityQuestion,
  getAiVisibilityQuestion,
  listAiVisibilityQuestions,
} from "../questions";
import { getAiVisibilityResults } from "../results";
import { fanOutAiVisibilityRuns } from "../run";
import { getAiVisibilitySettings } from "../settings";
import { sweepAiVisibility } from "../sweep";

const SCRIPT = readFileSync(
  fileURLToPath(
    new URL("../../../../scripts/ai-visibility-sample.sql", import.meta.url),
  ),
  "utf8",
);

/** What psql does with `-v`: `\if :{?name}`, `\else`, `\endif`, `:'name'`. */
function psql(script: string, vars: Record<string, string>): string {
  const open: boolean[] = [];
  const out: string[] = [];
  for (const line of script.split("\n")) {
    const condition = /^\\if :\{\?(\w+)\}$/.exec(line);
    if (condition) open.push(condition[1]! in vars);
    else if (line === "\\else") open.push(!open.pop());
    else if (line === "\\endif") open.pop();
    else if (/^\\(set|echo) /.test(line)) continue;
    else if (line.startsWith("\\")) throw new Error(`unknown: ${line}`);
    else if (open.every(Boolean)) {
      out.push(
        line.replace(/:'(\w+)'/g, (match, name: string) =>
          name in vars ? `'${vars[name]!.replaceAll("'", "''")}'` : match,
        ),
      );
    }
  }
  return out.join("\n");
}

async function runScript(vars: Record<string, string>): Promise<void> {
  try {
    await db.$client.unsafe(psql(SCRIPT, vars));
  } catch (error) {
    // psql would exit and drop the connection, which rolls back.
    await db.$client.unsafe("ROLLBACK");
    throw error;
  }
}

const TABLES = [
  "ai_visibility_settings",
  "ai_visibility_questions",
  "ai_visibility_question_versions",
  "ai_visibility_runs",
  "ai_visibility_results",
  "provider_cost_entries",
  "spend_reservations",
  "instance_settings",
] as const;

async function counts(): Promise<Record<string, number>> {
  const entries = [];
  for (const table of TABLES) {
    const [row] = await db.execute(
      sql.raw(`select count(*)::int as n from ${table}`),
    );
    entries.push([table, (row as { n: number }).n] as const);
  }
  return Object.fromEntries(entries);
}

const calls: string[] = [];
const transport: DataForSeoTransport = async (request) => {
  calls.push(request.url);
  throw new Error("the sample must not reach the provider");
};

beforeEach(async () => {
  await withCleanDb(async () => undefined);
  calls.length = 0;
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(transport);
});

afterEach(() => {
  setDataForSeoTransport(null);
  Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
  Reflect.deleteProperty(process.env, "DATAFORSEO_PASSWORD");
});

async function setup() {
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  const other = await makeProject({ userId: owner.id });
  await updateInstanceSettings(owner.id, {
    "aiVisibility.access": "everyone",
  });
  return { owner, project, other };
}

describeIntegration("AI visibility sample script", () => {
  it("writes every case, books nothing and calls nobody", async () => {
    const { owner, project, other } = await setup();
    const before = await counts();
    await runScript({
      project_cuid: project.cuid,
      skipped_project_cuid: other.cuid,
    });

    const view = await getAiVisibilityResults(owner.id, project.cuid);
    expect(view.latestRun).toMatchObject({ state: "running" });
    expect(new Set(view.results.map((row) => row.engine))).toEqual(
      new Set(["chatgpt", "gemini", "google_ai_mode"]),
    );
    const cases = new Set(
      view.results.map((row) =>
        row.state === "done"
          ? `done ${row.mentioned} ${row.linked}`
          : (row.failureCode ?? row.state),
      ),
    );
    expect(cases).toEqual(
      new Set([
        "done true true",
        "done true false",
        "done false true",
        "done false false",
        "no_answer",
        "pending",
        "provider_40501",
        "timeout",
        "unreadable_answer",
      ]),
    );

    const questions = await listAiVisibilityQuestions(owner.id, project.cuid);
    expect(questions.map((question) => question.state)).toEqual([
      "active",
      "active",
      "active",
      "active",
      "paused",
    ]);
    const details = await Promise.all(
      questions.map((question) =>
        getAiVisibilityQuestion(owner.id, project.cuid, question.cuid),
      ),
    );
    const all = details.flatMap((detail) => detail.results);
    expect(new Set(all.map((row) => row.periodStart)).size).toBe(3);

    const changed = details[3]!;
    expect(changed.versions).toHaveLength(2);
    expect(changed.text).toContain("Einsteiger");
    expect(new Set(changed.results.map((row) => row.versionId))).toEqual(
      new Set(changed.versions.map((version) => version.id)),
    );
    expect(changed.results[0]!.versionId).toBe(changed.versionId);

    const texts = all.map((row) => row.answerText ?? "");
    expect(Math.max(...texts.map((text) => text.length))).toBeGreaterThan(
      3_000,
    );
    expect(texts.some((text) => text.includes("<script>alert(1)"))).toBe(true);
    expect(all.flatMap((row) => row.sources).map((s) => s.domain)).toContain(
      "www.example.com",
    );

    const skipped = await getAiVisibilityResults(owner.id, other.cuid);
    expect(skipped).toEqual({
      latestRun: expect.objectContaining({
        state: "skipped",
        skipReason: "spend_limit:project_month",
      }),
      results: [],
    });
    expect(
      (await getAiVisibilitySettings(owner.id, other.cuid)).settings,
    ).toMatchObject({ enabled: true, costConfirmedAt: null });

    // Nothing to post, nothing to fetch, pending holds for 24 hours.
    expect(await fanOutAiVisibilityRuns()).toEqual({ due: 0 });
    const soon = new Date(Date.now() + 23 * 60 * 60_000);
    expect(await sweepAiVisibility(soon)).toMatchObject({
      pending: 0,
      timedOut: 0,
      runsClosed: 0,
    });
    expect(calls).toEqual([]);

    const after = await counts();
    for (const table of [
      "provider_cost_entries",
      "spend_reservations",
      "instance_settings",
    ]) {
      expect(after[table], table).toBe(before[table]);
    }
  });

  it("replaces only its own rows when run again", async () => {
    const { project, other } = await setup();
    const vars = {
      project_cuid: project.cuid,
      skipped_project_cuid: other.cuid,
    };
    await runScript(vars);
    const first = await counts();
    await runScript(vars);
    expect(await counts()).toEqual(first);
    // Without the second project its sample stays.
    await runScript({ project_cuid: project.cuid });
    expect(await counts()).toEqual(first);
  });

  it("aborts without a project", async () => {
    const { project } = await setup();
    const before = await counts();

    await expect(runScript({})).rejects.toThrow(/project_cuid is required/);
    await expect(runScript({ project_cuid: "nope" })).rejects.toThrow(
      /does not exist/,
    );
    await expect(
      runScript({
        project_cuid: project.cuid,
        skipped_project_cuid: "nope",
      }),
    ).rejects.toThrow(/does not exist/);
    expect(await counts()).toEqual(before);
  });

  it("aborts on data it did not write", async () => {
    const { owner, project, other } = await setup();
    await createAiVisibilityQuestion(owner.id, other.cuid, {
      text: "Eine echte Frage?",
    });
    const before = await counts();

    await expect(runScript({ project_cuid: other.cuid })).rejects.toThrow(
      /did not write/,
    );
    await expect(
      runScript({
        project_cuid: project.cuid,
        skipped_project_cuid: other.cuid,
      }),
    ).rejects.toThrow(/did not write/);
    expect(await counts()).toEqual(before);

    // Also on a question added in the UI to a sample project.
    await runScript({ project_cuid: project.cuid });
    await createAiVisibilityQuestion(owner.id, project.cuid, {
      text: "Noch eine echte?",
      confirmed: true,
      maxCostUsd: 1,
    });
    await expect(runScript({ project_cuid: project.cuid })).rejects.toThrow(
      /did not write/,
    );
  });
});
