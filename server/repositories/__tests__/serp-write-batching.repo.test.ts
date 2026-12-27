/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

const state = vi.hoisted(() => {
  const selectWhereResult = { value: [] as unknown[] };
  const updateReturningResult = { value: [] as unknown[] };
  const txSelectForResult = { value: [] as unknown[] };

  const selectWhere = vi.fn(async () => selectWhereResult.value);
  const selectFrom = vi.fn(() => ({ where: selectWhere }));
  const select = vi.fn(() => ({ from: selectFrom }));

  const insertOnConflictDoUpdate = vi.fn(async () => undefined);
  const insertValues = vi.fn(() => ({
    onConflictDoUpdate: insertOnConflictDoUpdate,
    then: (resolve: (v: unknown) => void) => resolve(undefined),
  }));
  const insert = vi.fn(() => ({ values: insertValues }));

  const updateReturning = vi.fn(async () => updateReturningResult.value);
  const updateWhere = vi.fn(() => ({ returning: updateReturning }));
  const updateSet = vi.fn(() => ({ where: updateWhere }));
  const update = vi.fn(() => ({ set: updateSet }));

  // Transaction mock for updateFetchFrequencies
  const txSelectFor = vi.fn(async () => txSelectForResult.value);
  const txSelectOrderBy = vi.fn(() => ({ for: txSelectFor }));
  const txSelectWhere = vi.fn(() => ({ orderBy: txSelectOrderBy }));
  const txSelectFrom = vi.fn(() => ({ where: txSelectWhere }));
  const txSelect = vi.fn(() => ({ from: txSelectFrom }));

  const txUpdateWhere = vi.fn(async () => undefined);
  const txUpdateSet = vi.fn(() => ({ where: txUpdateWhere }));
  const txUpdate = vi.fn(() => ({ set: txUpdateSet }));

  const txInsertValues = vi.fn(async () => undefined);
  const txInsert = vi.fn(() => ({ values: txInsertValues }));

  const tx = {
    select: txSelect,
    update: txUpdate,
    insert: txInsert,
  };

  const transaction = vi.fn(
    async <T>(fn: (executor: typeof tx) => Promise<T>) => fn(tx),
  );

  return {
    selectWhereResult,
    updateReturningResult,
    txSelectForResult,
    select,
    selectFrom,
    selectWhere,
    insert,
    insertValues,
    insertOnConflictDoUpdate,
    update,
    updateSet,
    updateWhere,
    updateReturning,
    txSelect,
    txSelectFrom,
    txSelectWhere,
    txSelectOrderBy,
    txSelectFor,
    txUpdate,
    txUpdateSet,
    txUpdateWhere,
    txInsert,
    txInsertValues,
    tx,
    transaction,
  };
});

vi.mock("#server/db", () => ({
  db: {
    select: state.select,
    insert: state.insert,
    update: state.update,
    transaction: state.transaction,
  },
}));

import {
  SEARCH_VOLUME_UPSERT_BATCH_SIZE,
  updateFetchFrequencies,
  upsertSearchVolumes,
  type UpsertSearchVolumeInput,
} from "#server/repositories/serp-keyword.repo";
import { insertMany as insertFrequencyChangesMany } from "#server/repositories/serp-keyword-frequency-change.repo";
import {
  bulkUpdateByProjectAndCuids,
  countByProjectAndCuids,
  listActiveFetchFrequenciesBySerpKeywordIds,
} from "#server/repositories/tracked-keyword.repo";

const dialect = new PgDialect();

function makeVolumeRow(
  keyword: string,
  searchVolume: number | null,
  overrides: Partial<UpsertSearchVolumeInput> = {},
): UpsertSearchVolumeInput {
  return {
    normalizedKeyword: keyword,
    locationCode: 2276,
    languageCode: "de",
    searchVolume,
    cpc: 1.5,
    competitionIndex: 40,
    competition: "MEDIUM",
    lowTopOfPageBid: 0.5,
    highTopOfPageBid: 2.0,
    monthlySearches: [],
    fetchedAt: new Date("2026-12-27T06:00:00Z"),
    ...overrides,
  };
}

