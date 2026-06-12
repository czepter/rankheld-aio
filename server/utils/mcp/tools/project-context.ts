import type { McpRequestAuth } from "../auth";

const MAX_CONTEXT_BYTES = 32 * 1024;
const SECRET_PATTERNS = [
  /api[_-]?key\s*=/i,
  /secret\s*=/i,
  /password\s*=/i,
  /bearer\s+[a-z0-9._~+/-]+/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

type SetProjectContextInput = {
  project_cuid: string;
  context_key: string;
  content: string;
  content_type?: string;
};

export type McpProjectContextRepository = {
  upsertProjectContextForUser(input: {
    userId: string;
    clientId: string;
    projectCuid: string;
    contextKey: string;
    content: string;
    contentType: string;
  }): Promise<unknown>;
};

function toolError(statusCode: number, message: string) {
  const error = new Error(message) as Error & { statusCode: number };
  error.statusCode = statusCode;
  return error;
}

function byteLength(value: string) {
  return new TextEncoder().encode(value).length;
}

function containsSecretLikeContent(content: string) {
  return SECRET_PATTERNS.some((pattern) => pattern.test(content));
}

export async function rankheldSetProjectContext(
  input: SetProjectContextInput,
  auth: McpRequestAuth,
  repository: McpProjectContextRepository,
) {
  if (byteLength(input.content) > MAX_CONTEXT_BYTES) {
    throw toolError(400, "Project context exceeds 32 KB");
  }
  if (containsSecretLikeContent(input.content)) {
    throw toolError(400, "Project context appears to contain a secret");
  }

  const context = await repository.upsertProjectContextForUser({
    userId: auth.userId,
    clientId: auth.clientId,
    projectCuid: input.project_cuid,
    contextKey: input.context_key,
    content: input.content,
    contentType: input.content_type ?? "text/markdown",
  });

  return { context };
}
