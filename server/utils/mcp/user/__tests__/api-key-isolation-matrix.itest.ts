/**
 * The tenant isolation matrix for an API key limited to one project (RANKH-79):
 * the denied project belongs to the same user, so only the key's selection
 * stands in the way — not the services' ownership checks.
 */
import { vi } from "vitest";

import { runIsolationMatrix } from "#server/test/mcp-isolation-matrix";

const handlerCalls = vi.hoisted(() => [] as string[]);

// The real handlers, with each call recorded.
vi.mock("#server/utils/mcp/tools/handlers", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("#server/utils/mcp/tools/handlers")>();
  return {
    createRankheldMcpToolHandlers: () =>
      Object.fromEntries(
        Object.entries(original.createRankheldMcpToolHandlers()).map(
          ([name, handler]) => [
            name,
            (args: never) => {
              handlerCalls.push(name);
              return (handler as (a: never) => unknown)(args);
            },
          ],
        ),
      ),
  };
});

// The live PAA lookup is billed: never call the provider from a test.
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("#server/workers/lib/serp/dataforseo")
    >();
  class OfflineProvider extends original.DataForSeoSerpProvider {
    override async fetchPaaLive() {
      return { tasks: [{ status_code: 20000, result: [] }] };
    }
  }
  return { ...original, DataForSeoSerpProvider: OfflineProvider };
});

// No queues in this suite: only the rows matter.
vi.mock("#server/utils/serp-keyword-added", () => ({
  afterTrackedKeywordsAdded: async () => {},
}));

runIsolationMatrix(
  (world, scopes) => ({
    kind: "user",
    userId: world.userA,
    clientId: "api-key:iso-key-a1",
    scopes,
    projectCuids: [world.A1.project],
  }),
  { handlerCalls, denied: (world) => world.A2, serviceRefuses: false },
);
