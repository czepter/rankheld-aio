# SERP Task Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an admin recover specific DataForSEO SERP tasks by provider task ID — the one recovery path that works even when a task has fallen off both the reconcile sweep's mechanisms (dropped from `tasks_ready`, no `serp_task_log` row because it predates that table) — surfaced through the admin UI and the admin MCP server.

**Architecture:** One shared core function (`recoverSerpTasksByProviderId`) does the actual work — `task_get` + `importSerpResult` per ID, isolated per-task try/catch. Two independent callers: a new admin API route + UI section, and a new destructive admin MCP tool (confirmToken-gated, matching the existing `admin_retry_failed_jobs`/`admin_drain_queue` pattern).

**Tech Stack:** Nuxt 4 / Nitro server routes, Drizzle ORM (Postgres), Vitest, Vue 3 SFCs, the MCP admin tool framework (`ToolDef`/`wrapTool` in `server/utils/mcp/sdk/`).

## Global Constraints

- Cap input at 50 task IDs per call, both in the admin API route and the MCP tool.
- Each task ID is imported independently — a failure on one ID must not abort the batch (matches the reconcile sweeps' per-task try/catch pattern already established in `server/workers/processors/serp-reconcile.ts`).
- Reuse `importSerpResult` from `server/utils/serp-import.ts` — do not reimplement any parsing/upsert logic.
- The MCP tool is `destructive: true` (calls DataForSEO's paid API + writes to prod DB from externally-supplied IDs) — must go through the `confirmToken` flow like every other write-capable tool in `server/utils/mcp/admin/tools/`.
- Spec: `docs/superpowers/specs/2026-07-25-serp-task-recovery-design.md`

---

## Task 1: Shared core function

**Files:**

- Modify: `server/utils/serp-import.ts`
- Test: `server/utils/__tests__/serp-import.test.ts`

**Interfaces:**

- Consumes: `importSerpResult(payload, rawText)` (existing, same file); `DataForSeoSerpProvider.fetchSerpTaskResult(providerTaskId: string): Promise<unknown>` (existing, `server/workers/lib/serp/dataforseo.ts`).
- Produces: `recoverSerpTasksByProviderId(taskIds: string[]): Promise<{ taskId: string; ok: boolean; serpKeywordId?: number; error?: string }[]>`, exported from `server/utils/serp-import.ts`.

- [ ] **Step 1: Write the failing tests**

Add to `server/utils/__tests__/serp-import.test.ts` — check the existing file first for its exact mock scaffolding (it mocks `#server/db`, `#server/utils/worker-task-audit`, `#server/utils/events`, and stubs `useStorage` globally per the file's existing pattern from Task 3 of the reconcile plan). Add a new `vi.mock` for the DataForSEO provider and a new `describe` block:

```typescript
const mocks_fetchSerpTaskResult = vi.fn();
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("#server/workers/lib/serp/dataforseo")
    >();
  return {
    ...actual,
    DataForSeoSerpProvider: vi.fn().mockImplementation(() => ({
      fetchSerpTaskResult: mocks_fetchSerpTaskResult,
    })),
  };
});

describe("recoverSerpTasksByProviderId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.insert.mockReturnValue(insertChain());
    mocks.db.update.mockReturnValue(updateChain());
    mocks.db.select.mockReturnValue(selectChain([]));
  });

  it("imports each id independently, reporting per-id success", async () => {
    mocks_fetchSerpTaskResult.mockResolvedValueOnce(
      buildSerpPayload({ tag: "run-abc:42" }),
    );
    mocks_fetchSerpTaskResult.mockResolvedValueOnce(
      buildSerpPayload({ tag: "run-abc:43" }),
    );

    const { recoverSerpTasksByProviderId } = await import("../serp-import");
    const results = await recoverSerpTasksByProviderId(["task-1", "task-2"]);

    expect(mocks_fetchSerpTaskResult).toHaveBeenCalledWith("task-1");
    expect(mocks_fetchSerpTaskResult).toHaveBeenCalledWith("task-2");
    expect(results).toEqual([
      { taskId: "task-1", ok: true, serpKeywordId: 42 },
      { taskId: "task-2", ok: true, serpKeywordId: 43 },
    ]);
  });

  it("isolates a failure on one id — continues to the next and reports the error", async () => {
    mocks_fetchSerpTaskResult.mockRejectedValueOnce(new Error("HTTP 404"));
    mocks_fetchSerpTaskResult.mockResolvedValueOnce(
      buildSerpPayload({ tag: "run-abc:42" }),
    );

    const { recoverSerpTasksByProviderId } = await import("../serp-import");
    const results = await recoverSerpTasksByProviderId(["bad-id", "good-id"]);

    expect(results).toEqual([
      { taskId: "bad-id", ok: false, error: "HTTP 404" },
      { taskId: "good-id", ok: true, serpKeywordId: 42 },
    ]);
  });

  it("reports unresolved-tag as a non-throwing failure", async () => {
    mocks_fetchSerpTaskResult.mockResolvedValueOnce(
      buildSerpPayload({ tag: "run-abc:not-a-number" }),
    );

    const { recoverSerpTasksByProviderId } = await import("../serp-import");
    const results = await recoverSerpTasksByProviderId(["task-1"]);

    expect(results).toEqual([
      { taskId: "task-1", ok: false, error: "unresolved-tag" },
    ]);
  });

  it("caps input at 50 ids, ignoring the rest", async () => {
    mocks_fetchSerpTaskResult.mockResolvedValue(
      buildSerpPayload({ tag: "run-abc:1" }),
    );

    const { recoverSerpTasksByProviderId } = await import("../serp-import");
    const ids = Array.from({ length: 60 }, (_, i) => `task-${i}`);
    const results = await recoverSerpTasksByProviderId(ids);

    expect(results).toHaveLength(50);
    expect(mocks_fetchSerpTaskResult).toHaveBeenCalledTimes(50);
  });
});
```

Note: this reuses the `buildSerpPayload` helper already defined earlier in the same test file (from the existing `importSerpResult` tests) — do not redefine it.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run server/utils/__tests__/serp-import.test.ts`
Expected: FAIL — `recoverSerpTasksByProviderId` is not exported from `../serp-import`.

- [ ] **Step 3: Implement**

Add to `server/utils/serp-import.ts`. First, add the import at the top of the file (alongside the existing imports):

```typescript
import { DataForSeoSerpProvider } from "#server/workers/lib/serp/dataforseo";
```

Then add the function at the end of the file:

```typescript
const RECOVER_TASKS_CAP = 50;

/**
 * Recover specific SERP tasks by DataForSEO provider task ID — the fallback
 * of last resort for a task that's already fallen off both reconcile
 * sweeps (dropped from tasks_ready once DataForSEO attempted postback
 * delivery, and predates the serp_task_log table so has no log row). Each
 * id is imported independently via importSerpResult; one failing id does
 * not stop the rest.
 */
export async function recoverSerpTasksByProviderId(
  taskIds: string[],
): Promise<
  { taskId: string; ok: boolean; serpKeywordId?: number; error?: string }[]
> {
  const capped = taskIds.slice(0, RECOVER_TASKS_CAP);
  const provider = new DataForSeoSerpProvider();
  const results: {
    taskId: string;
    ok: boolean;
    serpKeywordId?: number;
    error?: string;
  }[] = [];

  for (const taskId of capped) {
    try {
      const payload = await provider.fetchSerpTaskResult(taskId);
      const result = await importSerpResult(payload, JSON.stringify(payload));
      if (result.ok) {
        const parsed = parseSerpPayload(payload);
        results.push({
          taskId,
          ok: true,
          serpKeywordId: Number(parsed.tag.split(":")[1]),
        });
      } else {
        results.push({ taskId, ok: false, error: result.reason });
      }
    } catch (error) {
      results.push({
        taskId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return results;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run server/utils/__tests__/serp-import.test.ts`
Expected: PASS (all cases, including the 4 new ones)

- [ ] **Step 5: Type-check**

Run: `npx nuxi typecheck`
Expected: no new errors.

- [ ] **Step 6: Commit**

```bash
git add server/utils/serp-import.ts server/utils/__tests__/serp-import.test.ts
git commit -m "feat(serp): add recoverSerpTasksByProviderId for known-lost task recovery"
```

---

## Task 2: Admin API endpoint + UI section

**Files:**

- Create: `server/api/admin/dataforseo/recover-tasks.post.ts`
- Modify: `app/pages/admin/dataforseo.vue`
- Modify: `i18n/locales/en.ts`
- Modify: `i18n/locales/de.ts`
- Test: `server/api/admin/__tests__/dataforseo-recover-tasks.test.ts` (new)

**Interfaces:**

- Consumes: `recoverSerpTasksByProviderId(taskIds)` (Task 1); `requireAdmin` from `~~/server/utils/require-admin`.
- Produces: `POST /api/admin/dataforseo/recover-tasks` — body `{ taskIds: string[] }`, response `{ results: { taskId, ok, serpKeywordId?, error? }[] }`.

- [ ] **Step 1: Write the failing test**

Create `server/api/admin/__tests__/dataforseo-recover-tasks.test.ts`, following the mocking style of `server/api/admin/__tests__/dataforseo-reconcile.test.ts` (mock `requireAdmin`, mock the module under test's dependency directly rather than the queue):

```typescript
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdminMock = vi.fn(async () => undefined);
const recoverMock = vi.fn(async () => [
  { taskId: "task-1", ok: true, serpKeywordId: 42 },
]);

vi.mock("~~/server/utils/require-admin", () => ({
  requireAdmin: requireAdminMock,
}));

vi.mock("~~/server/utils/serp-import", () => ({
  recoverSerpTasksByProviderId: recoverMock,
}));

describe("POST /api/admin/dataforseo/recover-tasks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
    vi.stubGlobal("readBody", async (event: { body: unknown }) => event.body);
    vi.stubGlobal(
      "createError",
      (options: unknown) => new Error(JSON.stringify(options)),
    );
  });

  it("requires admin, forwards taskIds, and returns the per-id results", async () => {
    const handler = (await import("../../dataforseo/recover-tasks.post"))
      .default;

    const result = await handler({
      body: { taskIds: ["task-1"] },
    } as never);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(recoverMock).toHaveBeenCalledWith(["task-1"]);
    expect(result).toEqual({
      results: [{ taskId: "task-1", ok: true, serpKeywordId: 42 }],
    });
  });

  it("rejects an empty taskIds array with a 400", async () => {
    const handler = (await import("../../dataforseo/recover-tasks.post"))
      .default;

    await expect(handler({ body: { taskIds: [] } } as never)).rejects.toThrow();
    expect(recoverMock).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/api/admin/__tests__/dataforseo-recover-tasks.test.ts`
Expected: FAIL — module `../../dataforseo/recover-tasks.post` doesn't exist.

- [ ] **Step 3: Implement the endpoint**

Create `server/api/admin/dataforseo/recover-tasks.post.ts`:

```typescript
import { requireAdmin } from "~~/server/utils/require-admin";
import { recoverSerpTasksByProviderId } from "~~/server/utils/serp-import";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const body = await readBody<{ taskIds?: unknown }>(event);
  const taskIds = Array.isArray(body?.taskIds)
    ? body.taskIds.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      )
    : [];
  if (taskIds.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: "No task ids provided",
    });
  }

  const results = await recoverSerpTasksByProviderId(taskIds);
  return { results };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/api/admin/__tests__/dataforseo-recover-tasks.test.ts`
Expected: PASS

- [ ] **Step 5: Add i18n labels**

In `i18n/locales/en.ts`, inside the `admin.dataforseo` block (after the `reconcileFailed` key added in the earlier reconcile plan):

```typescript
      recoverTasksTitle: "Recover by task ID",
      recoverTasksPlaceholder: "One task ID per line (or comma-separated)",
      recoverTasksSubmit: "Recover",
      recoverTasksEmpty: "Enter at least one task ID.",
```

In `i18n/locales/de.ts`, inside the matching `admin.dataforseo` block:

```typescript
      recoverTasksTitle: "Nach Task-ID wiederherstellen",
      recoverTasksPlaceholder: "Eine Task-ID pro Zeile (oder durch Komma getrennt)",
      recoverTasksSubmit: "Wiederherstellen",
      recoverTasksEmpty: "Mindestens eine Task-ID eingeben.",
```

- [ ] **Step 6: Add the UI section**

In `app/pages/admin/dataforseo.vue`, add state and a handler near the existing `reconcilePending`/`reconcileNow` (after that function):

```typescript
const recoverTaskIdsInput = ref("");
const recoverPending = ref(false);
const recoverResults = ref<
  { taskId: string; ok: boolean; serpKeywordId?: number; error?: string }[]
>([]);

async function recoverTasks() {
  const taskIds = recoverTaskIdsInput.value
    .split(/[\n,]/)
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  if (taskIds.length === 0) {
    $toast.error(t("admin.dataforseo.recoverTasksEmpty"));
    return;
  }
  recoverPending.value = true;
  try {
    const response = await $fetch<{ results: typeof recoverResults.value }>(
      "/api/admin/dataforseo/recover-tasks",
      { method: "POST", body: { taskIds } },
    );
    recoverResults.value = response.results;
  } catch {
    $toast.error(t("admin.dataforseo.reconcileFailed"));
  } finally {
    recoverPending.value = false;
  }
}
```

Add the template section — find the `<div class="prototype-card flex items-center gap-2">` block containing the reconcile button (search for `reconcileNow` in the template) and add a sibling section right after it:

```html
<div class="prototype-card flex flex-col gap-2 p-4">
  <h3 class="text-sm font-medium">
    {{ $t("admin.dataforseo.recoverTasksTitle") }}
  </h3>
  <textarea
    v-model="recoverTaskIdsInput"
    rows="4"
    :placeholder="$t('admin.dataforseo.recoverTasksPlaceholder')"
    class="w-full rounded-sm border border-border bg-secondary px-3 py-2 text-sm"
  />
  <button :disabled="recoverPending" @click="recoverTasks">
    {{ $t("admin.dataforseo.recoverTasksSubmit") }}
  </button>
  <ul v-if="recoverResults.length > 0" class="mt-2 space-y-1 text-xs">
    <li v-for="r in recoverResults" :key="r.taskId">
      {{ r.taskId }} —
      <span v-if="r.ok">✅ serpKeywordId {{ r.serpKeywordId }}</span>
      <span v-else>❌ {{ r.error }}</span>
    </li>
  </ul>
</div>
```

- [ ] **Step 7: Run the i18n parity check and full admin test directory**

Run: `npx vitest run server/api/admin/__tests__ i18n/__tests__`
Expected: PASS

- [ ] **Step 8: Manual UI check**

Start the dev server, sign in as admin, open `/admin/dataforseo`, paste a known task ID into the new textarea, click "Recover"/"Wiederherstellen", confirm a result line appears (✅ or ❌ with reason).

- [ ] **Step 9: Commit**

```bash
git add server/api/admin/dataforseo/recover-tasks.post.ts app/pages/admin/dataforseo.vue i18n/locales/en.ts i18n/locales/de.ts server/api/admin/__tests__/dataforseo-recover-tasks.test.ts
git commit -m "feat(serp): add task-ID recovery endpoint and admin UI section"
```

---

## Task 3: Admin MCP tool

**Files:**

- Create: `server/utils/mcp/admin/tools/dataforseo-recover.ts`
- Modify: `server/utils/mcp/admin/tool-defs.ts`
- Test: `server/utils/mcp/admin/tools/__tests__/dataforseo-recover.test.ts` (new)

**Interfaces:**

- Consumes: `recoverSerpTasksByProviderId(taskIds)` (Task 1); `ToolDef` type from `#server/utils/mcp/sdk/tool-wrapper`.
- Produces: `adminRecoverSerpTasksDef: ToolDef<{ taskIds: string[]; confirmToken?: string }>`, registered in `ADMIN_MCP_TOOL_DEFS`.

- [ ] **Step 1: Write the failing test**

Create `server/utils/mcp/admin/tools/__tests__/dataforseo-recover.test.ts`, following the exact style of `server/utils/mcp/admin/tools/__tests__/queues.test.ts` (mock the dependency, call `def.run({ input, ctx })` directly — the confirmToken gate itself is `wrapTool`'s responsibility, already tested elsewhere, not this tool's):

```typescript
/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

const recoverMock = vi.fn(async () => [
  { taskId: "task-1", ok: true, serpKeywordId: 42 },
]);
vi.mock("#server/utils/serp-import", () => ({
  recoverSerpTasksByProviderId: recoverMock,
}));

import { adminRecoverSerpTasksDef } from "../dataforseo-recover";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => 0,
};

describe("admin_recover_serp_tasks", () => {
  it("is destructive", () => {
    expect(adminRecoverSerpTasksDef.destructive).toBe(true);
  });

  it("forwards taskIds and returns results", async () => {
    const out = (await adminRecoverSerpTasksDef.run({
      input: { taskIds: ["task-1"] },
      ctx,
    })) as { results: unknown[] };

    expect(recoverMock).toHaveBeenCalledWith(["task-1"]);
    expect(out.results).toEqual([
      { taskId: "task-1", ok: true, serpKeywordId: 42 },
    ]);
  });

  it("rejects more than 50 ids at the schema level", () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => `task-${i}`);
    const parsed = adminRecoverSerpTasksDef.inputSchema.safeParse({
      taskIds: tooMany,
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects an empty taskIds array at the schema level", () => {
    const parsed = adminRecoverSerpTasksDef.inputSchema.safeParse({
      taskIds: [],
    });
    expect(parsed.success).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/admin/tools/__tests__/dataforseo-recover.test.ts`
Expected: FAIL — module `../dataforseo-recover` doesn't exist.

- [ ] **Step 3: Implement the tool**

Create `server/utils/mcp/admin/tools/dataforseo-recover.ts`:

```typescript
import { z } from "zod";
import { recoverSerpTasksByProviderId } from "#server/utils/serp-import";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

const recoverInput = z.object({
  taskIds: z.array(z.string().min(1)).min(1).max(50),
  confirmToken: z.string().optional(),
});

export const adminRecoverSerpTasksDef: ToolDef<z.infer<typeof recoverInput>> = {
  name: "admin_recover_serp_tasks",
  description:
    "Recover specific DataForSEO SERP tasks by provider task ID — for tasks already lost to both the reconcile sweeps (dropped from tasks_ready, no serp_task_log row). Max 50 ids per call. Destructive: requires a confirmToken.",
  inputSchema: recoverInput,
  outputSchema: z.object({
    results: z.array(
      z.object({
        taskId: z.string(),
        ok: z.boolean(),
        serpKeywordId: z.number().optional(),
        error: z.string().optional(),
      }),
    ),
  }),
  destructive: true,
  annotations: { destructiveHint: true },
  async run({ input }) {
    const results = await recoverSerpTasksByProviderId(input.taskIds);
    return { results };
  },
};
```

- [ ] **Step 4: Register the tool**

Modify `server/utils/mcp/admin/tool-defs.ts`. Add the import:

```typescript
import { adminRecoverSerpTasksDef } from "./tools/dataforseo-recover";
```

Add to the `ADMIN_MCP_TOOL_DEFS` array (after `adminDataForSeoStatusDef`):

```typescript
  adminRecoverSerpTasksDef,
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run server/utils/mcp/admin/tools/__tests__/dataforseo-recover.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 6: Type-check**

Run: `npx nuxi typecheck`
Expected: no new errors.

- [ ] **Step 7: Commit**

```bash
git add server/utils/mcp/admin/tools/dataforseo-recover.ts server/utils/mcp/admin/tool-defs.ts server/utils/mcp/admin/tools/__tests__/dataforseo-recover.test.ts
git commit -m "feat(mcp): add admin_recover_serp_tasks destructive tool"
```

---

## Task 4: Full verification pass

**Files:** none (verification only)

- [ ] **Step 1: Run the full test suite**

Run: `npx vitest run`
Expected: all tests pass except the pre-existing, unrelated `overview.test.ts` DB-connectivity failures.

- [ ] **Step 2: Type-check the whole project**

Run: `npx nuxi typecheck`
Expected: no new errors beyond the pre-existing, unrelated ones already known.

- [ ] **Step 3: Clean up the one-off recovery script**

Delete `scripts/recover-morning-tasks.mjs` if it still exists (it was a throwaway one-off script superseded by this feature) — check with the user before deleting if they indicated they wanted to keep or adapt it themselves.

No commit for this task beyond the cleanup — it's a verification checkpoint.
