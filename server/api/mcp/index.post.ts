import { toSafeMcpServiceError } from "#server/utils/mcp/error-boundary";
import { handleUserMcpRequest } from "#server/utils/mcp/user/session";

export default defineEventHandler(async (event) => {
  try {
    await handleUserMcpRequest(event);
  } catch (error) {
    // A `ServiceError` escaping this far (e.g. from a resource read, which
    // runs outside the tool-call dispatch's own error handling) must not
    // hand its `.message` to the client — services write that message for
    // server-side callers, not for external exposure. Translate it through
    // the shared boundary first; this is an `instanceof` check, not duck
    // typing on `.statusCode`, so nothing can spoof its way past it.
    const safe = toSafeMcpServiceError(error);
    if (safe) {
      throw createError({ statusCode: safe.statusCode, message: safe.message });
    }

    // Anything else keeps today's behavior: these are curated, already-safe
    // error shapes from the auth/oauth layer (e.g. 401 with a
    // WWW-Authenticate header), not arbitrary internal detail.
    const typed = error as Error & {
      statusCode?: number;
      headers?: Record<string, string>;
    };
    for (const [key, value] of Object.entries(typed.headers ?? {})) {
      setHeader(event, key, value);
    }
    throw createError({
      statusCode: typed.statusCode ?? 500,
      message: typed.message,
    });
  }
});
