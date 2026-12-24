import { readFile } from "node:fs/promises";

import { asc, sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  serpKeywordFrequencyChanges,
  serpKeywords,
  serpMeasurements,
  serpRankings,
  serpTaskLog,
} from "#server/db/schema.postgres";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import { getProjectSerpTrend } from "#server/services/serp/trend";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

/**
 * Migration 0116 (RANKH-116) removes "Messung ausgeblieben" placeholders that
 * stored data proves wrong. The test database already ran it on empty tables,
 * so each case seeds the data and runs the file's statement again, which is
 * also how a repeated run behaves.
 */
const MIGRATION =
  "./server/db/migrations/postgres/0116_serp_false_missed_marks.sql";
const COUNT = "./scripts/sql/0116-false-missed-marks-count.sql";
const DOMAIN = "example.com";
const LONG_AGO = new Date("2026-08-01T00:00:00Z");

const runMigration = async () =>
  db.execute(sql.raw(await readFile(MIGRATION, "utf8")));

const candidates = (text: string) =>
  text.slice(
    text.indexOf("-- candidates:begin"),
    text.indexOf("-- candidates:end"),
  );

const isoDay = (value: unknown) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value);

const days = (from: string, to: string) => {
  const out: string[] = [];
  for (
    let at = Date.parse(`${from}T00:00:00Z`);
    at <= Date.parse(`${to}T00:00:00Z`);
    at += 86_400_000
  ) {
    out.push(new Date(at).toISOString().slice(0, 10));
  }
  return out;
};

async function unitIn(projectId: number, keyword: string, frequency: string) {
  const unit = await makeSerpKeyword({
    keyword,
    normalizedKeyword: keyword,
    fetchFrequency: frequency,
  });
  await makeTrackedKeyword({
    projectId,
    serpKeywordId: unit.id,
    keyword,
    normalizedKeyword: keyword,
    fetchFrequency: frequency,
    activatedAt: LONG_AGO,
  });
  return unit.id;
}

async function ownProject() {
  const owner = await makeUser();
  return makeProject({ userId: owner.id, rootUrl: `https://${DOMAIN}` });
}

/** The daily run posted the unit on `date`. */
async function posted(
  unit: number,
  date: string,
  taskId = `t-${unit}-${date}`,
) {
  await db.insert(serpTaskLog).values({
    serpKeywordId: unit,
    providerTaskId: taskId,
    enqueuedAt: new Date(`${date}T04:00:00Z`),
    retrievedAt: new Date(`${date}T05:00:00Z`),
  });
}

/** A complete result of the run of `date`, posted that day. */
async function measured(unit: number, date: string, rank: number) {
  const taskId = `t-${unit}-${date}`;
  await posted(unit, date, taskId);
  await makeSerpRanking({
    serpKeywordId: unit,
    date,
    items: [
      { rank, url: `https://${DOMAIN}/${unit}`, domain: DOMAIN, title: "t" },
    ],
    providerTaskId: taskId,
  });
  await serpMeasurementRepo.insertIgnoringDuplicates([
    {
      serpKeywordId: unit,
      date,
      status: "ok",
      depthRequested: 100,
      depthFetched: 100,
      pagesRequested: 10,
      pagesOk: 10,
      provider: "dataforseo",
      providerTaskId: taskId,
      startedAt: new Date(`${date}T04:00:00Z`),
      finishedAt: new Date(`${date}T04:05:00Z`),
      retryCount: 0,
    },
  ]);
}

/** The row the reconcile sweep writes for a day it judged missed. */
async function placeholder(unit: number, date: string) {
  const at = new Date(`${date}T23:59:59Z`);
  await serpMeasurementRepo.insertIgnoringDuplicates([
    {
      serpKeywordId: unit,
      date,
      status: "failed",
      depthRequested: 100,
      depthFetched: 0,
      pagesRequested: 10,
      pagesOk: 0,
      provider: "dataforseo",
      providerTaskId: null,
      errorCode: "unknown",
      errorMessage: "Messung ausgeblieben",
      startedAt: at,
      finishedAt: at,
      retryCount: 0,
    },
  ]);
}

