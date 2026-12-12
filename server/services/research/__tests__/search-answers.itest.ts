import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  providerResponseCache,
  researchSearchAnswers,
  researchSearches,
} from "#server/db/schema.postgres";
import * as answerRepo from "#server/repositories/research-search-answer.repo";
import { asSystem } from "#server/services/context";
import { runDailyMaintenance } from "#server/services/provider/maintenance";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { refusingAnswerLinks } from "#server/test/refuse-answer-links";

const history = await import("../history");
const answers = await import("../search-answers");

const HOUR = 3_600_000;

async function setup() {
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  return { owner, project };
}

/** One stored answer of a project; `expired` puts its end into the past. */
async function answer(
  projectId: number | null,
  cacheKey: string,
  { expired = false } = {},
) {
  await db.insert(providerResponseCache).values({
    projectId,
    cacheKey,
    provider: "dataforseo",
    endpoint: "/v3/test",
    feature: "keyword_research",
    params: {},
    payload: {},
    costUsd: 0.01,
    fetchedAt: new Date(Date.now() - 48 * HOUR),
    expiresAt: new Date(Date.now() + (expired ? -24 : 24) * HOUR),
  });
}

async function record(
  projectId: number,
  label: string,
  answerKeys: (string | null)[],
) {
  return history.recordSearch({
    projectId,
    actor: asSystem("test"),
    kind: "keyword_ideas",
    params: { label },
    label,
    answerKeys,
  });
}

async function keys(): Promise<string[]> {
  const rows = await db
    .select({ key: providerResponseCache.cacheKey })
    .from(providerResponseCache)
    .orderBy(providerResponseCache.cacheKey);
  return rows.map((row) => row.key);
}

async function linkedKeys(searchId: number): Promise<string[]> {
  const rows = await db
    .select({ key: providerResponseCache.cacheKey })
    .from(researchSearchAnswers)
    .innerJoin(
      providerResponseCache,
      eq(providerResponseCache.id, researchSearchAnswers.cacheId),
    )
    .where(eq(researchSearchAnswers.searchId, searchId))
    .orderBy(providerResponseCache.cacheKey);
  return rows.map((row) => row.key);
}

describeIntegration("answers kept by a search", () => {
  it("links the answers of a recorded search once, also when it runs again", async () => {
    await withCleanDb(async () => {
      const { project } = await setup();
      await answer(project.id, "a");
      await answer(project.id, "b");

      const row = await record(project.id, "one", ["a", "b", "a", null]);
      await record(project.id, "one", ["a"]);

      expect(await linkedKeys(row.id)).toEqual(["a", "b"]);
    });
  });

  it("never links another project's answer or an account-level one", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const other = await makeProject({ userId: owner.id });
      await answer(other.id, "theirs");
      await answer(null, "account");
      await answer(project.id, "mine");

      const row = await record(project.id, "one", [
        "theirs",
        "account",
        "mine",
      ]);

      expect(await linkedKeys(row.id)).toEqual(["mine"]);
      // And linking a search under the wrong project does nothing at all.
      await answers.linkSearchAnswers(other.id, row.id, ["theirs"]);
      expect(await linkedKeys(row.id)).toEqual(["mine"]);
    });
  });

  it("keeps the newest 60 links of a search; the oldest go first", async () => {
    await withCleanDb(async () => {
      const { project } = await setup();
      expect(answers.MAX_ANSWERS_PER_SEARCH).toBe(60);
      const names = Array.from(
        { length: 62 },
        (_, i) => `k${String(i).padStart(2, "0")}`,
      );
      for (const name of names) await answer(project.id, name);

      let id = 0;
      for (const name of names) {
        id = (await record(project.id, "one", [name])).id;
        // Each link is written at its own moment.
        await db.execute(
          sql`update research_search_answers set linked_at = linked_at - interval '1 second'`,
        );
      }

      expect(await linkedKeys(id)).toEqual(names.slice(2));
    });
  });

  it("does not fail the record when a link cannot be written", async () => {
    await withCleanDb(async () => {
      const { project } = await setup();
      await answer(project.id, "a");
      const row = await record(project.id, "one", []);

      await refusingAnswerLinks(async () => {
        // The search and the answer exist, so the insert is reached and fails.
        await expect(
          answerRepo.link(project.id, row.id, ["a"]),
        ).rejects.toThrow();
        await expect(
          answers.linkSearchAnswers(project.id, row.id, ["a"]),
        ).resolves.toBeUndefined();
        await expect(record(project.id, "one", ["a"])).resolves.toMatchObject({
          id: row.id,
        });
      });

      expect(await linkedKeys(row.id)).toEqual([]);
    });
  });

  it("daily maintenance deletes expired answers without a link and keeps linked ones", async () => {
    await withCleanDb(async () => {
      const { project } = await setup();
      await answer(project.id, "linked", { expired: true });
      await answer(project.id, "loose", { expired: true });
      await answer(project.id, "fresh");
      await record(project.id, "one", ["linked"]);

      const summary = await runDailyMaintenance(new Date());

      expect(summary.expiredCacheRows).toBe(1);
      expect(await keys()).toEqual(["fresh", "linked"]);
    });
  });

  it("deletes a kept answer after the search was removed", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await answer(project.id, "linked", { expired: true });
      const row = await record(project.id, "one", ["linked"]);

      await history.removeSearch(owner.id, project.cuid, row.cuid);
      await runDailyMaintenance(new Date());

      expect(await keys()).toEqual([]);
    });
  });

  it("deletes a kept answer after the search was trimmed from the history", async () => {
    await withCleanDb(async () => {
      const { project } = await setup();
      await answer(project.id, "oldest", { expired: true });
      await record(project.id, "first", ["oldest"]);
      for (let i = 1; i <= history.RESEARCH_HISTORY_LIMIT; i += 1) {
        await record(project.id, `search ${i}`, []);
      }
      expect(await db.select().from(researchSearches)).toHaveLength(
        history.RESEARCH_HISTORY_LIMIT,
      );

      await runDailyMaintenance(new Date());

      expect(await keys()).toEqual([]);
    });
  });

  it("keeps an answer two searches share until both are gone", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await answer(project.id, "shared", { expired: true });
      const first = await record(project.id, "one", ["shared"]);
      const second = await record(project.id, "two", ["shared"]);

      await history.removeSearch(owner.id, project.cuid, first.cuid);
      await runDailyMaintenance(new Date());
      expect(await keys()).toEqual(["shared"]);

      await history.removeSearch(owner.id, project.cuid, second.cuid);
      await runDailyMaintenance(new Date());
      expect(await keys()).toEqual([]);
    });
  });

  it("says in the history whether an entry can still be shown", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await answer(project.id, "linked", { expired: true });
      await record(project.id, "with", ["linked"]);
      await record(project.id, "without", []);

      const list = await history.listSearches(
        owner.id,
        project.cuid,
        "keyword_ideas",
      );

      expect(list.map((s) => [s.label, s.viewable])).toEqual([
        ["without", false],
        ["with", true],
      ]);
    });
  });
});
