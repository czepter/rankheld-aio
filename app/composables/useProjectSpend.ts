import type { ProjectSpend } from "~~/shared/types/spend";

/**
 * Where a project stands against its cost limit. One request per project,
 * shared by every paid button on the page; client only, and a failed request
 * leaves `data` null (the server still refuses over the limit).
 */
export function useProjectSpend(projectId: string) {
  return useAsyncData(
    `project-spend:${projectId}`,
    () =>
      $fetch<ProjectSpend>(
        `/api/projects/${encodeURIComponent(projectId)}/spend`,
      ),
    { server: false, lazy: true, default: () => null as ProjectSpend | null },
  );
}
