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

export type McpProjectListItem = McpProjectSummary & {
  /** The caller's role in the project. */
  role: "owner" | "editor" | "viewer";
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
    cursor: number | null;
    projectCuids?: readonly string[] | null;
  }): Promise<{ items: McpProjectListItem[]; nextCursor: string | null }>;
  getProjectContextForUser(input: {
    userId: string;
    projectCuid: string;
  }): Promise<McpProjectContext | null>;
};

/**
 * A non-finite or missing cursor means "start from the beginning" — the same
 * treatment the sync-events cursor gets. Without this, a client-supplied
 * `cursor: "abc"` becomes `NaN`, which reaches Postgres as `gt(id, NaN)` and
 * 500s with "invalid input syntax for type bigint".
 */
function parseCursor(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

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
    cursor: parseCursor(input.cursor),
    projectCuids: auth.projectCuids,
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