async function placeholders() {
  const rows = await db
    .select({
      unit: serpMeasurements.serpKeywordId,
      date: serpMeasurements.date,
    })
    .from(serpMeasurements)
    .where(sql`${serpMeasurements.providerTaskId} IS NULL`)
    .orderBy(asc(serpMeasurements.serpKeywordId), asc(serpMeasurements.date));
  return rows.map((row) => `${row.unit}|${row.date}`);
}

/** Every stored result, placeholders left out. */
async function storedResults() {
  const measurements = await db
    .select()
    .from(serpMeasurements)
    .where(sql`${serpMeasurements.providerTaskId} IS NOT NULL`)
    .orderBy(asc(serpMeasurements.id));
  const rankings = await db
    .select()
    .from(serpRankings)
    .orderBy(asc(serpRankings.serpKeywordId), asc(serpRankings.date));
  return JSON.stringify([measurements, rankings]);
}

/** When each unit was last queued, and every task posted so far. */
async function queueState() {
  const units = await db
    .select({
      id: serpKeywords.id,
      lastEnqueuedAt: serpKeywords.lastEnqueuedAt,
    })
    .from(serpKeywords)
    .orderBy(asc(serpKeywords.id));
  const tasks = await db
    .select()
    .from(serpTaskLog)
    .orderBy(asc(serpTaskLog.providerTaskId));
  return { units, tasks };
}

async function frequencyChanges() {
  const rows = await db
    .select()
    .from(serpKeywordFrequencyChanges)
    .orderBy(asc(serpKeywordFrequencyChanges.id));
  return rows.map((row) => ({
    unit: row.serpKeywordId,
    previous: row.previousFrequency,
    next: row.fetchFrequency,
    at: row.changedAt.toISOString(),
  }));
}

