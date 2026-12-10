/**
 * What the user types to confirm deleting a project: its domain, then its
 * name, and only when neither is known its id.
 */
export function deleteConfirmationTarget(
  project: { domain?: string | null; name?: string | null } | null,
  projectId: string,
) {
  return project?.domain?.trim() || project?.name?.trim() || projectId;
}

/** Trimmed and case-insensitive; an empty target never matches. */
export function matchesDeleteConfirmation(typed: string, target: string) {
  const expected = target.trim().toLowerCase();
  return expected !== "" && typed.trim().toLowerCase() === expected;
}
