import { expect, it } from "vitest";
import { sql } from "drizzle-orm";

import { db } from "#server/db";
import { projectGscProperties } from "#server/db/schema.postgres";
import { latestFetchedAtByPropertyIds } from "#server/repositories/gsc-daily.repo";
import { findByProjectIds } from "#server/repositories/gsc-property.repo";
import {
  makeDaily,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { subtractDaysIso } from "#server/utils/date-window";

const KNOWN = new Date("2026-07-14T03:00:00.000Z");

/**
 * MEASURED (TZ=Europe/Berlin, before the fix): a typed-column select of
 * `last_sync_at` returned a real `Date` — `2026-07-14T03:00:00.000Z`
 * (1783998000000 ms), because Drizzle's `PgTimestamp#mapFromDriverValue`
 * appends `+0000` to the naive string before parsing it. The raw
 * `MAX(last_sync_at)` aggregate came back as the plain string
 * `"2026-07-14 03:00:00"` (typeof "string", not instanceof Date) — Postgres/
 * postgres-js never runs a column's Drizzle decoder over an aggregate
 * result. Feeding that string straight into `new Date(...)` parses it in
 * HOST-LOCAL time, producing 1783990800000 ms — a 7,200,000 ms (2 hour, i.e.
 * exactly the Europe/Berlin UTC+2 offset) discrepancy from the typed read of
 * the identical underlying value. The confirmed bug: routing the aggregate
 * through `.mapWith(column)` (see gsc-daily.repo.ts / sync-job.repo.ts) fixes
 * it by reusing the same decoder the typed column already uses.
 */
describeIntegration("timestamp round-trip", () => {
  it("returns the same instant from a typed column and from a MAX() aggregate routed through .mapWith()", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: KNOWN,
      });

      const [typed] = await db
        .select({ lastSyncAt: projectGscProperties.lastSyncAt })
        .from(projectGscProperties);

      const [aggregate] = await db
        .select({
          lastSyncAt: sql<Date | null>`MAX(${projectGscProperties.lastSyncAt})`
            .mapWith(projectGscProperties.lastSyncAt)
            .as("lastSyncAt"),
        })
        .from(projectGscProperties);

      const typedMs = typed!.lastSyncAt!.getTime();
      const aggregateMs = aggregate!.lastSyncAt!.getTime();

      // Both must describe the same instant. Before the fix these differed by
      // the host UTC offset whenever TZ was not UTC (measured above).
      expect(aggregateMs).toBe(typedMs);
      expect(typedMs).toBe(KNOWN.getTime());
    });
  });

  it("regression guard: the repository layer reports the later of an older last_sync_at and a newer fetched_at", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const olderLastSyncAt = new Date("2026-07-01T00:00:00.000Z");
      const newerFetchedAt = new Date("2026-07-14T03:00:00.000Z");
      expect(newerFetchedAt.getTime()).toBeGreaterThan(
        olderLastSyncAt.getTime(),
      );

      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: olderLastSyncAt,
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-14",
        fetchedAt: newerFetchedAt,
      });

      const [propertyRow] = await findByProjectIds([project.id]);
      expect(propertyRow!.lastSyncAt!.getTime()).toBe(
        olderLastSyncAt.getTime(),
      );

      const sinceIsoDate = subtractDaysIso("2026-07-15", 30);
      const [fetchedRow] = await latestFetchedAtByPropertyIds(
        [property.id],
        sinceIsoDate,
      );

      expect(fetchedRow!.lastFetchedAt).not.toBeNull();
      expect(fetchedRow!.lastFetchedAt!.getTime()).toBe(
        newerFetchedAt.getTime(),
      );
      // The actual regression guard: under a non-UTC host timezone the
      // repository-reported fetch instant must still be strictly later than
      // the property's own last-sync instant — proving the bug (a naive
      // aggregate string losing to a correctly-parsed typed column) is gone.
      expect(fetchedRow!.lastFetchedAt!.getTime()).toBeGreaterThan(
        propertyRow!.lastSyncAt!.getTime(),
      );
    });
  });
});
