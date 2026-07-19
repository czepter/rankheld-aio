import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL("./project/[project]/serp-tracking/settings.vue", import.meta.url),
  ),
  "utf8",
);

describe("serp-tracking settings placeholder", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("no longer fetches or submits tracked-keyword data", () => {
    expect(source).not.toContain("useAsyncData");
    expect(source).not.toContain("$fetch");
    expect(source).not.toContain("<textarea");
  });

  it("shows a coming-soon empty state", () => {
    expect(source).toContain("AppPrototypePageHeader");
    expect(source).toContain("folgt in Kürze");
  });
});
