import { readFileSync } from "node:fs";

import { eq, sql } from "drizzle-orm";
import { beforeEach, expect, it } from "vitest";

import { db } from "#server/db";
import { pages } from "#server/db/schema.postgres";
import { makePage, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

/**
 * Migration 0097 clears what a status check read at a redirect's target and
 * stored on the redirecting URL, for rows 0056 missed: those last checked
 * before `redirect_count` existed, so it is NULL there.
 */
describeIntegration("migration 0097: old redirect page signals", () => {
  const statement = readFileSync(
    new URL(
      "../migrations/postgres/0097_clear_old_redirect_page_signals.sql",
      import.meta.url,
    ),
    "utf8",
  );

  beforeEach(() => withCleanDb(async () => {}));

  it("clears a redirect checked before redirect_count existed and keeps a page that answers itself", async () => {
    const { id: userId } = await makeUser();
    const project = await makeProject({
      userId,
      rootUrl: "https://50mm-freunde.de",
    });
    const targetSignals = {
      title: "Caro & Christian – Hochzeitsfotografie in Jena",
      canonicalUrl: "https://50mm-freunde.de/",
      metaRobots: "index, follow",
      lastStatusCheckAt: new Date("2026-08-01T04:31:00Z"),
    };
    const redirecting = await makePage({
      projectId: project.id,
      url: "https://50mm-freunde.de/heiraten-dornburger-schloesser/",
      statusCode: 301,
      ...targetSignals,
    });
    await db
      .update(pages)
      .set({ wordCount: 640, h1Texts: ["Caro & Christian"] })
      .where(eq(pages.id, redirecting.id));
    const home = await makePage({
      projectId: project.id,
      url: "https://50mm-freunde.de/",
      statusCode: 200,
      ...targetSignals,
    });

    await db.execute(sql.raw(statement));

    const [cleared] = await db
      .select()
      .from(pages)
      .where(eq(pages.id, redirecting.id));
    expect(cleared).toMatchObject({
      statusCode: 301,
      redirectCount: null,
      title: null,
      canonicalUrl: null,
      metaRobots: null,
      wordCount: null,
      h1Texts: null,
    });

    const [kept] = await db.select().from(pages).where(eq(pages.id, home.id));
    expect(kept).toMatchObject({
      title: targetSignals.title,
      canonicalUrl: targetSignals.canonicalUrl,
      metaRobots: targetSignals.metaRobots,
    });
  });
});
