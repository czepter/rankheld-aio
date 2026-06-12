import type { McpRequestAuth } from "../auth";

type CreateAnnotationInput = {
  project_cuid: string;
  date: string;
  note: string;
  kind?: "note" | "measure" | "incident" | "experiment";
  status?: "suggested" | "planned" | "in_progress" | "done" | "dismissed";
  priority?: "low" | "medium" | "high" | "critical";
  evidence?: unknown;
  keywords?: string[];
  pages?: string[];
  idempotency_key?: string;
};

export type McpAnnotationWriteRepository = {
  findAnnotationByIdempotencyKey(input: {
    userId: string;
    projectCuid: string;
    idempotencyKey: string;
  }): Promise<unknown | null>;
  createAnnotationForUser(input: {
    userId: string;
    clientId: string;
    projectCuid: string;
    date: string;
    note: string;
    kind: string;
    status?: string;
    priority?: string;
    evidence?: unknown;
    keywords: string[];
    pages: string[];
    idempotencyKey?: string;
  }): Promise<unknown>;
};

function toolError(statusCode: number, message: string) {
  const error = new Error(message) as Error & { statusCode: number };
  error.statusCode = statusCode;
  return error;
}

export async function rankheldCreateAnnotation(
  input: CreateAnnotationInput,
  auth: McpRequestAuth,
  repository: McpAnnotationWriteRepository,
) {
  const kind = input.kind ?? "note";
  if (kind === "measure" && !input.idempotency_key) {
    throw toolError(400, "idempotency_key is required for measures");
  }

  if (input.idempotency_key) {
    const existing = await repository.findAnnotationByIdempotencyKey({
      userId: auth.userId,
      projectCuid: input.project_cuid,
      idempotencyKey: input.idempotency_key,
    });
    if (existing) return { annotation: existing, idempotent: true };
  }

  const annotation = await repository.createAnnotationForUser({
    userId: auth.userId,
    clientId: auth.clientId,
    projectCuid: input.project_cuid,
    date: input.date,
    note: input.note,
    kind,
    status: input.status,
    priority: input.priority,
    evidence: input.evidence,
    keywords: input.keywords ?? [],
    pages: input.pages ?? [],
    idempotencyKey: input.idempotency_key,
  });

  return { annotation, idempotent: false };
}
