import { z } from "zod";
import type { UserToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { userAuthFromCtx } from "../scope-guard";
import { MEASURE_PRIORITIES, MEASURE_STATUSES } from "~~/shared/types/measures";

const handlers = createRankheldMcpToolHandlers();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

const annotationTimelineInput = z.object({
  project_cuid: z.string().min(1),
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().optional(),
  kind: z.string().optional(),
});

export const rankheldGetAnnotationTimelineDef: UserToolDef<
  z.infer<typeof annotationTimelineInput>
> = {
  name: "rankheld_get_annotation_timeline",
  description: "Read existing performance annotations for a project.",
  inputSchema: annotationTimelineInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:analysis:read",
  access: { capability: "project.read", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    return handlers.rankheld_get_annotation_timeline({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};

const measureBoardInput = z.object({
  project_cuid: z.string().min(1),
  limit: z.number().int().min(1).max(100).optional(),
});

export const rankheldGetMeasureBoardDef: UserToolDef<
  z.infer<typeof measureBoardInput>
> = {
  name: "rankheld_get_measure_board",
  description: "Read measure annotations grouped by status and priority.",
  inputSchema: measureBoardInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:analysis:read",
  access: { capability: "project.read", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    return handlers.rankheld_get_measure_board({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};

const createAnnotationInput = z.object({
  project_cuid: z.string().min(1),
  date: isoDate,
  note: z.string().min(1),
  kind: z.enum(["note", "measure", "incident", "experiment"]).optional(),
  status: z.enum(MEASURE_STATUSES).optional(),
  priority: z.enum(MEASURE_PRIORITIES).optional(),
  evidence: z.unknown().optional(),
  keywords: z.array(z.string()).optional(),
  pages: z.array(z.string()).optional(),
  idempotency_key: z.string().optional(),
  // `wrapTool` (server/utils/mcp/sdk/tool-wrapper.ts) re-parses raw input
  // through this schema before checking for a confirmToken; z.object strips
  // unknown keys, so confirmToken must be declared here or the destructive
  // dry-run/confirm flow never sees it (matches admin/tools/queues.ts).
  confirmToken: z.string().optional(),
});

export const rankheldCreateAnnotationDef: UserToolDef<
  z.infer<typeof createAnnotationInput>
> = {
  name: "rankheld_create_annotation",
  description: "Create a performance annotation or measure.",
  inputSchema: createAnnotationInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  annotations: { destructiveHint: true },
  scope: "rankheld:annotation:write",
  access: { capability: "project.write", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    const { confirmToken: _confirmToken, ...handlerInput } = input;
    return handlers.rankheld_create_annotation({
      input: handlerInput,
      auth: userAuthFromCtx(ctx),
    });
  },
};

const updateAnnotationInput = z.object({
  annotation_cuid: z.string().min(1),
  project_cuid: z.string().min(1),
  date: isoDate.optional(),
  note: z.string().optional(),
  kind: z.enum(["note", "measure", "incident", "experiment"]).optional(),
  status: z.enum(MEASURE_STATUSES).optional(),
  priority: z.enum(MEASURE_PRIORITIES).optional(),
  evidence: z.unknown().optional(),
  keywords: z.array(z.string()).optional(),
  pages: z.array(z.string()).optional(),
  confirmToken: z.string().optional(),
});

export const rankheldUpdateAnnotationDef: UserToolDef<
  z.infer<typeof updateAnnotationInput>
> = {
  name: "rankheld_update_annotation",
  description:
    "Update a performance annotation or measure. project_cuid is required and must be the project the annotation belongs to. When a measure changes to status done and no date is given, its date becomes today (UTC).",
  inputSchema: updateAnnotationInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  annotations: { destructiveHint: true, idempotentHint: true },
  scope: "rankheld:annotation:write",
  access: {
    capability: "project.write",
    project: { param: "project_cuid" },
    children: [{ param: "annotation_cuid", kind: "annotation" }],
  },
  run: async ({ input, ctx }) => {
    const { confirmToken: _confirmToken, ...handlerInput } = input;
    return handlers.rankheld_update_annotation({
      input: handlerInput,
      auth: userAuthFromCtx(ctx),
    });
  },
};
