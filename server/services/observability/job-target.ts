import * as jobTargetRepo from "#server/repositories/job-target.repo";

/** Whether any row the job names has been deleted since it was queued. */
export async function isJobTargetDeleted(target: {
  projectId: number | null;
  projectGscPropertyId: number | null;
  pageId: number | null;
}): Promise<boolean> {
  const { projectId, projectGscPropertyId, pageId } = target;
  if (projectId !== null && !(await jobTargetRepo.projectExists(projectId))) {
    return true;
  }
  if (
    projectGscPropertyId !== null &&
    !(await jobTargetRepo.gscPropertyExists(projectGscPropertyId))
  ) {
    return true;
  }
  return pageId !== null && !(await jobTargetRepo.pageExists(pageId));
}
