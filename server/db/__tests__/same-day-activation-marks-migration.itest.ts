import { readFile } from "node:fs/promises";

import { asc, sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  serpKeywordFrequencyChanges,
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
 * Migration 0120 (RANKH-160) applies the rules of 0116 to a unit that was
 * activated on the day of its first measurement. The test database already
 * ran both on empty tables, so each case seeds the data and runs the files'
 * statements again, which is also how a repeated run behaves.
 */
const MIGRATION =
  "./server/db/migrations/postgres/0120_serp_same_day_activation_marks.sql";
const COUNT = "./scripts/sql/0120-false-missed-marks-count.sql";
const MIGRATION_0116 =
  "./server/db/migrations/postgres/0116_serp_false_missed_marks.sql";
const COUNT_0116 = "./scripts/sql/0116-false-missed-marks-count.sql";
const DOMAIN = "example.com";

const run = async (file: string) =>
  db.execute(sql.raw(await readFile(file, "utf8")));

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

async function ownProject() {
  const owner = await makeUser();
  return makeProject({ userId: owner.id, rootUrl: `https://${DOMAIN}` });
}

async function unit(keyword: string, frequency: string) {
  const row = await makeSerpKeyword({
    keyword,
    normalizedKeyword: keyword,
    fetchFrequency: frequency,
  });
  return row.id;
}

async function track(
  projectId: number,
  unitId: number,
  frequency: string,
  activatedAt: string,
) {
  await makeTrackedKeyword({
    projectId,
    serpKeywordId: unitId,
    keyword: `k-${unitId}`,
    normalizedKeyword: `k-${unitId}`,
    fetchFrequency: frequency,
    activatedAt: new Date(activatedAt),
  });
}

/** The unit was posted at `at` (ISO time). */
async function posted(unitId: number, at: string, taskId: string) {
  await db.insert(serpTaskLog).values({
    serpKeywordId: unitId,
    providerTaskId: taskId,
    enqueuedAt: new Date(at),
    retrievedAt: new Date(Date.parse(at) + 3_600_000),
  });
}

/**
 * A complete result of `date`, posted at `postedAt` (04:00 UTC, the daily
 * run, by default). `log: false` leaves the posting out of serp_task_log.
 */
async function measured(
  unitId: number,
  date: string,
  rank: number,
  options: { postedAt?: string; log?: boolean } = {},
) {
  const taskId = `t-${unitId}-${date}`;
  const at = options.postedAt ?? `${date}T04:00:00Z`;
  if (options.log !== false) await posted(unitId, at, taskId);
  await makeSerpRanking({
    serpKeywordId: unitId,
    date,
    items: [
      { rank, url: `https://${DOMAIN}/${unitId}`, domain: DOMAIN, title: "t" },
    ],
    providerTaskId: taskId,
  });
  await serpMeasurementRepo.insertIgnoringDuplicates([
    {
      serpKeywordId: unitId,
      date,
      status: "ok",
      depthRequested: 100,
      depthFetched: 100,
      pagesRequested: 10,
      pagesOk: 10,
      provider: "dataforseo",
      providerTaskId: taskId,
      startedAt: new Date(at),
      finishedAt: new Date(Date.parse(at) + 300_000),
      retryCount: 0,
    },
  ]);
}

/** The row the reconcile sweep writes for a day it judged missed. */
async function placeholder(unitId: number, date: string) {
  const at = new Date(`${date}T23:59:59Z`);
  await serpMeasurementRepo.insertIgnoringDuplicates([
    {
      serpKeywordId: unitId,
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

async function counted(file: string) {
  const rows = await db.execute<{
    rule: string;
    date: unknown;
    marks: string;
    units: string;
  }>(sql.raw(await readFile(file, "utf8")));
  return [...rows].map((row) => ({
    rule: row.rule,
    date: isoDay(row.date),
    marks: Number(row.marks),
    units: Number(row.units),
  }));
}

/**
 * First measured on the day it was added (posted at `postedAt`), weekly on
 * 12-18, daily from 12-23. The switch to daily is not recorded and the sweep
 * flagged 12-19 to 12-22.
 */
async function addedThenSwitched(
  unitId: number,
  postedAt = "2026-12-11T10:01:00Z",
) {
  await measured(unitId, "2026-12-11", 3, { postedAt });
  await measured(unitId, "2026-12-18", 3);
  for (const date of days("2026-12-19", "2026-12-22")) {
    await placeholder(unitId, date);
  }
  for (const date of days("2026-12-23", "2026-12-25")) {
    await measured(unitId, date, 1);
  }
}

describeIntegration("migration 0120: marks after a same-day activation", () => {
  it("shares its rules with the count query", async () => {
    const migration = await readFile(MIGRATION, "utf8");
    const count = await readFile(COUNT, "utf8");
    expect(candidates(migration).length).toBeGreaterThan(100);
    expect(candidates(count)).toBe(candidates(migration));
  });

  it("clears the marks of a unit first measured on the day it was activated", async () => {
    await withCleanDb(async () => {
      // Added, activated and first measured on 12-11.
      const project = await ownProject();
      const added = await unit("added", "high");
      await track(project.id, added, "high", "2026-12-11T10:00:00Z");
      await addedThenSwitched(added);
      // Measured daily in the same project, outside the top 10.
      const companion = await unit("companion", "high");
      await track(project.id, companion, "high", "2026-08-01T00:00:00Z");
      for (const date of days("2026-12-01", "2026-12-25")) {
        await measured(companion, date, 20);
      }

      const other = (await ownProject()).id;
      // Daily since long before; none of them got a result on 12-25.
      const outage: number[] = [];
      for (const keyword of ["daily-a", "daily-b", "daily-c"]) {
        const id = await unit(keyword, "high");
        await track(other, id, "high", "2026-08-01T00:00:00Z");
        for (const date of days("2026-12-01", "2026-12-24")) {
          await measured(id, date, 5);
        }
        outage.push(id);
      }
      await posted(outage[0]!, "2026-12-25T04:00:00Z", "t-outage-0");
      await posted(outage[1]!, "2026-12-25T04:00:00Z", "t-outage-1");
      for (const id of outage) await placeholder(id, "2026-12-25");

      // Activated on 12-11, after the posting that brought 12-11.
      const activatedLater = await unit("activated-later", "high");
      await track(other, activatedLater, "high", "2026-12-11T10:30:00Z");
      await addedThenSwitched(activatedLater);
      // Two trackings: one before the posting, one after it.
      const twoTrackings = await unit("two-trackings", "high");
      await track(other, twoTrackings, "high", "2026-12-11T09:00:00Z");
      const third = (await ownProject()).id;
      await track(third, twoTrackings, "high", "2026-12-11T11:00:00Z");
      await addedThenSwitched(twoTrackings);
      // Activated on 12-11 before the posting, but measured once before.
      const measuredBefore = await unit("measured-before", "high");
      await track(other, measuredBefore, "high", "2026-12-11T03:00:00Z");
      await measured(measuredBefore, "2026-11-20", 3);
      await addedThenSwitched(measuredBefore, "2026-12-11T04:00:00Z");
      // The posting of 12-11 is not stored.
      const noPosting = await unit("no-posting", "high");
      await track(other, noPosting, "high", "2026-12-11T10:00:00Z");
      await measured(noPosting, "2026-12-11", 3, { log: false });
      await measured(noPosting, "2026-12-18", 3);
      for (const date of days("2026-12-19", "2026-12-22")) {
        await placeholder(noPosting, date);
      }
      for (const date of days("2026-12-23", "2026-12-25")) {
        await measured(noPosting, date, 1);
      }
      // Activated again on 12-12, the day after its first measurement.
      const nextDay = await unit("next-day", "high");
      await track(other, nextDay, "high", "2026-12-12T08:00:00Z");
      await addedThenSwitched(nextDay);

      const kept = [
        ...outage.map((id) => `${id}|2026-12-25`),
        ...[activatedLater, twoTrackings, measuredBefore, noPosting, nextDay]
          .sort((a, b) => a - b)
          .flatMap((id) =>
            days("2026-12-19", "2026-12-22").map((date) => `${id}|${date}`),
          ),
      ].sort();
      const addedMarks = days("2026-12-19", "2026-12-22").map(
        (date) => `${added}|${date}`,
      );
      const sorted = async () => (await placeholders()).sort();
      expect(await sorted()).toEqual([...addedMarks, ...kept].sort());

      // 0116 alone leaves every one of them.
      expect(await counted(COUNT_0116)).toEqual([]);
      const results = await storedResults();
      await run(MIGRATION_0116);
      expect(await sorted()).toEqual([...addedMarks, ...kept].sort());
      expect(await frequencyChanges()).toEqual([]);

      expect(await counted(COUNT)).toEqual([
        { rule: "not_due", date: "2026-12-19", marks: 1, units: 1 },
        { rule: "not_due", date: "2026-12-20", marks: 1, units: 1 },
        { rule: "not_due", date: "2026-12-21", marks: 1, units: 1 },
        { rule: "not_due", date: "2026-12-22", marks: 1, units: 1 },
        { rule: "switch_to_daily", date: "2026-12-22", marks: 1, units: 1 },
      ]);

      const trend = () =>
        getProjectSerpTrend(project.id, DOMAIN, "2026-12-18", "2026-12-25");
      const visibility = (points: Awaited<ReturnType<typeof trend>>) =>
        points.map((p) => [p.date, p.top3, p.visibilityScore]);
      const before = await trend();
      const weekly = before.find((p) => p.date === "2026-12-18")!;
      expect(weekly.visibilityScore).not.toBeNull();
      expect(
        before
          .filter((p) => p.date >= "2026-12-19" && p.date <= "2026-12-22")
          .every((p) => p.top3 === null),
      ).toBe(true);

      await run(MIGRATION);

      expect(await sorted()).toEqual(kept);
      expect(await storedResults()).toBe(results);
      expect(await frequencyChanges()).toEqual([
        {
          unit: added,
          previous: "medium",
          next: "high",
          at: "2026-12-22T23:59:59.000Z",
        },
      ]);

      // The weekly result of 12-18 stands until the switch.
      const after = await trend();
      const daily = after.find((p) => p.date === "2026-12-23")!;
      expect(daily.visibilityScore).not.toBe(weekly.visibilityScore);
      expect(visibility(after.filter((p) => p.date <= "2026-12-22"))).toEqual(
        days("2026-12-18", "2026-12-22").map((date) => [
          date,
          weekly.top3,
          weekly.visibilityScore,
        ]),
      );

      // A second run changes nothing.
      const changes = await frequencyChanges();
      await run(MIGRATION);
      expect(await sorted()).toEqual(kept);
      expect(await frequencyChanges()).toEqual(changes);
      expect(await storedResults()).toBe(results);
      expect(await counted(COUNT)).toEqual([]);
    });
  });
});
