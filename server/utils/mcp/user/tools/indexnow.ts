import { z } from "zod";

import { ServiceError } from "#server/services/errors";
import { getOverview, listSubmissions } from "#server/services/indexnow/key";
import {
  previewSubmission,
  submitUrls,
} from "#server/services/indexnow/submit";
import { indexNowRetryAfterSeconds } from "#server/utils/indexnow-rate-limit";
import type { UserToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { INDEXNOW_MAX_URLS_PER_REQUEST } from "~~/shared/utils/indexnow";

import { userAuthFromCtx } from "../scope-guard";

const submitInput = z.object({
  project_cuid: z.string().min(1),
  urls: z
    .array(z.string().trim().min(1).max(2048))
    .max(INDEXNOW_MAX_URLS_PER_REQUEST)
    .optional(),
  sitemap: z.enum(["new", "new_and_changed"]).optional(),
  // `wrapTool` re-parses raw input through this schema before it looks for a
  // confirmToken; z.object strips unknown keys, so it must be declared.
  confirmToken: z.string().optional(),
});

type SubmitInput = z.infer<typeof submitInput>;

const toServiceInput = (input: SubmitInput) => ({
  source: "mcp" as const,
  urls: input.urls,
  sitemap: input.sitemap,
});

export const rankheldSubmitIndexNowDef: UserToolDef<SubmitInput> = {
  name: "rankheld_submit_indexnow",
  description:
    'Tell the search engines that take part in IndexNow (Bing, Yandex and others; not Google) about new or changed URLs of a project. Give urls (up to 10,000) or sitemap: "new" or "new_and_changed" sends what the project\'s sitemap crawls found since the last submission. The project\'s key file must be published and confirmed in Rankheld; the key and hosts are never input. URLs of other hosts than the project\'s bare and www host are skipped and listed. The first call returns a preview with counts and the skipped URLs; confirm with the returned confirmToken. Free of charge.',
  inputSchema: submitInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  annotations: { destructiveHint: false, idempotentHint: false },
  scope: "rankheld:indexing:write",
  access: { capability: "project.write", project: { param: "project_cuid" } },
  dryRun: async ({ input, ctx }) =>
    previewSubmission(
      userAuthFromCtx(ctx).userId,
      input.project_cuid,
      toServiceInput(input),
    ),
  run: async ({ input, ctx }) => {
    const userId = userAuthFromCtx(ctx).userId;
    const retryAfter = await indexNowRetryAfterSeconds(
      "submit",
      userId,
      input.project_cuid,
    );
    if (retryAfter !== null) {
      return {
        status: "rate_limited",
        message: "Too many submissions for this project, try again later",
        retryAfterSeconds: retryAfter,
      };
    }
    try {
      const result = await submitUrls(
        userId,
        input.project_cuid,
        toServiceInput(input),
      );
      return { status: "submitted", ...result };
    } catch (error) {
      // No key yet, or no confirmed key file: an answer the agent can act on,
      // not a failure of the tool. Anything else (a missing project, too many
      // URLs) is raised as it is.
      if (error instanceof ServiceError && error.statusCode === 409) {
        return {
          status: "refused",
          message: error.message,
          ...(error.data ?? {}),
        };
      }
      throw error;
    }
  },
};

const statusInput = z.object({ project_cuid: z.string().min(1) });

export const rankheldGetIndexNowStatusDef: UserToolDef<
  z.infer<typeof statusInput>
> = {
  name: "rankheld_get_indexnow_status",
  description:
    "IndexNow state of a project: whether a key exists, the key file to publish, the state of the bare and www host, the automatic-submit setting, how many sitemap URLs are waiting, and the last 20 submissions.",
  inputSchema: statusInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:project:read",
  access: { capability: "project.read", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    const userId = userAuthFromCtx(ctx).userId;
    const [overview, log] = await Promise.all([
      getOverview(userId, input.project_cuid),
      listSubmissions(userId, input.project_cuid, { limit: 20, offset: 0 }),
    ]);
    return { ...overview, submissions: log.items, submissionsTotal: log.total };
  },
};
