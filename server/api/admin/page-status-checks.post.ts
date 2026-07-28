import { runAdminPageStatusChecks } from "#server/services/admin/page-status-checks";
import { requireAdmin } from "~~/server/utils/require-admin";

type PageStatusCheckCommandBody = {
  projectCuid?: string;
};

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const body =
    ((await readBody(event).catch(() => ({}))) as PageStatusCheckCommandBody) ??
    {};
  const projectCuid =
    typeof body.projectCuid === "string" && body.projectCuid.trim().length > 0
      ? body.projectCuid.trim()
      : null;

  return runAdminPageStatusChecks(projectCuid);
});
