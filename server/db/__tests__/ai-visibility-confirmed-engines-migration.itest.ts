import { readFile } from "node:fs/promises";

import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  aiVisibilityQuestionVersions,
  aiVisibilityQuestions,
  aiVisibilityResults,
  aiVisibilityRuns,
  aiVisibilitySettings,
} from "#server/db/schema.postgres";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

/**
 * Migration 0118 (RANKH-129) fills the confirmed AI searches of projects that
 * were confirmed before. The test database already ran it on empty tables, so
 * the file's statements run again on seeded rows, as a repeated run does.
 */
const MIGRATION =
  "./server/db/migrations/postgres/0118_ai_visibility_confirmed_engines.sql";

async function runMigration() {
  const text = await readFile(MIGRATION, "utf8");
  for (const statement of text.split("--> statement-breakpoint")) {
    await db.execute(sql.raw(statement));
  }
}

const CONFIRMED = new Date("2026-12-07T10:00:00Z");
const BEFORE = new Date("2026-11-30T10:00:00Z");
const FIRST = new Date("2026-12-07T10:00:01Z");
const LATER = new Date("2026-12-14T10:00:00Z");

type SeededRun = {
  createdAt: Date;
  results: { engine: string; failureCode?: string }[];
};

async function project(confirmedAt: Date | null, runs: SeededRun[]) {
  const owner = await makeUser();
  const { id } = await makeProject({ userId: owner.id });
  await db.insert(aiVisibilitySettings).values({
    projectId: id,
    enabled: true,
    locationCode: 2276,
    languageCode: "de",
    brandName: "Beispiel",
    costConfirmedAt: confirmedAt,
  });
  const [question] = await db
    .insert(aiVisibilityQuestions)
    .values({ projectId: id })
    .returning();
  const [version] = await db
    .insert(aiVisibilityQuestionVersions)
    .values({ questionId: question!.id, projectId: id, text: "Frage?" })
    .returning();
  for (const [index, seeded] of runs.entries()) {
    const [run] = await db
      .insert(aiVisibilityRuns)
      .values({
        projectId: id,
        periodStart: `2026-11-${String(index + 1).padStart(2, "0")}`,
        trigger: "weekly",
        createdAt: seeded.createdAt,
      })
      .returning();
    for (const [slot, row] of seeded.results.entries()) {
      await db.insert(aiVisibilityResults).values({
        runId: run!.id,
        projectId: id,
        questionVersionId: version!.id,
        engine: row.engine,
        tag: `seed:${id}:${index}:${slot}`,
        state: row.failureCode ? "failed" : "done",
        failureCode: row.failureCode,
        postedAt: seeded.createdAt,
      });
    }
  }
  return id;
}

async function confirmedEngines(projectId: number) {
  const [row] = await db
    .select()
    .from(aiVisibilitySettings)
    .where(eq(aiVisibilitySettings.projectId, projectId));
  return row!.costConfirmedEngines;
}

describeIntegration("migration 0118: confirmed AI searches", () => {
  it("takes the AI searches of the first run after the confirmation", async () => {
    await withCleanDb(async () => {
      const asked = await project(CONFIRMED, [
        // Before the confirmation.
        { createdAt: BEFORE, results: [{ engine: "gemini" }] },
        {
          createdAt: FIRST,
          results: [
            { engine: "chatgpt" },
            { engine: "google_ai_mode", failureCode: "timeout" },
            // Refused by a limit, never paid.
            { engine: "gemini", failureCode: "spend_limit:project_month" },
          ],
        },
        // Switched on by an admin after the confirmation: not confirmed.
        {
          createdAt: LATER,
          results: [{ engine: "chatgpt" }, { engine: "gemini" }],
        },
      ]);
      // The first run after the confirmation was refused entirely.
      const refusedFirst = await project(CONFIRMED, [
        {
          createdAt: FIRST,
          results: [{ engine: "chatgpt", failureCode: "spend_limit:owner" }],
        },
        { createdAt: LATER, results: [{ engine: "chatgpt" }] },
      ]);
      const onlyBefore = await project(CONFIRMED, [
        { createdAt: BEFORE, results: [{ engine: "chatgpt" }] },
      ]);
      const never = await project(CONFIRMED, []);
      const unconfirmed = await project(null, [
        { createdAt: LATER, results: [{ engine: "chatgpt" }] },
      ]);

      await runMigration();

      expect(await confirmedEngines(asked)).toEqual([
        "chatgpt",
        "google_ai_mode",
      ]);
      expect(await confirmedEngines(refusedFirst)).toEqual(["chatgpt"]);
      expect(await confirmedEngines(onlyBefore)).toEqual([]);
      expect(await confirmedEngines(never)).toEqual([]);
      expect(await confirmedEngines(unconfirmed)).toEqual([]);

      // A repeated run leaves a stored list alone.
      await db
        .update(aiVisibilitySettings)
        .set({ costConfirmedEngines: ["gemini"] })
        .where(eq(aiVisibilitySettings.projectId, asked));
      await runMigration();
      expect(await confirmedEngines(asked)).toEqual(["gemini"]);
    });
  });
});
