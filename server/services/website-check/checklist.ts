import * as projectChecklistRepo from "#server/repositories/project-checklist.repo";
import type { Actor } from "#server/services/context";
import { requireOwnedProject } from "#server/services/projects/ownership";
import {
  START_PAGE_ITEMS,
  type StartPageItem,
} from "~~/shared/utils/start-page-checklist";

export type StartPageChecklist = {
  items: { id: StartPageItem; checked: boolean }[];
};

const view = (checked: string[]): StartPageChecklist => ({
  items: START_PAGE_ITEMS.map((id) => ({ id, checked: checked.includes(id) })),
});

export async function getStartPageChecklist(
  actor: Actor,
  projectCuid: string,
): Promise<StartPageChecklist> {
  const project = await requireOwnedProject(actor, projectCuid);
  return view(await projectChecklistRepo.findChecked(project.id));
}

export async function saveStartPageChecklist(
  actor: Actor,
  projectCuid: string,
  checked: StartPageItem[],
): Promise<StartPageChecklist> {
  const project = await requireOwnedProject(actor, projectCuid);
  const kept = START_PAGE_ITEMS.filter((id) => checked.includes(id));
  await projectChecklistRepo.saveChecked(project.id, kept);
  return view(kept);
}
