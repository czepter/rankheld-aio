import { and, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscConnections,
  projectGscProperties,
  projects,
} from "#server/db/schema.postgres";

/**
 * Relocated from server/utils/project-delete.ts. The whole cascade — resolve
 * the owned project, collect its linked GSC connections, delete the project,
 * then delete any of those connections that are now orphaned (no remaining
 * `projectGscProperties` row references them) — stays a single repository
 * function rather than being split across repo + service: it is one
 * transactional unit (`database.transaction(...)`), and splitting the id
 * lookup out of the transaction would drop the consistency guarantee between
 * "the project still exists" and "the delete succeeds". Explicit ordered
 * deletes, not FK cascades: `projects` has no `ON DELETE CASCADE` to
 * `projectGscProperties`/`gscConnections` (a GSC connection can be shared by
 * more than one project, so cascading would risk deleting a connection a
 * sibling project still needs — hence the orphan check).
 *
 * The `database` parameter (defaulting to the real `db`) is a transaction
 * injection seam kept from the original for unit-testability without a live
 * Postgres connection — see server/repositories/__tests__/project-delete.repo.test.ts.
 */
export type ProjectDeleteTransaction = Pick<typeof db, "delete" | "select">;

export type ProjectDeleteDatabase = {
  transaction<T>(
    callback: (transaction: ProjectDeleteTransaction) => Promise<T>,
  ): Promise<T>;
};

export type DeleteProjectForUserArgs = {
  projectCuid: string;
  userId: string;
};

function createHttpError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

function uniqueConnectionIds(rows: Array<{ gscConnectionId: number | null }>) {
  return [
    ...new Set(
      rows
        .map((row) => row.gscConnectionId)
        .filter((id): id is number => typeof id === "number"),
    ),
  ];
}

export async function deleteProjectForUser(
  args: DeleteProjectForUserArgs,
  database: ProjectDeleteDatabase = db as ProjectDeleteDatabase,
) {
  return database.transaction(async (tx) => {
    const projectRows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.cuid, args.projectCuid),
          eq(projects.userId, args.userId),
        ),
      )
      .limit(1)
      .execute();
    const project = projectRows[0];

    if (!project) {
      throw createHttpError(404, "Project not found");
    }

    const linkedConnectionRows = await tx
      .select({ gscConnectionId: projectGscProperties.gscConnectionId })
      .from(projectGscProperties)
      .where(eq(projectGscProperties.projectId, project.id))
      .execute();
    const connectionIds = uniqueConnectionIds(linkedConnectionRows);

    await tx
      .delete(projects)
      .where(and(eq(projects.id, project.id), eq(projects.userId, args.userId)))
      .execute();

    if (connectionIds.length === 0) {
      return { deleted: true, deletedConnections: 0 };
    }

    const remainingConnectionRows = await tx
      .select({ gscConnectionId: projectGscProperties.gscConnectionId })
      .from(projectGscProperties)
      .where(inArray(projectGscProperties.gscConnectionId, connectionIds))
      .execute();
    const referencedConnectionIds = new Set(
      uniqueConnectionIds(remainingConnectionRows),
    );
    const orphanedConnectionIds = connectionIds.filter(
      (id) => !referencedConnectionIds.has(id),
    );

    if (orphanedConnectionIds.length === 0) {
      return { deleted: true, deletedConnections: 0 };
    }

    const deletedConnections = await tx
      .delete(gscConnections)
      .where(
        and(
          inArray(gscConnections.id, orphanedConnectionIds),
          eq(gscConnections.userId, args.userId),
        ),
      )
      .returning()
      .execute();

    return {
      deleted: true,
      deletedConnections: deletedConnections.length,
    };
  });
}