describe("serp-keyword.repo batch writes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.selectWhereResult.value = [];
    state.updateReturningResult.value = [];
    state.txSelectForResult.value = [];
  });

  describe("upsertSearchVolumes", () => {
    it("short-circuits empty input with 0 DB queries", async () => {
      await upsertSearchVolumes([]);
      expect(state.insert).not.toHaveBeenCalled();
    });

    it("chunks 1,000 rows into 2 queries of 500 using excluded.* conflict updates", async () => {
      const rows = Array.from({ length: 1_000 }, (_, i) =>
        makeVolumeRow(`kw-${i}`, i + 10),
      );

      await upsertSearchVolumes(rows);

      expect(SEARCH_VOLUME_UPSERT_BATCH_SIZE).toBe(500);
      expect(state.insert).toHaveBeenCalledTimes(2);
      expect(state.insertValues).toHaveBeenCalledTimes(2);
      expect(state.insertValues.mock.calls[0]![0]).toHaveLength(500);
      expect(state.insertValues.mock.calls[1]![0]).toHaveLength(500);
      expect(state.insertOnConflictDoUpdate).toHaveBeenCalledTimes(2);

      const conflictArg = state.insertOnConflictDoUpdate.mock.calls[0]![0] as {
        set: Record<string, SQL>;
      };
      expect(dialect.sqlToQuery(conflictArg.set.searchVolume!).sql).toBe(
        "excluded.search_volume",
      );
      expect(dialect.sqlToQuery(conflictArg.set.fetchedAt!).sql).toBe(
        "excluded.fetched_at",
      );
    });

    it("deduplicates duplicate normalized keys (last-write-wins) before chunking to avoid Postgres 21000", async () => {
      const rows = [
        makeVolumeRow("seo tool", 100),
        makeVolumeRow("rank tracker", 200),
        makeVolumeRow("seo tool", 999),
        makeVolumeRow("seo tool", 500, { locationCode: 2840 }),
      ];

      await upsertSearchVolumes(rows);

      expect(state.insert).toHaveBeenCalledTimes(1);
      const inserted = state.insertValues.mock
        .calls[0]![0] as UpsertSearchVolumeInput[];
      expect(inserted).toHaveLength(3);
      expect(inserted).toEqual([
        expect.objectContaining({
          normalizedKeyword: "seo tool",
          locationCode: 2276,
          searchVolume: 999,
        }),
        expect.objectContaining({
          normalizedKeyword: "rank tracker",
          locationCode: 2276,
          searchVolume: 200,
        }),
        expect.objectContaining({
          normalizedKeyword: "seo tool",
          locationCode: 2840,
          searchVolume: 500,
        }),
      ]);
    });
  });

  describe("updateFetchFrequencies", () => {
    it("short-circuits empty map without opening a transaction", async () => {
      await updateFetchFrequencies(new Map());
      expect(state.transaction).not.toHaveBeenCalled();
    });

    it("locks in ascending id order (ORDER BY id ASC FOR NO KEY UPDATE), groups <= 3 updates, and batch-inserts frequency changes in 1 transaction", async () => {
      state.txSelectForResult.value = [
        { id: 1, fetchFrequency: "low" }, // -> high (changed)
        { id: 2, fetchFrequency: "medium" }, // -> medium (unchanged)
        { id: 3, fetchFrequency: "high" }, // -> low (changed)
        { id: 4, fetchFrequency: "low" }, // -> high (changed)
        { id: 5, fetchFrequency: "high" }, // -> medium (changed)
      ];

      // Intentionally unsorted input map to verify ascending sort.
      const updates = new Map<number, "low" | "medium" | "high">([
        [5, "medium"],
        [1, "high"],
        [4, "high"],
        [2, "medium"],
        [3, "low"],
      ]);

      await updateFetchFrequencies(updates);

      expect(state.transaction).toHaveBeenCalledTimes(1);
      expect(state.txSelect).toHaveBeenCalledTimes(1);

      const whereSql = dialect.sqlToQuery(
        state.txSelectWhere.mock.calls[0]![0] as SQL,
      );
      expect(whereSql.params).toEqual([1, 2, 3, 4, 5]);

      const orderSql = dialect.sqlToQuery(
        state.txSelectOrderBy.mock.calls[0]![0] as SQL,
      );
      expect(orderSql.sql).toContain("asc");
      expect(state.txSelectFor).toHaveBeenCalledWith("no key update");

      // 3 distinct target frequencies among the 4 changed units: high ([1, 4]), low ([3]), medium ([5])
      expect(state.txUpdate).toHaveBeenCalledTimes(3);
      expect(state.txUpdateSet.mock.calls.map((c) => c[0])).toEqual([
        { fetchFrequency: "high" },
        { fetchFrequency: "low" },
        { fetchFrequency: "medium" },
      ]);
      expect(
        state.txUpdateWhere.mock.calls.map(
          (c) => dialect.sqlToQuery(c[0] as SQL).params,
        ),
      ).toEqual([[1, 4], [3], [5]]);

      // Single batch INSERT into serp_keyword_frequency_changes for all 4 changed units.
      expect(state.txInsert).toHaveBeenCalledTimes(1);
      const changeRows = state.txInsertValues.mock.calls[0]![0] as Array<{
        serpKeywordId: number;
        previousFrequency: string;
        fetchFrequency: string;
        changedAt: SQL;
      }>;
      expect(changeRows).toHaveLength(4);
      expect(changeRows.map(({ changedAt: _, ...rest }) => rest)).toEqual([
        { serpKeywordId: 1, previousFrequency: "low", fetchFrequency: "high" },
        { serpKeywordId: 3, previousFrequency: "high", fetchFrequency: "low" },
        { serpKeywordId: 4, previousFrequency: "low", fetchFrequency: "high" },
        {
          serpKeywordId: 5,
          previousFrequency: "high",
          fetchFrequency: "medium",
        },
      ]);
      expect(dialect.sqlToQuery(changeRows[0]!.changedAt).sql).toBe(
        "clock_timestamp()",
      );
    });

    it("issues 0 updates and 0 log inserts when no unit's frequency changed", async () => {
      state.txSelectForResult.value = [
        { id: 10, fetchFrequency: "medium" },
        { id: 20, fetchFrequency: "high" },
      ];

      await updateFetchFrequencies(
        new Map([
          [10, "medium"],
          [20, "high"],
        ]),
      );

      expect(state.transaction).toHaveBeenCalledTimes(1);
      expect(state.txUpdate).not.toHaveBeenCalled();
      expect(state.txInsert).not.toHaveBeenCalled();
    });
  });
});

