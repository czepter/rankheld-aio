/**
 * The topics of the project context (RANKH-44 `getContextTopics`). RANKH-44 has
 * not landed: until it does, no topics are known and the seed suggestions come
 * from Search Console alone. The call site stays, so replacing this body is the
 * whole integration.
 */
export async function getContextTopics(_projectId: number): Promise<string[]> {
  return [];
}
