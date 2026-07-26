import { handleUserMcpRequest } from "#server/utils/mcp/user/session";

export default defineEventHandler(async (event) => {
  try {
    await handleUserMcpRequest(event);
  } catch (error) {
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
