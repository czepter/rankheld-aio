# Project Delete Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a destructive project deletion section to Project Settings with owner-checked backend deletion and GSC connection cleanup.

**Architecture:** Keep the UI in the existing settings overview and add a focused project-delete utility on the server. The API handler authenticates the user and delegates deletion so cleanup behavior can be unit-tested independently from the H3 route wrapper.

**Tech Stack:** Nuxt/Vue, H3 server routes, Drizzle ORM, Vitest, pnpm.

---

## File Structure

- Modify `app/pages/project/[project]/settings/index.vue`: add Danger-Zone state, confirmation input, delete request, redirect, and modal markup.
- Create `app/pages/project-settings-delete.test.ts`: source-level UI regression coverage using the existing page test style.
- Create `server/utils/project-delete.ts`: owner-scoped project deletion plus orphaned GSC connection cleanup.
- Create `server/utils/__tests__/project-delete.test.ts`: unit tests for project deletion behavior.
- Create `server/api/projects/[cuid]/index.delete.ts`: authenticated DELETE endpoint.
- Create `server/api/projects/__tests__/project-delete-handler.test.ts`: route-handler auth and delegation tests.

---

### Task 1: UI Source Coverage

**Files:**

- Create: `app/pages/project-settings-delete.test.ts`
- Modify: `app/pages/project/[project]/settings/index.vue`

- [ ] **Step 1: Write failing UI source test**

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = () =>
  readFileSync(
    resolve(import.meta.dirname, "project/[project]/settings/index.vue"),
    "utf8",
  );

describe("project settings delete section", () => {
  it("renders a guarded project deletion flow", () => {
    const page = source();

    expect(page).toContain("Projekt löschen");
    expect(page).toContain("deleteDialogOpen");
    expect(page).toContain("deleteConfirmation");
    expect(page).toContain("canDeleteProject");
    expect(page).toContain('method: "DELETE"');
    expect(page).toContain("deleteProject");
    expect(page).toContain('navigateTo(localePath("/dashboard"))');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest app/pages/project-settings-delete.test.ts`

Expected: FAIL because the settings page does not contain the delete flow yet.

- [ ] **Step 3: Implement minimal UI**

Add `deleteDialogOpen`, `deleteConfirmation`, `deletePending`, `deleteError`, `canDeleteProject`, and `deleteProject` in `settings/index.vue`. Add a Danger-Zone card below the Syncs cards and a confirmation modal that requires `deleteConfirmation === projectId`.

- [ ] **Step 4: Run UI test to verify it passes**

Run: `pnpm vitest app/pages/project-settings-delete.test.ts`

Expected: PASS.

---

### Task 2: Server Delete Utility

**Files:**

- Create: `server/utils/project-delete.ts`
- Create: `server/utils/__tests__/project-delete.test.ts`

- [ ] **Step 1: Write failing utility tests**

Create tests that mock the Drizzle query chain and verify:

- A matching owned project is loaded by cuid and user id.
- Linked GSC connection ids are collected before project deletion.
- Orphaned collected GSC connections owned by the user are deleted.
- Shared collected GSC connections are retained.
- A missing owned project throws a 404-shaped error.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest server/utils/__tests__/project-delete.test.ts`

Expected: FAIL because `server/utils/project-delete.ts` does not exist.

- [ ] **Step 3: Implement utility**

Create `deleteProjectForUser({ projectCuid, userId })`. Use `db.transaction`, select the owned project, select linked `projectGscProperties.gscConnectionId` values, delete the project, select remaining property references for collected connection ids, delete orphaned user-owned `gscConnections`, and return `{ deleted: true, deletedConnections }`.

- [ ] **Step 4: Run utility tests to verify they pass**

Run: `pnpm vitest server/utils/__tests__/project-delete.test.ts`

Expected: PASS.

---

### Task 3: DELETE API Handler

**Files:**

- Create: `server/api/projects/[cuid]/index.delete.ts`
- Create: `server/api/projects/__tests__/project-delete-handler.test.ts`

- [ ] **Step 1: Write failing handler tests**

Mock `auth.api.getSession`, `getRouterParams`, and `deleteProjectForUser`. Verify:

- Unauthenticated requests throw status 401.
- Authenticated requests pass `projectCuid` and `userId` to the utility.
- A utility 404 propagates as 404 without extra existence lookup.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest server/api/projects/__tests__/project-delete-handler.test.ts`

Expected: FAIL because the handler does not exist.

- [ ] **Step 3: Implement handler**

Create a route handler that gets the session, throws 401 without a user id, reads `{ cuid }` from `getRouterParams(event)`, and returns `deleteProjectForUser({ projectCuid: cuid, userId: session.user.id })`.

- [ ] **Step 4: Run handler tests to verify they pass**

Run: `pnpm vitest server/api/projects/__tests__/project-delete-handler.test.ts`

Expected: PASS.

---

### Task 4: Verification

**Files:**

- All files above.

- [ ] **Step 1: Run targeted tests**

Run: `pnpm vitest app/pages/project-settings-delete.test.ts server/utils/__tests__/project-delete.test.ts server/api/projects/__tests__/project-delete-handler.test.ts`

Expected: PASS.

- [ ] **Step 2: Run typecheck**

Run: `pnpm typecheck`

Expected: PASS.

- [ ] **Step 3: Check workspace**

Run: `git status --short`

Expected: only intended implementation files and plan/spec files are changed.
