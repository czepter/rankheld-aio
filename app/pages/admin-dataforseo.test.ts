import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("admin DataForSEO page", () => {
  it("uses the admin layout and middleware", () => {
    const source = readFileSync("app/pages/admin/dataforseo.vue", "utf8");
    expect(source).toContain('layout: "admin"');
    expect(source).toContain('middleware: "admin"');
  });

  it("fetches spend and keyword data and can toggle active state", () => {
    const source = readFileSync("app/pages/admin/dataforseo.vue", "utf8");
    expect(source).toContain("/api/admin/dataforseo/spend");
    expect(source).toContain("/api/admin/dataforseo/keywords");
    expect(source).toContain('method: "PATCH"');
  });
});

describe("AdminSidebar DataForSEO nav entry", () => {
  it("links to /admin/dataforseo", () => {
    const source = readFileSync(
      "app/components/admin/AdminSidebar.vue",
      "utf8",
    );
    expect(source).toContain('localePath("/admin/dataforseo")');
  });
});
