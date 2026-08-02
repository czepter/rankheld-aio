import {
  handleAdminMcpRequest,
  respondToAdminMcpError,
} from "#server/utils/mcp/admin/session";

export default defineEventHandler(async (event) => {
  try {
    await handleAdminMcpRequest(event);
  } catch (error) {
    respondToAdminMcpError(event, error);
  }
});
