import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const page = (path: string) =>
  readFileSync(resolve(import.meta.dirname, "project/[project]", path), "utf8");

describe("OnPage routes", () => {
  it("keeps the old Website-Check address as a redirect to the Site-Audit", () => {
    const source = page("onpage/website-check.vue");
    expect(source).toContain("redirect:");
    expect(source).toContain('"/audit"');
    expect(source).toContain("query: to.query");
  });

  it("opens the Site-Audit tab of a page for the old website-check tab key", () => {
    const source = page("onpage/pages/[slug].vue");
    expect(source).toContain(
      'route.query.tab === "website-check" ? "site-audit"',
    );
    expect(source).not.toContain('key: "website-check"');
  });
});
