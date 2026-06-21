import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pageSource = () =>
  readFileSync(
    resolve(import.meta.dirname, "project/[project]/annotations.vue"),
    "utf8",
  );

describe("project annotation timeline page", () => {
  it("renders the compact timeline shell with separated target details", () => {
    const source = pageSource();

    expect(source).toContain("annotations/timeline");
    expect(source).toContain("Annotationen");
    expect(source).toContain("Timeline");
    expect(source).toContain("Wirkung seit Annotation");
    expect(source).toContain("Aktueller Ranking-Status");
    expect(source).toContain("Nur neue Keywords/Pages");
    expect(source).toContain("Positive Wirkung");
    expect(source).toContain("Noch ohne Ranking");
    expect(source).toContain("Keywords");
    expect(source).toContain("Pages");
    expect(source).toContain("AppAnnotationDetailModal");
  });

  it("adds annotation navigation to the project sidebar", () => {
    const sidebar = readFileSync(
      resolve(import.meta.dirname, "../components/app/AppSidebar.vue"),
      "utf8",
    );

    expect(sidebar).toContain("/annotations");
    expect(sidebar).toContain("Annotationen");
    expect(sidebar).toContain("lucide:message-square-text");
  });
});
