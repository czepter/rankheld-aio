import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { trackedCompetitors } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import {
  latestSerpItemsByKeyword,
  resolveCompetitorRanking,
  summarizeCompetitor,
} from "#server/utils/tracked-competitors";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);

  const rows = await db
    .select({ cuid: trackedCompetitors.cuid, domain: trackedCompetitors.domain, label: trackedCompetitors.label })
    .from(trackedCompetitors)
    .where(eq(trackedCompetitors.projectId, project.id));

  const byKeyword = await latestSerpItemsByKeyword(project.id);

  const competitors = rows.map((row) => {
    const rankings = resolveCompetitorRanking(byKeyword, row.domain);
    const summary = summarizeCompetitor(rankings);
    return { id: row.cuid, domain: row.domain, label: row.label, ...summary };
  });

  return { competitors };
});
