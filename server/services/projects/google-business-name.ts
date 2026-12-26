import * as projectRepo from "#server/repositories/project.repo";
import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";

export async function setGoogleBusinessName(
  actor: Actor,
  projectCuid: string,
  name: string,
): Promise<{ name: string | null }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const stored = name.trim() || null;
  await projectRepo.updateGoogleBusinessNameById(project.id, stored);
  return { name: stored };
}
