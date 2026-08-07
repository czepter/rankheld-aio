# SERP Task Recovery (by provider task ID)

## Problem

The reconcile fallback (tasks_ready sweep + stale serp_task_log sweep) can only recover tasks that are still visible to one of those two mechanisms. DataForSEO drops a task from `tasks_ready` once it _attempts_ postback delivery, regardless of the response status returned — so a task whose postback failed before this session's h3-Uint8Array fix landed is gone from `tasks_ready` and has no `serp_task_log` row (that table didn't exist yet when older tasks were dispatched). Recovering such a task requires calling `task_get` directly by its known provider task ID — visible in the DataForSEO console — and importing the result manually.

## Shared core

`recoverSerpTasksByProviderId(taskIds: string[]): Promise<{ taskId: string; ok: boolean; serpKeywordId?: number; error?: string }[]>`, added to `server/utils/serp-import.ts` (alongside `importSerpResult`/`importVolumeResult`, which it reuses). Caps input at 50 IDs per call. For each ID, independently:

1. `DataForSeoSerpProvider.fetchSerpTaskResult(id)` → raw task_get payload.
2. `importSerpResult(payload, JSON.stringify(payload))` — the exact same import path postback and reconcile use, including the `serp_task_log.retrieved_at` mark-if-present behavior (no new logic needed there — if a log row happens to exist for this ID, it gets marked; if not, nothing extra happens).

Each ID is wrapped in its own try/catch (matching the reconcile sweeps' per-task isolation) so one bad ID doesn't abort the batch. Returns one result entry per input ID, in order.

## Admin UI

`app/pages/admin/dataforseo.vue` gets a small "Recover by task ID" section: a textarea accepting newline- or comma-separated provider task IDs, a submit button, and a results list rendering `{taskId} → {ok ? "✅ imported (serpKeywordId N)" : "❌ " + error}` per entry after submission.

New endpoint `POST /api/admin/dataforseo/recover-tasks.post.ts` — `requireAdmin` guard, body `{ taskIds: string[] }`, calls `recoverSerpTasksByProviderId`, returns `{ results: [...] }`.

## Admin MCP

New tool `admin_recover_serp_tasks` in `server/utils/mcp/admin/tools/dataforseo-recover.ts`, registered in `server/utils/mcp/admin/tool-defs.ts`. `destructive: true` (confirmToken flow via `wrapTool`, matching `admin_retry_failed_jobs`/`admin_trigger_schedule` — this tool calls DataForSEO's paid API and writes to prod DB from externally-supplied IDs). Input `{ taskIds: string[] }` (zod, max 50, min 1). Output `{ results: [...] }` matching the shared function's return shape. Calls `recoverSerpTasksByProviderId` directly — no HTTP hop through the admin API endpoint (the MCP tool and the admin route are two independent callers of the same shared core function).

## Out of scope

- No bulk "recover everything DataForSEO has ever completed" mode — this is a manual, ID-list-driven recovery tool for known-lost tasks, not a general backfill.
- No UI/MCP surface for volume-task recovery by ID (the morning's incident and the stated need are SERP-only; `importVolumeResult` doesn't need a task ID to resolve rows the way SERP does, so a volume equivalent would need different plumbing — separate follow-up if ever needed).
