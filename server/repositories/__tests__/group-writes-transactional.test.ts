import { describe, expect, it, vi } from "vitest";

import * as keywordGroupRepo from "#server/repositories/keyword-group.repo";
import * as pageGroupRepo from "#server/repositories/page-group.repo";
import * as trackedKeywordGroupRepo from "#server/repositories/tracked-keyword-group.repo";

/**
 * Spec 6.3 finding 7.
 *
 * The create and update paths for all three group kinds used to be loose
 * sequences of independent statements. Create was the mild case — a crash
 * between the two writes leaves a brand-new group with no rules, which the
 * user can see and delete. Update was the one that lost data: UPDATE name,
 * DELETE every rule, INSERT the new set. A failure between the DELETE and the
 * INSERT does not produce a half-created group; it strips an EXISTING,
 * working group of every rule, so it silently stops matching anything and
 * nothing on screen says why.
 *
 * These assertions are about the transaction boundary, not about SQL, which
 * is why they can run without a live Postgres: every write of a pair has to
 * be issued on the handle `transaction()` hands out. If any one of them goes
 * to the module-level `db` instead, it is outside the unit and the rollback
 * does not cover it — which is exactly the shape of the original defect.
 *
 * The rollback itself needs a real database and is pinned in
 * server/repositories/__tests__/tracked-keyword-group.repo.itest.ts.
 */

type Statement = "insert" | "update" | "delete";

function createFakeDatabase() {
  const statements: Statement[] = [];
  let openTransactions = 0;

  const builder = {
    values: () => builder,
    set: () => builder,
    where: () => builder,
    returning: () => builder,
    onConflictDoNothing: () => builder,
    // Every write in this file goes through `.execute()`, so the id the
    // callers destructure has to come back from here.
    execute: async () => [{ id: 42, cuid: "group-cuid", name: "Shoes" }],
  };

  const record = (statement: Statement) => () => {
    statements.push(statement);
    return builder;
  };

  const tx = {
    insert: vi.fn(record("insert")),
    update: vi.fn(record("update")),
    delete: vi.fn(record("delete")),
  };

  const database = {
    transaction: async <T>(callback: (handle: typeof tx) => Promise<T>) => {
      openTransactions += 1;
      return callback(tx);
    },
  };

  return {
    database,
    statements,
    tx,
    transactionCount: () => openTransactions,
  };
}

const RULE = { mode: "contains", term: "shoe", normalizedTerm: "shoe" };
const NOW = new Date("2026-07-29T00:00:00.000Z");

const CASES = [
  {
    kind: "keyword group",
    create: (fake: ReturnType<typeof createFakeDatabase>) =>
      keywordGroupRepo.insertGroupWithRules(
        { projectId: 1, name: "Shoes", updatedAt: NOW },
        [{ ...RULE, updatedAt: NOW }],
        fake.database,
      ),
    update: (fake: ReturnType<typeof createFakeDatabase>) =>
      keywordGroupRepo.renameGroupAndReplaceRules(
        42,
        "Boots",
        NOW,
        [{ ...RULE, updatedAt: NOW }],
        fake.database,
      ),
    updateWithoutRules: (fake: ReturnType<typeof createFakeDatabase>) =>
      keywordGroupRepo.renameGroupAndReplaceRules(
        42,
        "Boots",
        NOW,
        [],
        fake.database,
      ),
  },
  {
    kind: "page group",
    create: (fake: ReturnType<typeof createFakeDatabase>) =>
      pageGroupRepo.insertGroupWithRules(
        { projectId: 1, name: "Shoes", updatedAt: NOW },
        [{ ...RULE, field: "url", updatedAt: NOW }],
        fake.database,
      ),
    update: (fake: ReturnType<typeof createFakeDatabase>) =>
      pageGroupRepo.renameGroupAndReplaceRules(
        42,
        "Boots",
        NOW,
        [{ ...RULE, field: "url", updatedAt: NOW }],
        fake.database,
      ),
    updateWithoutRules: (fake: ReturnType<typeof createFakeDatabase>) =>
      pageGroupRepo.renameGroupAndReplaceRules(
        42,
        "Boots",
        NOW,
        [],
        fake.database,
      ),
  },
  {
    kind: "tracked keyword group",
    create: (fake: ReturnType<typeof createFakeDatabase>) =>
      trackedKeywordGroupRepo.insertGroupWithRules(
        { projectId: 1, name: "Shoes" },
        [RULE],
        fake.database,
      ),
    update: (fake: ReturnType<typeof createFakeDatabase>) =>
      trackedKeywordGroupRepo.renameGroupAndReplaceRules(
        42,
        "Boots",
        [RULE],
        fake.database,
      ),
    updateWithoutRules: (fake: ReturnType<typeof createFakeDatabase>) =>
      trackedKeywordGroupRepo.renameGroupAndReplaceRules(
        42,
        "Boots",
        [],
        fake.database,
      ),
  },
] as const;

describe.each(CASES)("$kind writes are one transaction", (testCase) => {
  it("writes the group and its rules inside a single transaction", async () => {
    const fake = createFakeDatabase();

    await testCase.create(fake);

    expect(fake.transactionCount()).toBe(1);
    expect(fake.statements).toEqual(["insert", "insert"]);
    expect(fake.tx.insert).toHaveBeenCalledTimes(2);
  });

  it("replaces the rule set inside a single transaction, in rename/delete/insert order", async () => {
    const fake = createFakeDatabase();

    await testCase.update(fake);

    expect(fake.transactionCount()).toBe(1);
    // The order matters beyond tidiness: the rename runs first so a duplicate
    // name aborts the unit before anything else in it has run.
    expect(fake.statements).toEqual(["update", "delete", "insert"]);
  });

  it("still deletes inside the transaction when the new rule set is empty", async () => {
    // An empty rule set is rejected by the service layer, so this is a
    // defence-in-depth case: the DELETE must not escape the unit just because
    // there is no INSERT left to pair it with.
    const fake = createFakeDatabase();

    await testCase.updateWithoutRules(fake);

    expect(fake.transactionCount()).toBe(1);
    expect(fake.statements).toEqual(["update", "delete"]);
    expect(fake.tx.delete).toHaveBeenCalledTimes(1);
  });
});