describeIntegration("migration 0116: false missed-measurement marks", () => {
  it("shares its rules with the count query", async () => {
    const migration = await readFile(MIGRATION, "utf8");
    const count = await readFile(COUNT, "utf8");
    expect(candidates(migration).length).toBeGreaterThan(100);
    expect(candidates(count)).toBe(candidates(migration));
  });

  it("removes what stored data proves wrong and keeps every real miss", async () => {
    await withCleanDb(async () => {
      const project = await ownProject();
      // Weekly until a switch to daily on 10-22 that was not recorded. The
      // sweep then flagged 10-19 to 10-22 by the new cadence.
      const switched = await unitIn(project.id, "switched", "high");
      for (const date of ["2026-10-01", "2026-10-08", "2026-10-15"]) {
        await measured(switched, date, 2);
      }
      for (const date of days("2026-10-19", "2026-10-22")) {
        await placeholder(switched, date);
      }
      for (const date of days("2026-10-23", "2026-10-25")) {
        await measured(switched, date, 2);
      }
      // Daily all along; its run of 10-12 really did not happen.
      const daily = await unitIn(project.id, "daily", "high");
      for (const date of days("2026-10-01", "2026-10-25")) {
        if (date === "2026-10-12") await placeholder(daily, date);
        else await measured(daily, date, 5);
      }

      const other = (await ownProject()).id;
      // Weekly, its run of 10-15 came on 10-16.
      const late = await unitIn(other, "late", "medium");
      await measured(late, "2026-10-01", 4);
      await measured(late, "2026-10-08", 4);
      await placeholder(late, "2026-10-15");
      await measured(late, "2026-10-16", 4);
      // Weekly, nothing came on 10-15 nor on 10-16.
      const missed = await unitIn(other, "missed", "medium");
      await measured(missed, "2026-10-01", 4);
      await measured(missed, "2026-10-08", 4);
      await placeholder(missed, "2026-10-15");
      await placeholder(missed, "2026-10-16");
      await measured(missed, "2026-10-17", 4);
      // Posted on 10-10 after a switch, and nothing came.
      const lost = await unitIn(other, "lost", "high");
      await measured(lost, "2026-10-01", 4);
      await measured(lost, "2026-10-08", 4);
      await posted(lost, "2026-10-10");
      await placeholder(lost, "2026-10-10");
      // A recorded switch: the sweep has judged these days by it.
      const recorded = await unitIn(other, "recorded", "high");
      await measured(recorded, "2026-10-01", 4);
      await measured(recorded, "2026-10-08", 4);
      await db.insert(serpKeywordFrequencyChanges).values({
        serpKeywordId: recorded,
        previousFrequency: "medium",
        fetchFrequency: "high",
        changedAt: new Date("2026-10-09T10:00:00Z"),
      });
      await placeholder(recorded, "2026-10-11");
      // 11-10 had no run at all.
      const silent = await unitIn(other, "silent", "high");
      await measured(silent, "2026-11-01", 4);
      await measured(silent, "2026-11-08", 4);
      await placeholder(silent, "2026-11-10");
      // Back from a pause of a daily unit: the gap is no weekly cadence.
      const paused = await unitIn(other, "paused", "high");
      await measured(paused, "2026-10-01", 4);
      await measured(paused, "2026-10-08", 4);
      await db.execute(
        sql`update tracked_keywords set activated_at = '2026-10-08T03:00:00Z' where serp_keyword_id = ${paused}`,
      );
      await placeholder(paused, "2026-10-10");

      const counted = await db.execute<{
        rule: string;
        date: unknown;
        marks: string;
        units: string;
      }>(sql.raw(await readFile(COUNT, "utf8")));
      expect(
        [...counted].map((row) => ({
          rule: row.rule,
          date: isoDay(row.date),
          marks: Number(row.marks),
          units: Number(row.units),
        })),
      ).toEqual([
        { rule: "late", date: "2026-10-15", marks: 1, units: 1 },
        { rule: "not_due", date: "2026-10-19", marks: 1, units: 1 },
        { rule: "not_due", date: "2026-10-20", marks: 1, units: 1 },
        { rule: "not_due", date: "2026-10-21", marks: 1, units: 1 },
        { rule: "late", date: "2026-10-22", marks: 1, units: 1 },
        { rule: "switch_to_daily", date: "2026-10-22", marks: 1, units: 1 },
      ]);

      const trend = () =>
        getProjectSerpTrend(project.id, DOMAIN, "2026-10-16", "2026-10-25");
      const before = await trend();
      expect(before.filter((p) => p.top3 === null).map((p) => p.date)).toEqual(
        days("2026-10-19", "2026-10-22"),
      );

      const results = await storedResults();
      await db
        .update(serpKeywords)
        .set({ lastEnqueuedAt: new Date("2026-10-25T04:00:00Z") });
      const queued = await queueState();
      await runMigration();

      // Clearing a mark neither re-queues its unit nor posts a measurement
      // (RANKH-116), the unit switched to daily included.
      expect(await queueState()).toEqual(queued);

      expect(await placeholders()).toEqual([
        `${daily}|2026-10-12`,
        `${missed}|2026-10-15`,
        `${missed}|2026-10-16`,
        `${lost}|2026-10-10`,
        `${recorded}|2026-10-11`,
        `${silent}|2026-11-10`,
        `${paused}|2026-10-10`,
      ]);
      expect(await storedResults()).toBe(results);
      expect(await frequencyChanges()).toEqual([
        {
          unit: recorded,
          previous: "medium",
          next: "high",
          at: "2026-10-09T10:00:00.000Z",
        },
        {
          unit: switched,
          previous: "medium",
          next: "high",
          at: "2026-10-22T23:59:59.000Z",
        },
      ]);

      // The weekly result of 10-15 stands until the switch, as for one that
      // was recorded.
      const after = await trend();
      expect(
        after.map((p) => [p.date, p.top3, p.top10, p.visibilityScore !== null]),
      ).toEqual(
        days("2026-10-16", "2026-10-25").map((date) => [date, 1, 2, true]),
      );

      // A second run finds nothing left to judge.
      const changes = await frequencyChanges();
      const marks = await placeholders();
      await runMigration();
      expect(await placeholders()).toEqual(marks);
      expect(await frequencyChanges()).toEqual(changes);
      expect(await storedResults()).toBe(results);
      expect([
        ...(await db.execute(sql.raw(await readFile(COUNT, "utf8")))),
      ]).toEqual([]);
    });
  });
});
