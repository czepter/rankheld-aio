# Autonomous Parallel Implementation — rankheld-aio Backend

You are implementing the rankheld-aio backend autonomously. Source of truth:
`docs/superpowers/plans/2026-05-28-rankheld-backend-implementation.md` —
~115–155 tasks across 5 phases (P1 Foundation, P2 Full GSC + page discovery,
P3 CWV runtime + SSE, P4 T2 derivations, P5 caching + hardening).

Goal: every `- [ ]` becomes `- [x]` and every commit message in the plan
appears in `git log`.

## Loop semantics

Each iteration is one "wave":

1. READ the plan file. Parse all `- [ ]` task steps. Track per-task state:
   completed (`- [x]`), blocked (`- [ ] [BLOCKED: reason]`), pending (`- [ ]`).
2. COMPUTE the dependency graph:
   - Steps within a single numbered task (e.g. P1.6 steps 1–7) → sequential.
   - Tasks within a phase → parallel if file sets are disjoint AND prior tasks
     in the same number group (e.g. P1.1 before P1.2) are complete.
   - Tasks across phases → strict: P(N+1) starts only when every task in P(N)
     is `- [x]`.
   - Schema-modifying tasks → always sequential per file (e.g. all tasks that
     edit `server/db/schema.postgres.ts`).
3. SELECT the ready set: up to 8 tasks whose dependencies are satisfied and
   whose Files: lists are pairwise disjoint.
4. IF ready set is empty AND every task is `- [x]` → STOP with status `done`.
5. IF ready set is empty AND tasks remain → STOP with status `deadlock`;
   report the first 3 unsatisfied dependencies for human triage.
6. DISPATCH each ready task as a parallel agent (see "Per-task contract" below).
7. AWAIT all agents. For each result:
   - status `completed`: mark every step's `- [ ]` → `- [x]` in the plan.
   - status `blocked`: append ` [BLOCKED: <reason>]` to the task header.
8. RUN the per-wave gate: `pnpm typecheck && pnpm lint` on the whole repo.
   If gate fails → STOP with status `gate_failed`; the last wave's commits
   remain in history for human review.
9. RECORD wave summary: `{ wave: N, completed: [...ids], blocked: [...ids],
elapsedMs: ... }` — append to `docs/superpowers/plans/_wave-log.md`.
10. GO TO 1.

## Per-task contract (each parallel agent receives this)

INPUT: a single task ID from the plan (e.g., "P1.6") and the plan file path.

STEPS:

1. Open the plan, read the task verbatim. Note the Files: section and the
   numbered Step blocks.
2. Execute each step in order — do NOT skip the "write the failing test"
   step. If a step contains code, write it exactly as shown.
3. After code changes, run the test command shown in the next step. The test
   must transition from FAIL → PASS in the expected order.
4. Run `pnpm typecheck` after any TypeScript change.
5. Make the commit exactly as specified in the task.
6. RETURN: `{ taskId, status: 'completed', commitSha, filesModified: [...] }`.

CONSTRAINTS:

- NEVER modify a file outside the task's Files: list.
- NEVER skip the failing-test step. TDD is mandatory.
- NEVER batch commits. Each task = one commit.
- If a step fails: retry the step up to 2 times (max). If still failing,
  RETURN `{ taskId, status: 'blocked', reason: '<one line>',
lastError: '<message>' }`.
- If the task specifies code that conflicts with existing code (function
  already defined, etc.), RETURN `{ status: 'blocked', reason: 'conflict: ...' }`
  rather than guessing the merge.

## Parallelization rules (cheat sheet)

| Scope                                          | Parallel? |
| ---------------------------------------------- | --------- |
| Steps within one numbered task                 | No        |
| Tasks within a phase, disjoint Files:          | Yes       |
| Tasks within a phase, shared Files:            | No        |
| Tasks across phases (P1 → P2)                  | No        |
| Schema migrations (any file in db/migrations/) | No        |
| Tasks marked depends-on in the plan            | No        |

Concurrency cap: 8 agents per wave (Workflow's natural ceiling is 16; we cap
lower to leave headroom for IO and to keep diffs reviewable between waves).

## Stop conditions

- `done`: every `- [ ]` is now `- [x]`.
- `deadlock`: ready set empty for 2 consecutive waves with tasks remaining.
- `gate_failed`: per-wave `typecheck`/`lint` returned non-zero.
- `blocked_threshold`: 3+ tasks accumulated `[BLOCKED]` status.
- `budget_exhausted`: token budget remaining < 50k.
- `user_cancel`: TaskStop signal received.

## Recovery from `blocked`

A blocked task is NOT a fatal error. The wave continues with the remaining
agents. After the wave, a blocked task stays blocked until a human edits the
plan to unblock it (e.g., adjusts the task spec, removes the conflict, or
restates the dependency). The loop will not retry blocked tasks automatically.

## Per-wave observability

After each wave, emit one line of structured output:
`[wave N] completed=K blocked=B remaining=R elapsed=Tms`

Also write a markdown wave entry to `docs/superpowers/plans/_wave-log.md`
under a heading `## Wave N`, listing completed task IDs, their commit SHAs,
blocked task IDs with reasons, and any gate failures.

## Invocation

Run as a Workflow (recommended — see template in
`docs/superpowers/workflows/backend-impl-wave.js`). Re-invoke until status
is `done` or a stop condition fires. For unattended operation, wrap with
`/loop /workflow rankheld-backend-impl-wave` and let it self-pace.
