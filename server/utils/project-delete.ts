import { db } from "#server/db";
import {
  gscConnections,
  projectGscProperties,
  projects,
} from "#server/db/schema.postgres";
import { and, eq, inArray } from "drizzle-orm";

type ProjectDeleteTransaction = Pick<typeof db, "delete" | "select">;

type ProjectDeleteDatabase = {
  transaction<T>(
    callback: (transaction: ProjectDeleteTransaction) => Promise<T>,
  ): Promise<T>;
};

type DeleteProjectForUserArgs = {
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
