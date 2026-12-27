import { dataForSeoRequest } from "#server/infra/provider/dataforseo-http";
import {
  classifyDataForSeoStatus,
  ProviderError,
} from "#server/services/provider/errors";
import { toProviderError } from "#server/services/provider/transport-errors";

import { extractTaskPosts, parseReadyTasks } from "./dataforseo";
import type { SerpTaskPost } from "./provider";

/**
 * `task_post` and `task_get` for any task endpoint of the provider, for the
 * endpoints `DataForSeoSerpProvider` does not cover. Sent through the shared
 * transport; failures arrive as `ProviderError`.
 */

/** One slot per task, in request order (see `extractTaskPosts`). */
export async function postDataForSeoTasks(
  path: string,
  tasks: Record<string, unknown>[],
): Promise<SerpTaskPost[]> {
  let payload: unknown;
  try {
    payload = await dataForSeoRequest("POST", path, tasks);
  } catch (error) {
    throw toProviderError(error);
  }
  const answer = payload as { status_code?: unknown; tasks?: unknown };
  // A refused request (credentials, balance) carries no tasks and is not billed.
  if (!Array.isArray(answer.tasks) && answer.status_code !== 20000) {
    const code =
      typeof answer.status_code === "number" ? answer.status_code : null;
    throw new ProviderError(
      classifyDataForSeoStatus(code),
      `The provider refused the request (${code})`,
      code,
    );
  }
  return extractTaskPosts(payload);
}

/** Reads one task. Free of charge. */
export async function getDataForSeoTask(path: string): Promise<unknown> {
  try {
    return await dataForSeoRequest("GET", path);
  } catch (error) {
    throw toProviderError(error);
  }
}

/** Lists ready task ids and tags from a `tasks_ready` endpoint. Free of charge. */
export async function listReadyDataForSeoTasks(
  path: string,
): Promise<{ id: string; tag: string }[]> {
  const payload = await getDataForSeoTask(path);
  return parseReadyTasks(payload);
}
