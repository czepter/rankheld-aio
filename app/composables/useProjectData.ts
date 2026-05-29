import { projects } from "~/data/projects";
import { queries } from "~/data/queries";
import { pages } from "~/data/pages";
import { cwvData } from "~/data/cwv";
import { sitemaps } from "~/data/sitemaps";

export function useProjectData(projectId?: string) {
  const project = computed(() =>
    projectId ? (projects.find((p) => p.id === projectId) ?? null) : null,
  );

  return {
    project,
    projects,
    queries,
    pages,
    cwvData,
    sitemaps,
  };
}
