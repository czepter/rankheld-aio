import * as projectChecklistRepo from "#server/repositories/project-checklist.repo";
import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  START_PAGE_ITEMS,
  type StartPageChecklist,
  type StartPageItem,
} from "~~/shared/utils/start-page-checklist";

const view = (checked: string[]): StartPageChecklist => ({
  items: START_PAGE_ITEMS.map((id) => ({ id, checked: checked.includes(id) })),
});

export async function getStartPageChecklist(
  actor: Actor,
  projectCuid: string,
): Promise<StartPageChecklist> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  return view(await projectChecklistRepo.findChecked(project.id));
}

export async function saveStartPageChecklist(
  actor: Actor,
  projectCuid: string,
  checked: StartPageItem[],
): Promise<StartPageChecklist> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const kept = START_PAGE_ITEMS.filter((id) => checked.includes(id));
  await projectChecklistRepo.saveChecked(project.id, kept);
  return view(kept);
}