describe("serp-keyword-frequency-change.repo.insertMany", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("short-circuits empty input with 0 queries", async () => {
    await insertFrequencyChangesMany([]);
    expect(state.insert).not.toHaveBeenCalled();
  });

  it("inserts all changes in one statement stamped with clock_timestamp()", async () => {
    await insertFrequencyChangesMany([
      { serpKeywordId: 1, previousFrequency: "low", fetchFrequency: "high" },
      { serpKeywordId: 2, previousFrequency: "high", fetchFrequency: "medium" },
    ]);

    expect(state.insert).toHaveBeenCalledTimes(1);
    const values = state.insertValues.mock.calls[0]![0] as Array<{
      changedAt: SQL;
    }>;
    expect(values).toHaveLength(2);
    for (const row of values) {
      expect(dialect.sqlToQuery(row.changedAt).sql).toBe("clock_timestamp()");
    }
  });
});

describe("tracked-keyword.repo batch helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.selectWhereResult.value = [];
    state.updateReturningResult.value = [];
  });

  it("short-circuits empty inputs with 0 DB queries", async () => {
    expect(await listActiveFetchFrequenciesBySerpKeywordIds([])).toEqual([]);
    expect(await countByProjectAndCuids(1, [])).toBe(0);
    expect(await bulkUpdateByProjectAndCuids(1, [], { active: true })).toEqual(
      [],
    );
    expect(await bulkUpdateByProjectAndCuids(1, ["kw-1"], {})).toEqual([]);

    expect(state.select).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
  });

  it("applies withActivatedAt SQL CASE expression when bulk-activating", async () => {
    state.updateReturningResult.value = [
      { id: 101, serpKeywordId: 11 },
      { id: 102, serpKeywordId: 12 },
    ];

    const updated = await bulkUpdateByProjectAndCuids(7, ["kw-1", "kw-2"], {
      active: true,
    });

    expect(updated).toEqual([
      { id: 101, serpKeywordId: 11 },
      { id: 102, serpKeywordId: 12 },
    ]);
    expect(state.update).toHaveBeenCalledTimes(1);
    const setArg = state.updateSet.mock.calls[0]![0] as {
      active: boolean;
      activatedAt?: SQL;
    };
    expect(setArg.active).toBe(true);
    expect(setArg.activatedAt).toBeDefined();
    expect(dialect.sqlToQuery(setArg.activatedAt!).sql).toContain("CASE WHEN");
    expect(dialect.sqlToQuery(setArg.activatedAt!).sql).toContain("now()");
  });

  it("does not stamp activatedAt when pausing or updating groupId", async () => {
    state.updateReturningResult.value = [{ id: 101, serpKeywordId: 11 }];

    await bulkUpdateByProjectAndCuids(7, ["kw-1"], { active: false });

    const setArg = state.updateSet.mock.calls[0]![0] as Record<string, unknown>;
    expect(setArg).toEqual({ active: false });
    expect("activatedAt" in setArg).toBe(false);
  });

  it("counts owned cuids in one SELECT via countByProjectAndCuids", async () => {
    state.selectWhereResult.value = [{ total: 3 }];

    const total = await countByProjectAndCuids(7, ["kw-1", "kw-2", "kw-3"]);

    expect(total).toBe(3);
    expect(state.select).toHaveBeenCalledTimes(1);
  });
});
