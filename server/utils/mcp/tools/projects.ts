import type { McpRequestAuth } from "../auth";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

type ProjectListInput = {
  limit?: number;
  cursor?: string;
};

type ProjectContextInput = {
  project_cuid: string;
};

export type McpProjectSummary = {
  cuid: string;
  name: string;
  rootUrl: string;
  syncStatus: string | null;
};

export type McpProjectContext = McpProjectSummary & {
  gscProperty?: string | null;
  latestSyncAt?: string | null;
  persistedContext?: string | null;
};

export type McpProjectRepository = {
  listProjectsForUser(input: {
    userId: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: McpProjectSummary[]; nextCursor: string | null }>;
  getProjectContextForUser(input: {
    userId: string;
    projectCuid: string;
  }): Promise<McpProjectContext | null>;
};

function clampLimit(value: unknown) {
  return Math.min(
    MAX_LIMIT,
    Math.max(
      1,
      typeof value === "number" && Number.isFinite(value)
        ? value
        : DEFAULT_LIMIT,
    ),
  );
}

function notFound(message: string) {
  const error = new Error(message) as Error & { statusCode: number };
  error.statusCode = 404;
  return error;
}

export async function rankheldListProjects(
  input: ProjectListInput,
  auth: McpRequestAuth,
  repository: McpProjectRepository,
) {
  const result = await repository.listProjectsForUser({
    userId: auth.userId,
    limit: clampLimit(input.limit),
    cursor: input.cursor,
  });

  return {
    projects: result.items,
    nextCursor: result.nextCursor,
  };
}

export async function rankheldGetProjectContext(
  input: ProjectContextInput,
  auth: McpRequestAuth,
  repository: McpProjectRepository,
) {
  const context = await repository.getProjectContextForUser({
    userId: auth.userId,
    projectCuid: input.project_cuid,
  });
  if (!context) throw notFound("Project not found");

  return { project: context };
}
