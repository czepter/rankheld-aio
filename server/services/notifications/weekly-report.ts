import * as projectRepo from "#server/repositories/project.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";

import { projectMailsAllowed } from "./mail-switch";

export type WeeklyReport = {
  enabled: boolean;
  /** All mails of the project are off, so no report goes out either. */
  projectMailsOff: boolean;
};

/**
 * The owner's switch for the weekly ranking report of one project (RANKH-150).
 * Unlike the switch for all mails it works with teams on and off.
 */
export async function getWeeklyReport(
  userId: string,
  projectCuid: string,
): Promise<WeeklyReport> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.mail",
  );
  return {
    enabled: project.weeklyReportEnabled,
    projectMailsOff: !(await projectMailsAllowed(project)),
  };
}

export async function setWeeklyReport(
  userId: string,
  projectCuid: string,
  enabled: boolean,
): Promise<WeeklyReport> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.mail",
  );
  if (!(await projectRepo.setWeeklyReportEnabled(project.id, enabled))) {
    throw new ServiceError(404, "Project not found");
  }
  return {
    enabled,
    projectMailsOff: !(await projectMailsAllowed(project)),
  };
}
