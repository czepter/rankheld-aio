import type { McpRequestAuth } from "../auth";

type AnnotationTimelineInput = {
  project_cuid: string;
  limit?: number;
  cursor?: string;
  kind?: string;
};

type MeasureBoardInput = {
  project_cuid: string;
  limit?: number;
};

export type McpAnnotationReadRepository = {
  listAnnotationTimelineForUser(input: {
    userId: string;
    projectCuid: string;
    limit: number;
    cursor?: string;
    kind?: string;
  }): Promise<{ annotations: unknown[]; nextCursor: string | null }>;
  listMeasureBoardForUser(input: {
    userId: string;
    projectCuid: string;
    limit: number;
  }): Promise<{ measures: unknown[] }>;
};

function limitOrDefault(
  limit: number | undefined,
  fallback: number,
  max: number,
) {
  if (!limit || !Number.isFinite(limit)) return fallback;
  return Math.min(Math.max(Math.trunc(limit), 1), max);
}

function requireProjectCuid(projectCuid: string | undefined) {
  if (!projectCuid) {
    const error = new Error("project_cuid is required") as Error & {
      statusCode: number;
    };
    error.statusCode = 400;
    throw error;
  }
  return projectCuid;
}

export async function rankheldGetAnnotationTimeline(
  input: AnnotationTimelineInput,
  auth: McpRequestAuth,
  repository: McpAnnotationReadRepository,
) {
  return repository.listAnnotationTimelineForUser({
    userId: auth.userId,
    projectCuid: requireProjectCuid(input.project_cuid),
    limit: limitOrDefault(input.limit, 50, 100),
    cursor: input.cursor,
    kind: input.kind,
  });
}

export async function rankheldGetMeasureBoard(
  input: MeasureBoardInput,
  auth: McpRequestAuth,
  repository: McpAnnotationReadRepository,
) {
  return repository.listMeasureBoardForUser({
    userId: auth.userId,
    projectCuid: requireProjectCuid(input.project_cuid),
    limit: limitOrDefault(input.limit, 100, 200),
  });
}
