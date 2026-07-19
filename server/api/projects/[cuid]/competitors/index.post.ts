import { z } from "zod";

import { db } from "#server/db";
import { trackedCompetitors } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { normalizeDomain } from "#server/utils/tracked-competitors";

const bodySchema = z.object({
  domain: z.string().trim().min(1).max(255),
  label: z.string().trim().max(120).optional(),
});

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body", data: body.error.flatten() });
  }

  const domain = normalizeDomain(body.data.domain);

  try {
    const rows = await db
      .insert(trackedCompetitors)
      .values({ projectId: project.id, domain, label: body.data.label ?? null })
      .returning({ id: trackedCompetitors.cuid, domain: trackedCompetitors.domain, label: trackedCompetitors.label });
    return { competitor: rows[0] };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "23505") throw createError({ statusCode: 409, statusMessage: "Domain wird bereits getrackt" });
    throw error;
  }
});
