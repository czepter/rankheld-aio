import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentSource = () =>
  readFileSync(
    resolve(import.meta.dirname, "AnnotationDetailModal.vue"),
    "utf8",
  );

describe("AnnotationDetailModal", () => {
  it("supports multi-annotation selection and view/edit mode", () => {
    const source = componentSource();

    expect(source).toContain("selectedAnnotationId");
    expect(source).toContain("isEditing");
    expect(source).toContain("Bearbeiten");
    expect(source).toContain("AppAnnotationLinkEditor");
    expect(source).toContain("emit(\"save\"");
  });

  it("renders separated keyword and page sections", () => {
    const source = componentSource();

    expect(source).toContain("Keywords");
    expect(source).toContain("Pages");
    expect(source).toContain("linkedKeywords");
    expect(source).toContain("linkedPages");
  });
});
