import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const overviewSource = () =>
  readFileSync(
    resolve(import.meta.dirname, "project/[project]/index.vue"),
    "utf8",
  );
const overviewApiSource = () =>
  readFileSync(
    resolve(
      import.meta.dirname,
      "../../server/api/projects/[cuid]/overview.get.ts",
    ),
    "utf8",
  );

describe("project overview page trends", () => {
  it("shows discovered page titles before falling back to display URLs", () => {
    const source = overviewSource();

    expect(source).toContain("page.title ?? displayUrl(page.url)");
    expect(source).not.toContain("page: displayUrl(page.url)");
  });

  it("passes discovered page titles through overview top pages", () => {
    expect(overviewApiSource()).toContain("title: page.title");
  });
});
