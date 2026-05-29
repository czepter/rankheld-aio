/* eslint-disable no-unreachable */
export const meta = {
  name: "rankheld-backend-impl-wave",
  description:
    "One wave of parallel backend implementation tasks. Re-invoke until done.",
  phases: [
    { title: "Identify ready tasks" },
    { title: "Implement in parallel" },
    { title: "Verify and mark complete" },
  ],
};

const PLAN_PATH =
  "docs/superpowers/plans/2026-05-28-rankheld-backend-implementation.md";
const LOG_PATH = "docs/superpowers/plans/_wave-log.md";
const MAX_PARALLEL = 8;

const READY_SCHEMA = {
  type: "object",
  required: ["done", "tasks", "reason"],
  properties: {
    done: { type: "boolean" },
    reason: { type: "string" },
    tasks: {
      type: "array",
      maxItems: MAX_PARALLEL,
      items: {
        type: "object",
        required: ["taskId", "files", "summary"],
        properties: {
          taskId: { type: "string" },
          files: { type: "array", items: { type: "string" } },
          summary: { type: "string" },
        },
      },
    },
  },
};

const IMPL_SCHEMA = {
  type: "object",
  required: ["taskId", "status"],
  properties: {
    taskId: { type: "string" },
    status: { enum: ["completed", "blocked"] },
    commitSha: { type: "string" },
    filesModified: { type: "array", items: { type: "string" } },
    reason: { type: "string" },
    lastError: { type: "string" },
  },
};

const GATE_SCHEMA = {
  type: "object",
  required: ["ok", "output"],
  properties: {
    ok: { type: "boolean" },
    output: { type: "string", maxLength: 4000 },
  },
};

phase("Identify ready tasks");

const ready = await agent(
  `Read ${PLAN_PATH}. Identify the next wave of ready tasks per these rules:

  - A task is ready if all prior tasks in the same number group are checked
    AND all dependent tasks (mentioned via "depends on" or implied by the
    sequence) are checked.
  - Phase order is strict: do not surface P2 tasks until all P1 tasks are
    checked.
  - Schema-modifying tasks (any file in server/db/schema.postgres.ts or
    server/db/migrations/) must be selected one-at-a-time (single-writer).
  - Up to ${MAX_PARALLEL} tasks. Their Files: lists must be pairwise disjoint.
  - Skip any task whose header already contains "[BLOCKED:" — a human must
    unblock those by editing the plan.
  - If no ready tasks remain AND all tasks are checked, set done=true.
  - If no ready tasks remain BUT tasks are still unchecked, set done=false
    and reason="deadlock: <which tasks are blocked, why>".

  Use the Read tool to load the plan file. Use Grep to count "- [ ]" vs "- [x]"
  if helpful.

  Return: { done, tasks: [...], reason }`,
  { schema: READY_SCHEMA, label: "identify-ready" },
);

if (ready.done) {
  log(`All tasks complete. ${ready.reason || ""}`);
  return { status: "done", wave: "final" };
}
if (!ready.tasks || !ready.tasks.length) {
  log(`Deadlock: ${ready.reason}`);
  return { status: "deadlock", reason: ready.reason };
}

log(
  `Wave ready: ${ready.tasks.length} tasks → ${ready.tasks.map((t) => t.taskId).join(", ")}`,
);

phase("Implement in parallel");

const results = await parallel(
  ready.tasks.map(
    (task) => () =>
      agent(
        `Implement task ${task.taskId} from ${PLAN_PATH}.

  Files for this task: ${task.files.join(", ")}
  Summary: ${task.summary}

  Contract:
  1. Read the task verbatim from the plan. Note the Files: list and the
     numbered Step blocks.
  2. Execute each step in order. Do NOT skip the "write the failing test"
     step. If a step shows code, write it exactly.
  3. After code changes, run the test command shown in the next step.
     The test must transition FAIL → PASS in the expected order.
  4. Run \`pnpm typecheck\` after any TypeScript change.
  5. Make the commit exactly as specified in the task.

  Constraints:
  - NEVER modify a file outside the task's Files: list.
  - NEVER skip the failing-test step. TDD is mandatory.
  - NEVER batch commits. Each task = one commit.
  - If a step fails, retry the step up to 2 times.
  - If still failing, return status='blocked' with a one-line reason.
  - If you find a conflict (existing function with same name, schema
    already has the column, etc.), return blocked rather than guessing
    the merge.

  Return: { taskId, status, commitSha, filesModified, reason?, lastError? }`,
        {
          label: `impl-${task.taskId}`,
          schema: IMPL_SCHEMA,
          isolation: "worktree",
        },
      ),
  ),
);

const liveResults = results.filter(Boolean);
const completed = liveResults.filter((r) => r.status === "completed");
const blocked = liveResults.filter((r) => r.status === "blocked");

log(`Wave results: ${completed.length} completed, ${blocked.length} blocked`);

phase("Verify and mark complete");

const resultsJson = JSON.stringify(liveResults);

await agent(
  `Two tasks:

  1. Edit ${PLAN_PATH}. For each task in the results list below:
     - If status='completed': locate the task's section, change every
       "- [ ]" step within that task to "- [x]".
     - If status='blocked': locate the task's heading (e.g. "### Task P1.6: ...")
       and append " [BLOCKED: <reason>]" to that heading line.

  2. Append a wave entry to ${LOG_PATH}. If the file doesn't exist, create it
     with a top-level heading "# Wave Log". Then append:

     ## Wave N (count existing "## Wave" headings + 1 if file existed)
     - Completed: ${completed.length} tasks
       - ${completed.map((c) => `${c.taskId} (${c.commitSha ? c.commitSha.slice(0, 7) : "no-sha"})`).join(", ") || "(none)"}
     - Blocked: ${blocked.length} tasks
       - ${blocked.map((b) => `${b.taskId}: ${b.reason}`).join("; ") || "(none)"}

  Results JSON to act on:
  ${resultsJson}

  Use Read + Edit tools. Return one line confirming both files were updated.`,
  { label: "mark-and-log" },
);

log("Running per-wave gate: typecheck + lint");

const gate = await agent(
  `Run two commands at the repo root and capture their output:
  1. \`pnpm typecheck\`
  2. \`pnpm lint\`

  Return: { ok: boolean, output: string }
  - ok=true only if BOTH commands exited 0.
  - output is the combined stdout/stderr (truncate to first 4000 chars if longer).`,
  { schema: GATE_SCHEMA, label: "gate-check" },
);

const finalStatus =
  blocked.length >= 3
    ? "blocked_threshold"
    : !gate.ok
      ? "gate_failed"
      : "wave_complete";

return {
  status: finalStatus,
  wave: { completed: completed.length, blocked: blocked.length },
  gate: { ok: gate.ok, outputPreview: gate.output.slice(0, 500) },
  nextAction:
    finalStatus === "blocked_threshold"
      ? "human-review: 3+ blocked tasks"
      : finalStatus === "gate_failed"
        ? "human-review: typecheck or lint failed"
        : "continue: re-invoke this workflow",
};
