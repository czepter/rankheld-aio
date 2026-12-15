import { readFileSync } from "node:fs";

import { eq, sql } from "drizzle-orm";
import { beforeEach, expect, it } from "vitest";

import { db } from "#server/db";
import { auditSchedules } from "#server/db/schema.postgres";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import type { AuditOptions } from "~~/shared/types/audit";

/**
 * Migration 0099 turns Lighthouse on in the schedules that stored the old
 * default, "off", which nobody had chosen.
 */
describeIntegration("migration 0099: schedules measure with Lighthouse", () => {
  const statement = readFileSync(
    new URL(
      "../migrations/postgres/0099_audit_schedules_lighthouse_auto.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const options = (lighthouse: AuditOptions["lighthouse"]): AuditOptions => ({
    startUrl: "https://example.com/",
    maxPages: 120,
    lighthouse,
    renderJavascript: false,
    excludePaths: ["/tag/*"],
  });

  beforeEach(() => withCleanDb(async () => {}));

  it("sets 'off' and a missing key to 'auto' and leaves the rest of the options alone", async () => {
    const { id: userId } = await makeUser();
    const ids: number[] = [];
    for (const stored of [options("off"), options("auto")]) {
      const project = await makeProject({
        userId,
        rootUrl: "https://example.com",
      });
      ids.push(project.id);
      await db.insert(auditSchedules).values({
        projectId: project.id,
        frequency: "weekly",
        options: stored,
        nextRunAt: new Date("2026-12-20T03:00:00Z"),
      });
    }
    const bare = await makeProject({ userId, rootUrl: "https://example.com" });
    ids.push(bare.id);
    await db.execute(sql`
      insert into audit_schedules (project_id, frequency, options, next_run_at)
      values (${bare.id}, 'weekly', '{"maxPages": 50}'::jsonb, now())
    `);

    await db.execute(sql.raw(statement));

    const read = async (id: number) =>
      (
        await db
          .select()
          .from(auditSchedules)
          .where(eq(auditSchedules.projectId, id))
      )[0]!.options;
    expect(await read(ids[0]!)).toEqual(options("auto"));
    expect(await read(ids[1]!)).toEqual(options("auto"));
    expect(await read(ids[2]!)).toEqual({ maxPages: 50, lighthouse: "auto" });
  });
});
