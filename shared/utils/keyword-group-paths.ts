export type ProjectKeywordGroupPathRow = {
  id: string;
  name?: string;
};

export function projectKeywordGroupPath(
  projectId: string,
  group: ProjectKeywordGroupPathRow,
) {
  if (!group.id) {
    throw new Error(
      "Keyword group CUID is required to build a project keyword group path.",
    );
  }

  return `/project/${projectId}/search-console/groups/${encodeURIComponent(group.id)}`;
}
