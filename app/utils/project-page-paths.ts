export type ProjectPagePathRow = {
  id: string;
  url: string;
};

export function projectPagePath(projectId: string, page: ProjectPagePathRow) {
  if (!page.id) {
    throw new Error("Page CUID is required to build a project page path.");
  }

  return `/project/${projectId}/search-console/pages/${encodeURIComponent(page.id)}`;
}
