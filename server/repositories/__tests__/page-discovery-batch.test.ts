/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => {
  const selectWhere = vi.fn(async () => []);
  const selectFrom = vi.fn(() => ({ where: selectWhere }));
  const select = vi.fn(() => ({ from: selectFrom }));

  const updateExecute = vi.fn(async () => undefined);
  const updateWhere = vi.fn(() => ({ execute: updateExecute }));
  const updateSet = vi.fn(() => ({ where: updateWhere }));
  const update = vi.fn(() => ({ set: updateSet }));

  const insertReturning = vi.fn(async () => []);
  const insertOnConflictDoUpdate = vi.fn(() => ({
    returning: insertReturning,
  }));
  const insertValues = vi.fn(() => ({
    onConflictDoUpdate: insertOnConflictDoUpdate,
  }));
  const insert = vi.fn(() => ({ values: insertValues }));

  return {
    select,
    selectFrom,
    selectWhere,
    update,
    updateSet,
    updateWhere,
    updateExecute,
    insert,
    insertValues,
    insertOnConflictDoUpdate,
    insertReturning,
  };
});

vi.mock("#server/db", () => ({
  db: {
    select: dbMock.select,
    update: dbMock.update,
    insert: dbMock.insert,
  },
}));

import {
  PAGE_DISCOVERY_BATCH_SIZE,
  findByProjectAndUrls,
  updateLastSeenDateBatch,
  upsertPagesBatch,
} from "#server/repositories/page.repo";

describe("chunked page discovery batch helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("performs no DB queries for empty inputs", async () => {
    expect(await findByProjectAndUrls(1, [])).toEqual([]);
    await updateLastSeenDateBatch(1, [], "2026-07-01");
    expect(await upsertPagesBatch([])).toEqual([]);

    expect(dbMock.select).not.toHaveBeenCalled();
    expect(dbMock.update).not.toHaveBeenCalled();
    expect(dbMock.insert).not.toHaveBeenCalled();
  });

  it("chunks 2,500 URLs/IDs/rows into ceil(2500 / PAGE_DISCOVERY_BATCH_SIZE) queries each", async () => {
    const total = 2_500;
    const expectedChunks = Math.ceil(total / PAGE_DISCOVERY_BATCH_SIZE);
    const urls = Array.from(
      { length: total },
      (_, i) => `https://example.com/p-${i}`,
    );
    const ids = Array.from({ length: total }, (_, i) => i + 1);
    const inserts = urls.map((url) => ({
      projectId: 1,
      url,
      firstSeenDate: "2026-07-01",
      lastSeenDate: "2026-07-01",
    }));

    await findByProjectAndUrls(1, urls);
    await updateLastSeenDateBatch(1, ids, "2026-07-01");
    await upsertPagesBatch(inserts);

    expect(dbMock.select).toHaveBeenCalledTimes(expectedChunks);
    expect(dbMock.update).toHaveBeenCalledTimes(expectedChunks);
    expect(dbMock.updateExecute).toHaveBeenCalledTimes(expectedChunks);
    expect(dbMock.insert).toHaveBeenCalledTimes(expectedChunks);
    expect(dbMock.insertOnConflictDoUpdate).toHaveBeenCalledTimes(
      expectedChunks,
    );
    expect(dbMock.insertReturning).toHaveBeenCalledTimes(expectedChunks);
  });
});
