import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL("./project/[project]/serp-tracking/competitors/index.vue", import.meta.url),
  ),
  "utf8",
);

describe("competitors page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("fetches tracked competitors and suggestions", () => {
    expect(source).toContain("/competitors");
    expect(source).toContain("/competitors/suggestions");
  });

  it("offers add, remove, and decline actions", () => {
    expect(source).toContain("method: \"POST\"");
    expect(source).toContain("method: \"DELETE\"");
    expect(source).toContain("decline");
  });

  it("renders a domain input and a tracked-competitors table", () => {
    expect(source).toContain('type="text"');
    expect(source).toContain("Sichtbarkeit");
  });
});
