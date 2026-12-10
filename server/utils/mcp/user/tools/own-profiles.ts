import { z } from "zod";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { MAX_OWN_PROFILES } from "~~/shared/utils/own-profiles";
import { requireUserScope, userAuthFromCtx } from "../scope-guard";

const handlers = createRankheldMcpToolHandlers();

const listOwnProfilesInput = z.object({ project_cuid: z.string().min(1) });

export const rankheldListOwnProfilesDef: ToolDef<
  z.infer<typeof listOwnProfilesInput>
> = {
  name: "rankheld_list_own_profiles",
  description:
    "List a project's own third-party profiles (e.g. instagram.com/name); organic SERP results on them count as the project's own. urls: the saved list. stats: per profile the number of active keywords whose latest SERP shows it and the best rank. suggestions: unsaved profiles from the latest SERPs that look like the project's brand. Check a suggestion with the user before saving it.",
  inputSchema: listOwnProfilesInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  run: async ({ input, ctx }) => {
    requireUserScope(ctx, "rankheld:analysis:read");
    return handlers.rankheld_list_own_profiles({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};

const changeOwnProfilesInput = z.object({
  project_cuid: z.string().min(1),
  urls: z.array(z.string().min(1).max(500)).min(1).max(MAX_OWN_PROFILES),
  confirmToken: z.string().optional(),
});

export const rankheldAddOwnProfilesDef: ToolDef<
  z.infer<typeof changeOwnProfilesInput>
> = {
  name: "rankheld_add_own_profiles",
  description: `Add own profiles to a project; saved ones stay. An address needs a path (instagram.com/name, not instagram.com) and must not be on the project's own domain; others come back in rejected. Applies to the whole SERP history. A project holds at most ${MAX_OWN_PROFILES}.`,
  inputSchema: changeOwnProfilesInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  annotations: { destructiveHint: false, idempotentHint: true },
  run: async ({ input, ctx }) => {
    requireUserScope(ctx, "rankheld:keyword:write");
    const { confirmToken: _confirmToken, ...handlerInput } = input;
    return handlers.rankheld_add_own_profiles({
      input: handlerInput,
      auth: userAuthFromCtx(ctx),
    });
  },
};

export const rankheldRemoveOwnProfilesDef: ToolDef<
  z.infer<typeof changeOwnProfilesInput>
> = {
  name: "rankheld_remove_own_profiles",
  description:
    "Remove own profiles from a project. Only the given addresses are removed; those that match no saved profile come back in notFound.",
  inputSchema: changeOwnProfilesInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  annotations: { destructiveHint: true, idempotentHint: true },
  run: async ({ input, ctx }) => {
    requireUserScope(ctx, "rankheld:keyword:write");
    const { confirmToken: _confirmToken, ...handlerInput } = input;
    return handlers.rankheld_remove_own_profiles({
      input: handlerInput,
      auth: userAuthFromCtx(ctx),
    });
  },
};
