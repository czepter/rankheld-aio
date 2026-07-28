import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";

import type { ProjectRow } from "#server/repositories/project.repo";

/**
 * Unscoped lookup by cuid, no ownership check whatsoever. This exists solely
 * to back the system-context path in server/services/projects/ownership.ts
 * (`requireOwnedProject` / `findOwnedProjectOrNull`, for callers holding
 * `asSystem(...)`). Do not call it from anywhere else — `requireOwnedProject`
 * is the way in for every other service.
 *
 * This function lives in its own module rather than alongside the rest of
 * `project.repo.ts` so the eslint `no-restricted-imports` rule can ban the
 * *whole module* for every service except ownership.ts. Banning a single
 * named export from a shared module doesn't work against this codebase's
 * `import * as projectRepo from "..."` namespace-import convention: ESLint
 * can't statically tell which property a namespace import will dereference,
 * so it must (and does) treat the whole import as importing every named
 * export, which flags innocent callers that only use unrelated exports of
 * the same module. A dedicated single-export module sidesteps that.
 */
export async function findByCuidUnsafeNoOwnershipCheck(
  projectCuid: string,
): Promise<ProjectRow | null> {
  const rows = await db
    .select()
    .from(projects)
    .where(eq(projects.cuid, projectCuid))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The same, by internal numeric id, for workers. BullMQ job payloads carry
 * `projectId` (the serial primary key) rather than the cuid the HTTP surface
 * uses, so the system-context path needs both forms.
 *
 * Everything in the doc comment above applies here too: unscoped, no ownership
 * check, and reachable only through `findProjectByIdAsSystem` in ownership.ts,
 * which the eslint rule permits and every other service is denied.
 *
 * Nothing user-facing addresses a project by internal id, so there is
 * deliberately no ownership-scoped sibling to this — if one is ever needed,
 * it belongs in project.repo.ts taking a userId, not here.
 */
export async function findByIdUnsafeNoOwnershipCheck(
  projectId: number,
): Promise<ProjectRow | null> {
  const rows = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return rows[0] ?? null;
}
