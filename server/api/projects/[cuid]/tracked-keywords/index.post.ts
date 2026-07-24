import { defineEventHandler, readBody } from "h3";
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import {
  createTrackedKeywords,
  listTrackedKeywordDtos,
  projectDomain,
} from "#server/utils/serp-keywords";
import { enqueueSerpFirstMeasurement } from "#server/utils/serp-enqueue";
import { enqueueVolumeFirstMeasurement } from "#server/utils/serp-volume-enqueue";
import type {
  CreateTrackedKeywordsRequest,
  CreateTrackedKeywordsResponse,
} from "~~/shared/types/serp-rankings";

// Accept a newline/comma-separated blob or an array; cap the batch.
function parseKeywords(input: unknown): string[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[\n,]/)
      : [];
  const cleaned = raw
    .map((k) => (typeof k === "string" ? k.trim() : ""))
    .filter((k) => k.length > 0 && k.length <= 200);
  return cleaned.slice(0, 500);
}

export default defineEventHandler(
  async (event): Promise<CreateTrackedKeywordsResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid } = getRouterParams(event);
    const [project] = await db
      .select({
        id: projects.id,
        rootUrl: projects.rootUrl,
        defaultSerpLocationCode: projects.defaultSerpLocationCode,
        defaultSerpLanguageCode: projects.defaultSerpLanguageCode,
      })
      .from(projects)
      .where(
        and(
          eq(projects.cuid, cuid as string),
          eq(projects.userId, session.user.id),
        ),
      )
      .limit(1);
    if (!project) throw createError({ statusCode: 404 });

    const body = (await readBody(event)) as CreateTrackedKeywordsRequest | null;
    const keywords = parseKeywords(body?.keywords);
    if (keywords.length === 0) {
      throw createError({ statusCode: 400, message: "No valid keywords" });
    }

    const result = await createTrackedKeywords(project.id, keywords, {
      locationCode: body?.locationCode ?? project.defaultSerpLocationCode ?? undefined,
      languageCode: body?.languageCode ?? project.defaultSerpLanguageCode ?? undefined,
      device: body?.device,
      fetchFrequency: body?.fetchFrequency,
    });

    // Automatic first measurement for newly created technical units.
    await enqueueSerpFirstMeasurement(result.serpKeywordIds);
    await enqueueVolumeFirstMeasurement(result.serpKeywordIds);

    const dtos = await listTrackedKeywordDtos(
      project.id,
      projectDomain(project.rootUrl),
    );

    return {
      created: result.created,
      skipped: result.skipped,
      keywords: dtos,
    };
  },
);
