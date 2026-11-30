/*
 * The sidebar keeps the project list alive, so a page that asks for it again
 * gets the list from before the create, finds no such project and answers
 * "Project not found". The list is therefore reloaded first. A reload does not
 * throw when it fails: if the new project is still not listed, only a full load
 * of its page fetches the list afresh.
 */
export async function openCreatedProject(steps: {
  reloadProjects: () => Promise<unknown>;
  /** Asked after the reload. */
  isListed: () => boolean;
  open: (options: { fullLoad: boolean }) => unknown;
}) {
  await steps.reloadProjects();
  await steps.open({ fullLoad: !steps.isListed() });
}
