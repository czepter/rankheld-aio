import { and, desc, eq, gt, gte, inArray, lt, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  mcpProjectContexts,
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
  gscDailyPage,
  gscDailyQuery,
  projectGscProperties,
  projects,
  syncEvents,
} from "#server/db/schema.postgres";
import { setKeywordQueryTargetPageForUser } from "#server/utils/project-keyword-target-pages";
import {
  getProjectSyncStatus,
  getProjectSyncStatuses,
} from "#server/utils/project-sync-status";

import type { McpRequestAuth } from "../auth";
import {
  rankheldGetAnnotationTimeline,
  rankheldGetMeasureBoard,
} from "./annotations";
import { rankheldAnalyzePerformance } from "./performance";
import { rankheldGetProjectContext, rankheldListProjects } from "./projects";
import { rankheldSetProjectContext } from "./project-context";
import { rankheldSetKeywordTargetPage } from "./keyword-target-pages";
import { rankheldListSyncEvents } from "./sync-events";
import {
  rankheldCreateAnnotation,
  rankheldUpdateAnnotation,
} from "./write-annotations";

async function findOwnedProject(userId: string, projectCuid: string) {
  const rows = await db
    .select()
    .from(projects)
    .where(and(eq(projects.userId, userId), eq(projects.cuid, projectCuid)))
    .limit(1);
  return rows[0] ?? null;
}

type AnnotationRow = typeof performanceAnnotations.$inferSelect;

type PerformanceRow = {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

function aggregatePerformanceRows<
  T extends {
    clicks: number;
    impressions: number;
    ctr: number;
    position: number | null;
  },
>(rows: T[], keyForRow: (row: T) => string) {
  const byKey = new Map<
    string,
    {
      clicks: number;
      impressions: number;
      ctrTotal: number;
      positionTotal: number;
      positionCount: number;
      count: number;
    }
  >();

  for (const row of rows) {
    const key = keyForRow(row);
    const aggregate = byKey.get(key) ?? {
      clicks: 0,
      impressions: 0,
      ctrTotal: 0,
      positionTotal: 0,
      positionCount: 0,
      count: 0,
    };
    aggregate.clicks += row.clicks;
    aggregate.impressions += row.impressions;
    aggregate.ctrTotal += row.ctr;
    aggregate.count += 1;
    if (row.position !== null) {
      aggregate.positionTotal += row.position;
      aggregate.positionCount += 1;
    }
    byKey.set(key, aggregate);
  }

  return [...byKey.entries()].map(([key, aggregate]) => ({
    key,
    clicks: aggregate.clicks,
    impressions: aggregate.impressions,
    ctr: aggregate.count > 0 ? aggregate.ctrTotal / aggregate.count : 0,
    position:
      aggregate.positionCount > 0
        ? aggregate.positionTotal / aggregate.positionCount
        : null,
  }));
}

function topWinners(rows: PerformanceRow[], type: "query" | "page") {
  return [...rows]
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, 10)
    .map((row) => ({
      type,
      value: row.key,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
    }));
}

function topLosers(rows: PerformanceRow[], type: "query" | "page") {
  return [...rows]
    .filter((row) => row.impressions > 0)
    .sort((a, b) => {
      const positionA = a.position ?? 0;
      const positionB = b.position ?? 0;
      return positionB - positionA || b.impressions - a.impressions;
    })
    .slice(0, 10)
    .map((row) => ({
      type,
      value: row.key,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
    }));
}

async function annotationTargets(annotationIds: number[]) {
  if (annotationIds.length === 0) {
    return {
      keywordsById: new Map<number, string[]>(),
      pagesById: new Map<number, string[]>(),
    };
  }

  const [keywordRows, pageRows] = await Promise.all([
    db
      .select()
      .from(performanceAnnotationKeywords)
      .where(
        inArray(performanceAnnotationKeywords.annotationId, annotationIds),
      ),
    db
      .select()
      .from(performanceAnnotationPages)
      .where(inArray(performanceAnnotationPages.annotationId, annotationIds)),
  ]);

  const keywordsById = new Map<number, string[]>();
  for (const row of keywordRows) {
    const keywords = keywordsById.get(row.annotationId) ?? [];
    keywords.push(row.keyword);
    keywordsById.set(row.annotationId, keywords);
  }

  const pagesById = new Map<number, string[]>();
  for (const row of pageRows) {
    const pages = pagesById.get(row.annotationId) ?? [];
    pages.push(row.page);
    pagesById.set(row.annotationId, pages);
  }

  return { keywordsById, pagesById };
}

