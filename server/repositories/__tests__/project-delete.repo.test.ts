import { beforeEach, describe, expect, it, vi } from "vitest";
import { gscConnections, projects } from "#server/db/schema.postgres";

type SelectRows = Array<Record<string, unknown>>;
type DeleteRows = Array<Record<string, unknown>>;

const mocks = vi.hoisted(() => ({
  db: {
    transaction: vi.fn(),
  },
}));

vi.mock("#server/db", () => ({
  db: mocks.db,
}));

function createBuilder<T>(rows: T, log: string[], label: string) {
  const builder = {
    from: vi.fn(() => builder),
    where: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    returning: vi.fn(() => builder),
    execute: vi.fn(async () => {
      log.push(label);
      return rows;
    }),
  };

  return builder;
}

function createDatabase(options: {
  selectResults: SelectRows[];
  deleteResults?: DeleteRows[];
}) {
  const log: string[] = [];
  const deleteTables: unknown[] = [];
  const selectResults = [...options.selectResults];
  const deleteResults = [...(options.deleteResults ?? [])];

  const tx = {
    select: vi.fn(() =>
      createBuilder(selectResults.shift() ?? [], log, "select"),
    ),
    delete: vi.fn((table: unknown) => {
      deleteTables.push(table);
      return createBuilder(deleteResults.shift() ?? [], log, "delete");
    }),
  };

  const database = {
    transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
    ),
  };

  return { database, deleteTables, log, tx };
}

describe("deleteProjectForUser (project-delete.repo)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deletes an owned project and removes orphaned GSC connections", async () => {
    const { deleteProjectForUser } = await import("../project-delete.repo");
    const { database, deleteTables, log } = createDatabase({
      selectResults: [
        [{ id: 42 }],
        [
          { gscConnectionId: 10 },
          { gscConnectionId: 10 },
          { gscConnectionId: null },
        ],
        [],
      ],
      deleteResults: [[{ id: 42 }], [{ id: 10 }]],
    });

    const result = await deleteProjectForUser(
      {
        projectCuid: "project-cuid",
        userId: "user-id",
      },
      database,
    );

    expect(result).toEqual({ deleted: true, deletedConnections: 1 });
    expect(deleteTables).toEqual([projects, gscConnections]);
    expect(log).toEqual(["select", "select", "delete", "select", "delete"]);
  });

  it("retains collected GSC connections that are still referenced", async () => {
    const { deleteProjectForUser } = await import("../project-delete.repo");
    const { database, deleteTables } = createDatabase({
      selectResults: [
        [{ id: 42 }],
        [{ gscConnectionId: 10 }],
        [{ gscConnectionId: 10 }],
      ],
      deleteResults: [[{ id: 42 }]],
    });

    const result = await deleteProjectForUser(
      {
        projectCuid: "project-cuid",
        userId: "user-id",
      },
      database,
    );

    expect(result).toEqual({ deleted: true, deletedConnections: 0 });
    expect(deleteTables).toEqual([projects]);
  });

  it("returns a 404-shaped error when no owned project matches", async () => {
    const { deleteProjectForUser } = await import("../project-delete.repo");
    const { database, tx } = createDatabase({
      selectResults: [[]],
    });

    await expect(
      deleteProjectForUser(
        {
          projectCuid: "project-cuid",
          userId: "user-id",
        },
        database,
      ),
    ).rejects.toMatchObject({
      message: "Project not found",
      statusCode: 404,
    });
    expect(tx.delete).not.toHaveBeenCalled();
  });
});
