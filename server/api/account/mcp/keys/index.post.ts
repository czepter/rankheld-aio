import { z } from "zod";

import { createApiKey } from "#server/services/mcp/api-keys";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import type { McpApiKeyCreateResponse } from "~~/shared/utils/mcp-api-keys";

const bodySchema = z.strictObject({
  name: z.string(),
  scopes: z.array(z.string()).max(20),
  projects: z.union([z.literal("all"), z.array(z.string().min(1)).max(500)]),
  expiresInDays: z.number().optional(),
});

export default defineEventHandler(
  async (event): Promise<McpApiKeyCreateResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const body = bodySchema.safeParse(await readBody(event));
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid request body",
        data: { code: "invalid_body" },
      });
    }

    try {
      const created = await createApiKey(session.user.id, body.data);
      // The one response that carries the secret.
      setResponseHeader(event, "Cache-Control", "no-store");
      setResponseStatus(event, 201);
      return created;
    } catch (error) {
      handleServiceError(error);
    }
  },
);
