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
    expect(page).toContain("copyProjectId");
    expect(page).toContain("navigator.clipboard.writeText(projectId)");
    expect(page).toContain('id="delete-project-copy"');
    expect(page).toContain(':model-value="projectId"');
    expect(page).toContain("readonly");
    expect(page).toContain('method: "DELETE"');
    expect(page).toContain("deleteProject");
    expect(page).toContain('navigateTo(localePath("/dashboard"))');
  });
});
