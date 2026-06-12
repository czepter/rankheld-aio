import { and, desc, eq, gt, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  mcpProjectContexts,
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
  projects,
  syncEvents,
} from "#server/db/schema.postgres";

import type { McpRequestAuth } from "../auth";
import {
  rankheldGetAnnotationTimeline,
  rankheldGetMeasureBoard,
} from "./annotations";
import { rankheldAnalyzePerformance } from "./performance";
import { rankheldGetProjectContext, rankheldListProjects } from "./projects";
import { rankheldSetProjectContext } from "./project-context";
import { rankheldListSyncEvents } from "./sync-events";
import { rankheldCreateAnnotation } from "./write-annotations";

async function findOwnedProject(userId: string, projectCuid: string) {
  const rows = await db
    .select()
    .from(projects)
    .where(and(eq(projects.userId, userId), eq(projects.cuid, projectCuid)))
    .limit(1);
  return rows[0] ?? null;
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

      return {
        items: items.map((project) => ({
          cuid: project.cuid,
          name: project.name,
          rootUrl: project.rootUrl,
          syncStatus: null,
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

      return {
        cuid: project.cuid,
        name: project.name,
        rootUrl: project.rootUrl,
        syncStatus: null,
        gscProperty: null,
        latestSyncAt: null,
        persistedContext: null,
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

      return {
        winners: [],
        losers: [],
        warnings: [
          "Detailed MCP performance analysis is available after the first analysis query implementation pass.",
        ],
      };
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
    async findAnnotationByIdempotencyKey() {
      return null;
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

      return { cuid: annotation.cuid };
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
      rankheldGetAnnotationTimeline(input, auth),
    rankheld_get_measure_board: ({ input, auth }: ToolHandlerInput) =>
      rankheldGetMeasureBoard(input, auth),
    rankheld_create_annotation: ({ input, auth }: ToolHandlerInput) =>
      rankheldCreateAnnotation(
        input as Parameters<typeof rankheldCreateAnnotation>[0],
        auth,
        annotationRepository,
      ),
    rankheld_update_annotation: async () => ({
      updated: false,
      warning:
        "rankheld_update_annotation is registered but not implemented yet.",
    }),
    rankheld_set_project_context: ({ input, auth }: ToolHandlerInput) =>
      rankheldSetProjectContext(
        input as Parameters<typeof rankheldSetProjectContext>[0],
        auth,
        projectContextRepository,
      ),
  };
}

type ToolHandlerInput = {
  input: Record<string, unknown>;
  auth: McpRequestAuth;
};
