import * as projectRepo from "#server/repositories/project.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";

import { assertTeamsEnabled } from "./gate";

export type ProjectMails = { enabled: boolean };

/**
 * Whether the project's mails are on (RANKH-81, stage 3). All of them go to the
 * owner (ranking alerts, weekly summary, expired Google, Bing or analytics
 * access, audit reports, domain watch), so only the owner reads or changes
 * the switch (`project.mail`); 404 while teams are off.
 */
export async function getProjectMails(
  userId: string,
  projectCuid: string,
): Promise<ProjectMails> {
  await assertTeamsEnabled();
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.mail",
  );
  return { enabled: project.mailsEnabled };
}

export async function setProjectMails(
  userId: string,
  projectCuid: string,
  enabled: boolean,
): Promise<ProjectMails> {
  await assertTeamsEnabled();
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.mail",
  );
  if (!(await projectRepo.setMailsEnabled(project.id, enabled))) {
    throw new ServiceError(404, "Project not found");
  }
  return { enabled };
}