async function serializeAnnotations(rows: AnnotationRow[]) {
  const { keywordsById, pagesById } = await annotationTargets(
    rows.map((row) => row.id),
  );

  return rows.map((annotation) => ({
    cuid: annotation.cuid,
    date: annotation.date,
    note: annotation.note,
    kind: annotation.kind,
    status: annotation.status,
    priority: annotation.priority,
    evidence: annotation.evidence,
    keywords: keywordsById.get(annotation.id) ?? [],
    pages: pagesById.get(annotation.id) ?? [],
    createdAt: annotation.createdAt.toISOString(),
    updatedAt: annotation.updatedAt.toISOString(),
  }));
}

export function createRankheldMcpToolHandlers() {
  const projectRepository = {
    async listProjectsForUser(input: {
      userId: string;
      limit: number;
      cursor?: string;
    }) {
      const cursorId = input.cursor ? Number(input.cursor) : null;
      const where =
        cursorId && Number.isFinite(cursorId)
          ? and(eq(projects.userId, input.userId), gt(projects.id, cursorId))
          : eq(projects.userId, input.userId);
      const rows = await db
        .select({
          id: projects.id,
          cuid: projects.cuid,
          name: projects.name,
          rootUrl: projects.rootUrl,
        })
        .from(projects)
        .where(where)
        .orderBy(projects.id)
        .limit(input.limit + 1);
      const items = rows.slice(0, input.limit);

      const syncStatuses = await getProjectSyncStatuses(
        items.map((project) => project.id),
      );

      return {
        items: items.map((project) => ({
          cuid: project.cuid,
          name: project.name,
          rootUrl: project.rootUrl,
          syncStatus: syncStatuses.get(project.id)?.syncStatus ?? null,
        })),
        nextCursor:
          rows.length > input.limit ? String(rows[input.limit]!.id) : null,
      };
    },
    async getProjectContextForUser(input: {
      userId: string;
      projectCuid: string;
    }) {
      const project = await findOwnedProject(input.userId, input.projectCuid);
      if (!project) return null;

      const syncStatus = await getProjectSyncStatus(project.id);

      const contextRows = await db
        .select({
          contextKey: mcpProjectContexts.contextKey,
          content: mcpProjectContexts.content,
        })
        .from(mcpProjectContexts)
        .where(
          and(
            eq(mcpProjectContexts.projectId, project.id),
            eq(mcpProjectContexts.userId, input.userId),
          ),
        )
        .orderBy(mcpProjectContexts.contextKey);

      const persistedContext = contextRows.length
        ? contextRows
            .map((row) => `## ${row.contextKey}\n\n${row.content}`)
            .join("\n\n")
        : null;

      return {
        cuid: project.cuid,
        name: project.name,
        rootUrl: project.rootUrl,
        syncStatus: syncStatus.syncStatus,
        gscProperty: syncStatus.gscProperty,
        latestSyncAt: syncStatus.latestSyncAt?.toISOString() ?? null,
        persistedContext,
      };
    },
  };

  const performanceRepository = {
    async analyzePerformanceForUser(input: {
      userId: string;
      projectCuid: string;
      from: string;
      to: string;
      focus: "queries" | "pages" | "cwv" | "mixed";
    }) {
      const project = await findOwnedProject(input.userId, input.projectCuid);
      if (!project) {
        throw Object.assign(new Error("Project not found"), {
          statusCode: 404,
        });
      }

      const propertyRows = await db
        .select({ id: projectGscProperties.id })
        .from(projectGscProperties)
        .where(eq(projectGscProperties.projectId, project.id));
      const propertyIds = propertyRows.map((row) => row.id);
      if (propertyIds.length === 0) {
        return {
          winners: [],
          losers: [],
          warnings: ["No GSC properties are linked to this project."],
        };
      }

      const warnings: string[] = [];
      const winners: unknown[] = [];
      const losers: unknown[] = [];

      if (input.focus === "queries" || input.focus === "mixed") {
        const rows = await db
          .select()
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, input.from),
              lte(gscDailyQuery.date, input.to),
            ),
          );
        const aggregates = aggregatePerformanceRows(rows, (row) => row.query);
        winners.push(...topWinners(aggregates, "query"));
        losers.push(...topLosers(aggregates, "query"));
      }

      if (input.focus === "pages" || input.focus === "mixed") {
        const rows = await db
          .select()
          .from(gscDailyPage)
          .where(
            and(
              inArray(gscDailyPage.projectGscPropertyId, propertyIds),
              gte(gscDailyPage.date, input.from),
              lte(gscDailyPage.date, input.to),
            ),
          );
        const aggregates = aggregatePerformanceRows(rows, (row) => row.pageUrl);
        winners.push(...topWinners(aggregates, "page"));
        losers.push(...topLosers(aggregates, "page"));
      }

      if (input.focus === "cwv") {
        warnings.push("CWV MCP analysis is not available in this tool yet.");
      }
      if (
        winners.length === 0 &&
        losers.length === 0 &&
        warnings.length === 0
      ) {
        warnings.push("No GSC rows matched the requested date range.");
      }

      return { winners, losers, warnings };
    },
  };

  const syncEventRepository = {
    async listSyncEventsForUser(input: {
      userId: string;
      projectCuid: string;
      limit: number;
      cursor?: string;
    }) {
      const project = await findOwnedProject(input.userId, input.projectCuid);
      if (!project) {
        throw Object.assign(new Error("Project not found"), {
          statusCode: 404,
        });
      }
      const cursorId = input.cursor ? Number(input.cursor) : null;
      const where =
        cursorId && Number.isFinite(cursorId)
          ? and(
              eq(syncEvents.projectId, project.id),
              gt(syncEvents.id, cursorId),
            )
          : eq(syncEvents.projectId, project.id);
      const rows = await db
        .select()
        .from(syncEvents)
        .where(where)
        .orderBy(desc(syncEvents.id))
        .limit(input.limit + 1);
      const items = rows.slice(0, input.limit);

      return {
        items: items.map((event) => ({
          cuid: event.cuid,
          type: event.type,
          title: event.title,
          detail: event.detail,
          metadata: event.metadata,
          createdAt: event.createdAt.toISOString(),
        })),
        nextCursor:
          rows.length > input.limit ? String(rows[input.limit]!.id) : null,
      };
    },
  };

  const annotationRepository = {
    async listAnnotationTimelineForUser(input: {
      userId: string;
      projectCuid: string;
      limit: number;
      cursor?: string;
      kind?: string;
    }) {
      const project = await findOwnedProject(input.userId, input.projectCuid);
      if (!project) {
        throw Object.assign(new Error("Project not found"), {
          statusCode: 404,
        });
      }

      const cursorId = input.cursor ? Number(input.cursor) : null;
      const conditions = [
        eq(performanceAnnotations.userId, input.userId),
        eq(performanceAnnotations.projectId, project.id),
      ];
      if (input.kind) {
        conditions.push(eq(performanceAnnotations.kind, input.kind));
      }
      if (cursorId && Number.isFinite(cursorId)) {
        conditions.push(lt(performanceAnnotations.id, cursorId));
      }

      const rows = await db
        .select()
        .from(performanceAnnotations)
        .where(and(...conditions))
        .orderBy(
          desc(performanceAnnotations.date),
          desc(performanceAnnotations.id),
        )
        .limit(input.limit + 1);
      const items = rows.slice(0, input.limit);
      const annotations = await serializeAnnotations(items);

      return {
        annotations,
        nextCursor:
          rows.length > input.limit ? String(rows[input.limit]!.id) : null,
      };
    },
    async listMeasureBoardForUser(input: {
      userId: string;
      projectCuid: string;
      limit: number;
    }) {
      const project = await findOwnedProject(input.userId, input.projectCuid);
      if (!project) {
        throw Object.assign(new Error("Project not found"), {
          statusCode: 404,
        });
      }

      const rows = await db
        .select()
        .from(performanceAnnotations)
        .where(
          and(
            eq(performanceAnnotations.userId, input.userId),
            eq(performanceAnnotations.projectId, project.id),
            eq(performanceAnnotations.kind, "measure"),
          ),
        )
        .orderBy(
          desc(performanceAnnotations.updatedAt),
          desc(performanceAnnotations.id),
        )
        .limit(input.limit);
      const measures = await serializeAnnotations(rows);

      return { measures };
    },
    async findAnnotationByIdempotencyKey(input: {
      userId: string;
      projectCuid: string;
      idempotencyKey: string;
    }) {
      const project = await findOwnedProject(input.userId, input.projectCuid);
      if (!project) return null;

      const rows = await db
        .select()
        .from(performanceAnnotations)
        .where(
          and(
            eq(performanceAnnotations.userId, input.userId),
            eq(performanceAnnotations.projectId, project.id),
            eq(performanceAnnotations.idempotencyKey, input.idempotencyKey),
          ),
        )
        .limit(1);
      const serialized = await serializeAnnotations(rows);
      return serialized[0] ?? null;
    },
    async createAnnotationForUser(input: {
      userId: string;
      clientId: string;
      projectCuid: string;
      date: string;
      note: string;
      kind: string;
      status?: string;
      priority?: string;
      evidence?: unknown;
      keywords: string[];
      pages: string[];
      idempotencyKey?: string;
    }) {
      const project = await findOwnedProject(input.userId, input.projectCuid);
      if (!project) {
        throw Object.assign(new Error("Project not found"), {
          statusCode: 404,
        });
      }

      const rows = await db
        .insert(performanceAnnotations)
        .values({
          projectId: project.id,
          userId: input.userId,
          date: input.date,
          note: input.note,
          kind: input.kind,
          status: input.status,
          priority: input.priority,
          evidence: input.evidence,
          createdByClientId: input.clientId,
          idempotencyKey: input.idempotencyKey,
        })
        .returning();
      const annotation = rows[0]!;

      if (input.keywords.length > 0) {
        await db.insert(performanceAnnotationKeywords).values(
          input.keywords.map((keyword) => ({
            annotationId: annotation.id,
            keyword,
          })),
        );
      }
      if (input.pages.length > 0) {
        await db
          .insert(performanceAnnotationPages)
          .values(
            input.pages.map((page) => ({ annotationId: annotation.id, page })),
          );
      }

      const serialized = await serializeAnnotations([annotation]);
      return serialized[0]!;
    },
    async updateAnnotationForUser(input: {
      userId: string;
      clientId: string;
      annotationCuid: string;
      projectCuid?: string;
      date?: string;
      note?: string;
      kind?: string;
      status?: string;
      priority?: string;
      evidence?: unknown;
      keywords?: string[];
      pages?: string[];
    }) {
      const conditions = [
        eq(performanceAnnotations.userId, input.userId),
        eq(performanceAnnotations.cuid, input.annotationCuid),
      ];
      if (input.projectCuid) {
        const project = await findOwnedProject(input.userId, input.projectCuid);
        if (!project) return null;
        conditions.push(eq(performanceAnnotations.projectId, project.id));
      }

      const patch: Partial<typeof performanceAnnotations.$inferInsert> = {
        updatedAt: sql`now()` as unknown as Date,
      };
      if (input.date !== undefined) patch.date = input.date;
      if (input.note !== undefined) patch.note = input.note;
      if (input.kind !== undefined) patch.kind = input.kind;
      if (input.status !== undefined) patch.status = input.status;
      if (input.priority !== undefined) patch.priority = input.priority;
      if (input.evidence !== undefined) patch.evidence = input.evidence;
      patch.createdByClientId = input.clientId;

      const rows = await db
        .update(performanceAnnotations)
        .set(patch)
        .where(and(...conditions))
        .returning();
      const annotation = rows[0];
      if (!annotation) return null;

      if (input.keywords !== undefined) {
        await db
          .delete(performanceAnnotationKeywords)
          .where(eq(performanceAnnotationKeywords.annotationId, annotation.id));
        if (input.keywords.length > 0) {
          await db.insert(performanceAnnotationKeywords).values(
            input.keywords.map((keyword) => ({
              annotationId: annotation.id,
              keyword,
            })),
          );
        }
      }

      if (input.pages !== undefined) {
        await db
          .delete(performanceAnnotationPages)
          .where(eq(performanceAnnotationPages.annotationId, annotation.id));
        if (input.pages.length > 0) {
          await db.insert(performanceAnnotationPages).values(
            input.pages.map((page) => ({
              annotationId: annotation.id,
              page,
            })),
          );
        }
      }

      const serialized = await serializeAnnotations([annotation]);
      return serialized[0]!;
    },
  };

  const projectContextRepository = {
    async upsertProjectContextForUser(input: {
      userId: string;
      clientId: string;
      projectCuid: string;
      contextKey: string;
      content: string;
      contentType: string;
    }) {
      const project = await findOwnedProject(input.userId, input.projectCuid);
      if (!project) {
        throw Object.assign(new Error("Project not found"), {
          statusCode: 404,
        });
      }

      const rows = await db
        .insert(mcpProjectContexts)
        .values({
          projectId: project.id,
          userId: input.userId,
          contextKey: input.contextKey,
          content: input.content,
          contentType: input.contentType,
          visibility: "private",
          sourceClientId: input.clientId,
        })
        .onConflictDoUpdate({
          target: [
            mcpProjectContexts.projectId,
            mcpProjectContexts.userId,
            mcpProjectContexts.contextKey,
          ],
          set: {
            content: input.content,
            contentType: input.contentType,
            sourceClientId: input.clientId,
            updatedAt: sql`now()`,
          },
        })
        .returning();
      return { cuid: rows[0]!.cuid };
    },
  };

  const keywordTargetPageRepository = {
    setKeywordTargetPageForUser: setKeywordQueryTargetPageForUser,
  };

  return {
    rankheld_list_projects: ({ input, auth }: ToolHandlerInput) =>
      rankheldListProjects(input, auth, projectRepository),
    rankheld_get_project_context: ({ input, auth }: ToolHandlerInput) =>
      rankheldGetProjectContext(
        input as { project_cuid: string },
        auth,
        projectRepository,
      ),
    rankheld_analyze_performance: ({ input, auth }: ToolHandlerInput) =>
      rankheldAnalyzePerformance(
        input as Parameters<typeof rankheldAnalyzePerformance>[0],
        auth,
        performanceRepository,
      ),
    rankheld_list_sync_events: ({ input, auth }: ToolHandlerInput) =>
      rankheldListSyncEvents(
        input as Parameters<typeof rankheldListSyncEvents>[0],
        auth,
        syncEventRepository,
      ),
    rankheld_get_annotation_timeline: ({ input, auth }: ToolHandlerInput) =>
      rankheldGetAnnotationTimeline(
        input as Parameters<typeof rankheldGetAnnotationTimeline>[0],
        auth,
        annotationRepository,
      ),
    rankheld_get_measure_board: ({ input, auth }: ToolHandlerInput) =>
      rankheldGetMeasureBoard(
        input as Parameters<typeof rankheldGetMeasureBoard>[0],
        auth,
        annotationRepository,
      ),
    rankheld_create_annotation: ({ input, auth }: ToolHandlerInput) =>
      rankheldCreateAnnotation(
        input as Parameters<typeof rankheldCreateAnnotation>[0],
        auth,
        annotationRepository,
      ),
    rankheld_update_annotation: ({ input, auth }: ToolHandlerInput) =>
      rankheldUpdateAnnotation(
        input as Parameters<typeof rankheldUpdateAnnotation>[0],
        auth,
        annotationRepository,
      ),
    rankheld_set_project_context: ({ input, auth }: ToolHandlerInput) =>
      rankheldSetProjectContext(
        input as Parameters<typeof rankheldSetProjectContext>[0],
        auth,
        projectContextRepository,
      ),
    rankheld_set_keyword_target_page: ({ input, auth }: ToolHandlerInput) =>
      rankheldSetKeywordTargetPage(
        input as Parameters<typeof rankheldSetKeywordTargetPage>[0],
        auth,
        keywordTargetPageRepository,
      ),
  };
}

type ToolHandlerInput = {
  input: Record<string, unknown>;
  auth: McpRequestAuth;
};
