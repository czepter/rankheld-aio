import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { germanT } from "../test/locale-t";

const source = () =>
  readFileSync(
    resolve(import.meta.dirname, "project/[project]/settings/project.vue"),
    "utf8",
  );

describe("project settings delete section", () => {
  it("renders a guarded project deletion flow", () => {
    const page = source();

    expect(page).toContain("projectSettings.delete");
    expect(germanT("projectSettings.delete")).toBe("Projekt löschen");
    expect(page).toContain("deleteDialogOpen");
    expect(page).toContain("deleteConfirmation");
    expect(page).toContain("canDeleteProject");
    expect(page).toContain('method: "DELETE"');
    expect(page).toContain("deleteProject");
    expect(page).toContain('navigateTo(localePath("/dashboard"))');
  });

  it("asks for the domain instead of the project id", () => {
    const page = source();

    expect(page).toContain("deleteConfirmationTarget");
    expect(page).toContain("matchesDeleteConfirmation");
    expect(page).toContain("projectSettings.confirmType");
    expect(page).toContain("projectSettings.deleteConfirm");
    expect(germanT("projectSettings.deleteConfirm")).toBe("Endgültig löschen");
    expect(page).not.toContain('id="delete-project-copy"');
  });

  it("keeps the project id with a copy button on the page", () => {
    const page = source();

    expect(page).toContain("copyProjectId");
    expect(page).toContain("navigator.clipboard.writeText(projectId)");
    expect(page).toContain(':model-value="projectId"');
    expect(page).toContain("readonly");
  });
});
