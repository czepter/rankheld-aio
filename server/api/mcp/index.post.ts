import { handleMcpRouteError } from "#server/utils/mcp/error-boundary";
import { handleUserMcpRequest } from "#server/utils/mcp/user/session";

export default defineEventHandler(async (event) => {
  try {
    await handleUserMcpRequest(event);
  } catch (error) {
    handleMcpRouteError(event, error);
  }
});
